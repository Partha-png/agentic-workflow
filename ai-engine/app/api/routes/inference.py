import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request

from app.errors import AIEngineError
from app.llm.openrouter_client import OpenRouterClient
from app.schemas.inference import InferenceRequest, InferenceResponse
from app.services.inference_service import run_inference


router = APIRouter()


def get_openrouter_client(request: Request) -> OpenRouterClient:
    return request.app.state.openrouter_client


def require_internal_key(
    request: Request,
    supplied_key: Annotated[str | None, Header(alias="X-AI-Engine-Key")] = None,
) -> None:
    settings = request.app.state.settings
    if not settings.internal_api_key:
        raise AIEngineError(503, "AI_ENGINE_AUTH_NOT_CONFIGURED", "AI_ENGINE_API_KEY is not configured")
    if not supplied_key or not secrets.compare_digest(supplied_key, settings.internal_api_key):
        raise AIEngineError(401, "AI_ENGINE_AUTH_REQUIRED", "A valid internal AI engine key is required")


InternalKey = Annotated[None, Depends(require_internal_key)]
OpenRouter = Annotated[OpenRouterClient, Depends(get_openrouter_client)]


@router.post("/generate", response_model=InferenceResponse)
async def generate_text(
    request: InferenceRequest,
    _: InternalKey,
    openrouter_client: OpenRouter,
) -> dict:
    return await run_inference("generate", request, openrouter_client)


@router.post("/classify", response_model=InferenceResponse)
async def classify_input(
    request: InferenceRequest,
    _: InternalKey,
    openrouter_client: OpenRouter,
) -> dict:
    return await run_inference("classify", request, openrouter_client)


@router.post("/summarize", response_model=InferenceResponse)
async def summarize_input(
    request: InferenceRequest,
    _: InternalKey,
    openrouter_client: OpenRouter,
) -> dict:
    return await run_inference("summarize", request, openrouter_client)


@router.post("/extract", response_model=InferenceResponse)
async def extract_information(
    request: InferenceRequest,
    _: InternalKey,
    openrouter_client: OpenRouter,
) -> dict:
    return await run_inference("extract", request, openrouter_client)
