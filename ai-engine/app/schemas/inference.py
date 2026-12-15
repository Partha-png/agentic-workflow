from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class InferenceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    input: Any = None
    execution_id: str = Field(min_length=1, max_length=100)
    model: str | None = Field(default=None, min_length=1, max_length=200)
    prompt: str | None = Field(default=None, max_length=12000)
    categories: list[str] | None = Field(default=None, min_length=2, max_length=50)
    output_schema: dict[str, Any] | None = None


class UsageData(BaseModel):
    model: str
    prompt_version: str
    input_tokens: int | None = None
    output_tokens: int | None = None
    estimated_cost: float | None = Field(default=None, ge=0)
    latency_ms: int = Field(ge=0)


class InferenceResponse(BaseModel):
    success: bool = True
    result: Any
    usage: UsageData
