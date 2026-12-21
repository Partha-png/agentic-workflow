import logging
from contextlib import contextmanager
from typing import Any, Iterator

from langfuse import propagate_attributes

from app.prompts.prompt_manager import PROMPT_VERSION


class InferenceTrace:
    def __init__(self, client, root_observation, capture_content: bool) -> None:
        self.client = client
        self.root_observation = root_observation
        self.capture_content = capture_content

    @contextmanager
    def generation(self, model: str | None, messages: list[dict[str, str]]) -> Iterator[Any]:
        if self.client is None:
            yield None
            return

        generation_metadata: dict[str, Any] = {"promptVersion": PROMPT_VERSION}
        with self.client.start_as_current_observation(
            as_type="generation",
            name="model-generation",
            model=model,
            input=messages if self.capture_content else None,
            metadata=generation_metadata,
        ) as observation:
            try:
                yield observation
            except Exception as error:
                self._mark_error(observation, error)
                raise

    def record_generation(self, observation, provider_result: dict[str, Any]) -> None:
        if observation is None:
            return

        update: dict[str, Any] = {
            "model": provider_result["model"],
            "output": provider_result["result"] if self.capture_content else {
                "resultType": type(provider_result["result"]).__name__,
            },
        }
        usage_details = {}
        if provider_result.get("input_tokens") is not None:
            usage_details["input"] = provider_result["input_tokens"]
        if provider_result.get("output_tokens") is not None:
            usage_details["output"] = provider_result["output_tokens"]
        if usage_details:
            update["usage_details"] = usage_details

        estimated_cost = provider_result.get("estimated_cost")
        if isinstance(estimated_cost, (int, float)) and not isinstance(estimated_cost, bool) and estimated_cost >= 0:
            update["cost_details"] = {"total": float(estimated_cost)}

        self._safe_update(observation, **update)

    def record_success(self, result: Any, usage: dict[str, Any]) -> None:
        if self.root_observation is None:
            return
        if self.capture_content:
            output = {"result": result, "usage": usage}
        else:
            output = {
                "model": usage["model"],
                "inputTokens": usage["input_tokens"],
                "outputTokens": usage["output_tokens"],
                "estimatedCost": usage["estimated_cost"],
                "latencyMs": usage["latency_ms"],
                "resultType": type(result).__name__,
            }
        self._safe_update(self.root_observation, output=output)

    def record_failure(self, error: Exception) -> None:
        if self.root_observation is not None:
            self._mark_error(self.root_observation, error)

    @staticmethod
    def _mark_error(observation, error: Exception) -> None:
        safe_status = getattr(error, "code", None) or type(error).__name__
        InferenceTrace._safe_update(observation, level="ERROR", status_message=str(safe_status)[:200])

    @staticmethod
    def _safe_update(observation, **values) -> None:
        try:
            observation.update(**values)
        except Exception:
            logging.getLogger("ai-engine").warning("Langfuse observation update failed")


@contextmanager
def start_inference_trace(
    client,
    *,
    task: str,
    execution_id: str,
    request_id: str | None,
    node_id: str | None,
    user_id: str | None,
    environment: str,
    capture_content: bool,
    input_summary: dict[str, Any],
) -> Iterator[InferenceTrace]:
    if client is None:
        yield InferenceTrace(None, None, False)
        return

    trace_name = f"workflow-ai-{task}"
    metadata = {
        "task": task,
        "executionId": execution_id,
        "promptVersion": PROMPT_VERSION,
        "contentCaptured": capture_content,
    }
    if request_id:
        metadata["requestId"] = request_id
    if node_id:
        metadata["nodeId"] = node_id

    client_input = input_summary
    with client.start_as_current_observation(
        as_type="span",
        name=trace_name,
        input=client_input,
        metadata=metadata,
    ) as root_observation:
        attributes: dict[str, Any] = {
            "session_id": execution_id,
            "trace_name": trace_name,
            "version": PROMPT_VERSION,
            "tags": ["workflow", task],
            "environment": environment,
        }
        if user_id:
            attributes["user_id"] = user_id
        with propagate_attributes(**attributes):
            trace = InferenceTrace(client, root_observation, capture_content)
            try:
                yield trace
            except Exception as error:
                trace.record_failure(error)
                raise
