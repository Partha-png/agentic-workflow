from typing import Any

from app.config import AIEngineSettings
from app.errors import AIEngineError


TASK_MODEL_SETTINGS = {
    "generate": "openrouter_generate_model",
    "classify": "openrouter_classify_model",
    "summarize": "openrouter_summarize_model",
    "extract": "openrouter_extract_model",
}


def create_completion_request(
    settings: AIEngineSettings,
    task: str,#add enum here
    model_override: str | None,
    messages: list[dict[str, str]],
    execution_id: str,
    output_schema: dict[str, Any] | None = None,
) -> dict[str, Any]:
    task_setting = TASK_MODEL_SETTINGS.get(task)
    task_model = getattr(settings, task_setting, "") if task_setting else ""
    model_name = model_override or task_model or settings.openrouter_default_model
    if not model_name:
        raise AIEngineError(503, "AI_MODEL_NOT_CONFIGURED", "Configure a model on the node, for this task, or as OPENROUTER_DEFAULT_MODEL")

    request_data: dict[str, Any] = {
        "model": model_name,
        "messages": messages,
        "max_completion_tokens": settings.max_completion_tokens,
        "metadata": {"execution_id": execution_id},
    }
    if output_schema:
        request_data["provider"] = {"require_parameters": True}
        request_data["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "workflow_result",
                "strict": True,
                "schema": output_schema,
            },
        }
    return request_data
