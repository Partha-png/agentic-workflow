import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv


PROJECT_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(PROJECT_ENV_FILE)


@dataclass(frozen=True)
class AIEngineSettings:
    internal_api_key: str
    openrouter_api_key: str
    openrouter_default_model: str
    openrouter_base_url: str
    openrouter_timeout_seconds: float
    openrouter_max_attempts: int
    max_completion_tokens: int
    openrouter_generate_model: str = ""
    openrouter_classify_model: str = ""
    openrouter_summarize_model: str = ""
    openrouter_extract_model: str = ""


@lru_cache(maxsize=1)
def get_settings() -> AIEngineSettings:
    return AIEngineSettings(
        internal_api_key=os.getenv("AI_ENGINE_API_KEY", ""),
        openrouter_api_key=os.getenv("HF_TOKEN", ""),
        openrouter_default_model=os.getenv("OPENROUTER_DEFAULT_MODEL", "openai/gpt-oss-20b:fastest"),
        openrouter_base_url=os.getenv("OPENROUTER_BASE_URL", "https://router.huggingface.co/v1"),
        openrouter_timeout_seconds=float(os.getenv("OPENROUTER_TIMEOUT_SECONDS", "45")),
        openrouter_max_attempts=max(1, int(os.getenv("OPENROUTER_MAX_ATTEMPTS", "2"))),
        max_completion_tokens=max(1, int(os.getenv("OPENROUTER_MAX_COMPLETION_TOKENS", "1000"))),
        openrouter_generate_model=os.getenv("OPENROUTER_GENERATE_MODEL", "openai/gpt-oss-20b:fastest"),
        openrouter_classify_model=os.getenv("OPENROUTER_CLASSIFY_MODEL", "openai/gpt-oss-20b:fastest"),
        openrouter_summarize_model=os.getenv("OPENROUTER_SUMMARIZE_MODEL", "openai/gpt-oss-20b:fastest"),
        openrouter_extract_model=os.getenv("OPENROUTER_EXTRACT_MODEL", "openai/gpt-oss-20b:fastest"),
    )
