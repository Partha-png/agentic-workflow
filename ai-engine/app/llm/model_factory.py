from typing import Any

from app.config import AIEngineSettings
from app.errors import AIEngineError


TASK_MODEL_SETTINGS = {
    "generate": ("hf_generate_model", "openrouter_generate_model"),
    "classify": ("hf_classify_model", "openrouter_classify_model"),
    "summarize": ("hf_summarize_model", "openrouter_summarize_model"),
    "extract": ("hf_extract_model", "openrouter_extract_model"),
}


def create_completion_request(
    settings: AIEngineSettings,
    task: str,#add enum here
    model_override: str | None,
    messages: list[dict[str, str]],
    execution_id: str,
    output_schema: dict[str, Any] | None = None,
) -> dict[str, Any]:
    task_settings = TASK_MODEL_SETTINGS.get(task, ())
    task_model = next((getattr(settings, name, "") for name in task_settings if getattr(settings, name, "")), "")
    model_name = model_override or task_model or settings.hf_default_model or settings.openrouter_default_model
    if not model_name:
        raise AIEngineError(503, "AI_MODEL_NOT_CONFIGURED", "Set HF_DEFAULT_MODEL or a task-specific HF model, or choose a model on the AI node")

    request_data: dict[str, Any] = {
        "model": model_name,
        "messages": messages,
        "max_tokens": settings.max_tokens or settings.max_completion_tokens or 1000,
    }
    if output_schema:
        request_data["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "workflow_result",
                "strict": True,
                "schema": output_schema,
            },
        }
    return request_data
