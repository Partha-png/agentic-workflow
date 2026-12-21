import json
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.errors import AIEngineError
from app.llm.huggingface_client import HuggingFaceRouterClient
from app.observability.langfuse_tracing import InferenceTrace, start_inference_trace
from app.prompts.prompt_manager import PROMPT_VERSION, create_messages
from app.schemas.inference import InferenceRequest


class ClassificationResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: str
    confidence: float = Field(ge=0, le=1)


def _classification_schema(categories: list[str]) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": {
            "category": {"type": "string", "enum": categories},
            "confidence": {"type": "number", "minimum": 0, "maximum": 1},
        },
        "required": ["category", "confidence"],
        "additionalProperties": False,
    }


async def _run_inference(
    task: str,
    request: InferenceRequest,
    provider_client: HuggingFaceRouterClient,
    trace: InferenceTrace,
    provider_api_key: str | None,
) -> dict[str, Any]:
    output_schema = request.output_schema
    if task == "classify":
        if not request.categories:
            raise AIEngineError(422, "CATEGORIES_REQUIRED", "Classification requires at least two categories")
        output_schema = _classification_schema(request.categories)
    elif task == "extract" and output_schema is None:
        raise AIEngineError(422, "OUTPUT_SCHEMA_REQUIRED", "Structured extraction requires an output schema")
    elif task in ("generate", "summarize") and output_schema is not None:
        raise AIEngineError(422, "OUTPUT_SCHEMA_NOT_SUPPORTED", "Use the extract task for schema-constrained output")

    if output_schema is not None:
        provider_client.validate_output_schema(output_schema)

    input_json = json.dumps(request.input, ensure_ascii=False, separators=(",", ":"))
    if len(input_json) > 100_000:
        raise AIEngineError(413, "AI_INPUT_TOO_LARGE", "The AI input exceeds the 100 KB limit")

    messages = create_messages(
        task=task,
        input_data=request.input,
        instruction=request.prompt,
        categories=request.categories,
        output_schema=output_schema,
    )
    with trace.generation(request.model, messages) as generation:
        provider_result = await provider_client.complete(
            task=task,
            messages=messages,
            execution_id=request.execution_id,
            model_override=request.model,
            output_schema=output_schema,
            provider_api_key=provider_api_key,
        )
        trace.record_generation(generation, provider_result)

    result = provider_result["result"]
    if task == "classify":
        try:
            classification = ClassificationResult.model_validate(result)
        except ValidationError as error:
            raise AIEngineError(502, "INVALID_AI_OUTPUT", "The classification response did not match its required fields") from error
        if classification.category not in request.categories:
            raise AIEngineError(502, "INVALID_AI_OUTPUT", "The classification response used an unknown category")
        result = classification.model_dump()

    response = {
        "success": True,
        "result": result,
        "usage": {
            "model": provider_result["model"],
            "prompt_version": PROMPT_VERSION,
            "input_tokens": provider_result["input_tokens"],
            "output_tokens": provider_result["output_tokens"],
            "estimated_cost": provider_result["estimated_cost"],
            "latency_ms": provider_result["latency_ms"],
        },
    }
    trace.record_success(result, response["usage"])
    return response


async def run_inference(
    task: str,
    request: InferenceRequest,
    provider_client: HuggingFaceRouterClient,
    *,
    provider_api_key: str | None = None,
    langfuse_client=None,
    request_id: str | None = None,
    node_id: str | None = None,
    user_id: str | None = None,
) -> dict[str, Any]:
    settings = getattr(provider_client, "settings", None)
    tracing_enabled = bool(getattr(settings, "langfuse_enabled", False)) and langfuse_client is not None
    capture_content = tracing_enabled and bool(getattr(settings, "langfuse_capture_content", False))
    environment = getattr(settings, "langfuse_environment", "development")

    if capture_content:
        input_summary = {
            "task": task,
            "executionId": request.execution_id,
            "input": request.input,
            "prompt": request.prompt,
            "categories": request.categories,
            "outputSchema": request.output_schema,
        }
    else:
        input_json = json.dumps(request.input, ensure_ascii=False, separators=(",", ":"))
        input_summary = {
            "task": task,
            "executionId": request.execution_id,
            "inputBytes": len(input_json.encode("utf-8")),
        }

    with start_inference_trace(
        langfuse_client if tracing_enabled else None,
        task=task,
        execution_id=request.execution_id,
        request_id=request_id,
        node_id=node_id,
        user_id=user_id,
        environment=environment,
        capture_content=capture_content,
        input_summary=input_summary,
    ) as trace:
        return await _run_inference(task, request, provider_client, trace, provider_api_key)
