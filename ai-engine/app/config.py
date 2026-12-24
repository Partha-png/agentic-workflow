import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv


HF_ROUTER_URL = "https://router.huggingface.co/v1"
load_dotenv()


@dataclass(frozen=True)
class AIEngineSettings:
    internal_api_key: str
    hf_router_base_url: str = ""
    hf_default_model: str = ""
    hf_generate_model: str = ""
    hf_classify_model: str = ""
    hf_summarize_model: str = ""
    hf_extract_model: str = ""
    hf_timeout_seconds: float | None = None
    hf_max_attempts: int | None = None
    max_tokens: int | None = None
    langfuse_enabled: bool = False
    langfuse_capture_content: bool = False
    langfuse_environment: str = "development"

    # Legacy constructor aliases keep older local tooling working. The running
    # service never reads provider keys or models from OPENROUTER_* variables.
    openrouter_api_key: str = ""
    openrouter_default_model: str = ""
    openrouter_base_url: str = ""
    openrouter_timeout_seconds: float | None = None
    openrouter_max_attempts: int | None = None
    openrouter_generate_model: str = ""
    openrouter_classify_model: str = ""
    openrouter_summarize_model: str = ""
    openrouter_extract_model: str = ""
    max_completion_tokens: int | None = None


@lru_cache(maxsize=1)
def get_settings() -> AIEngineSettings:
    langfuse_public_key = os.getenv("LANGFUSE_PUBLIC_KEY", "").strip()
    langfuse_secret_key = os.getenv("LANGFUSE_SECRET_KEY", "").strip()
    langfuse_enabled_setting = os.getenv("LANGFUSE_ENABLED", "true").strip().lower()
    return AIEngineSettings(
        internal_api_key=os.getenv("AI_ENGINE_API_KEY", "ENyKxmx2xnHcMigQpcclNdEMbSvg5kNwe7e8EkuvzKE").strip(),
        hf_router_base_url=os.getenv("HF_ROUTER_BASE_URL", HF_ROUTER_URL).strip().rstrip("/"),
        hf_default_model=os.getenv("HF_DEFAULT_MODEL", "").strip(),
        hf_generate_model=os.getenv("HF_GENERATE_MODEL", "").strip(),
        hf_classify_model=os.getenv("HF_CLASSIFY_MODEL", "").strip(),
        hf_summarize_model=os.getenv("HF_SUMMARIZE_MODEL", "").strip(),
        hf_extract_model=os.getenv("HF_EXTRACT_MODEL", "").strip(),
        hf_timeout_seconds=max(1.0, float(os.getenv("HF_TIMEOUT_SECONDS", "45"))),
        hf_max_attempts=max(1, int(os.getenv("HF_MAX_ATTEMPTS", "2"))),
        max_tokens=max(1, int(os.getenv("HF_MAX_TOKENS", "1000"))),
        langfuse_enabled=bool(langfuse_public_key and langfuse_secret_key)
        and langfuse_enabled_setting not in {"0", "false", "no", "off"},
        langfuse_capture_content=os.getenv("LANGFUSE_CAPTURE_CONTENT", "false").strip().lower() in {"1", "true", "yes", "on"},
        langfuse_environment=os.getenv("LANGFUSE_TRACING_ENVIRONMENT", "development").strip() or "development",
    )
