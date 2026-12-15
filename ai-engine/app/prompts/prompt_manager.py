import json
from pathlib import Path
from typing import Any

from app.errors import AIEngineError


PROMPT_VERSION = "v1"
PROMPT_DIRECTORY = Path(__file__).parent / "versions" / PROMPT_VERSION
TASK_PROMPTS = {
    "generate": "text_generation.txt",
    "classify": "classification.txt",
    "summarize": "summarization.txt",
    "extract": "structured_extraction.txt",
}


def create_messages(
    task: str,
    input_data: Any,
    instruction: str | None = None,
    categories: list[str] | None = None,
    output_schema: dict[str, Any] | None = None,
) -> list[dict[str, str]]:
    prompt_file = TASK_PROMPTS.get(task)
    if not prompt_file:
        raise AIEngineError(400, "UNSUPPORTED_AI_TASK", "The requested AI task is not supported")

    system_message = (PROMPT_DIRECTORY / prompt_file).read_text(encoding="utf-8").strip()
    if instruction:
        system_message += f"\n\nAdditional instruction:\n{instruction.strip()}"
    if categories:
        system_message += f"\n\nAllowed categories (choose one exactly): {json.dumps(categories, ensure_ascii=False)}"
    if output_schema:
        system_message += "\n\nThe response must match the JSON schema provided in the request."

    input_json = json.dumps(input_data, ensure_ascii=False, separators=(",", ":"))
    user_message = f"Workflow input (JSON):\n{input_json}"
    return [
        {"role": "system", "content": system_message},
        {"role": "user", "content": user_message},
    ]
