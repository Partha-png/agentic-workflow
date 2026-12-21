import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request

from app.errors import AIEngineError
from app.llm.huggingface_client import HuggingFaceRouterClient
from app.schemas.inference import InferenceRequest, InferenceResponse
from app.services.inference_service import run_inference


router = APIRouter()


def get_provider_client(request: Request) -> HuggingFaceRouterClient:
    return request.app.state.hf_client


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
ProviderClient = Annotated[HuggingFaceRouterClient, Depends(get_provider_client)]
ProviderAPIKey = Annotated[str | None, Header(alias="X-AI-Provider-Key")]


@router.post("/generate", response_model=InferenceResponse)
async def generate_text(
    inference_request: InferenceRequest,
    http_request: Request,
    _: InternalKey,
    provider_client: ProviderClient,
    provider_api_key: ProviderAPIKey = None,
) -> dict:
    return await run_inference(
        "generate",
        inference_request,
        provider_client,
        provider_api_key=provider_api_key,
        langfuse_client=http_request.app.state.langfuse_client,
        request_id=http_request.state.request_id,
        node_id=http_request.headers.get("x-node-id"),
        user_id=http_request.headers.get("x-user-id"),
    )


@router.post("/classify", response_model=InferenceResponse)
async def classify_input(
    inference_request: InferenceRequest,
    http_request: Request,
    _: InternalKey,
    provider_client: ProviderClient,
    provider_api_key: ProviderAPIKey = None,
) -> dict:
    return await run_inference(
        "classify",
        inference_request,
        provider_client,
        provider_api_key=provider_api_key,
        langfuse_client=http_request.app.state.langfuse_client,
        request_id=http_request.state.request_id,
        node_id=http_request.headers.get("x-node-id"),
        user_id=http_request.headers.get("x-user-id"),
    )


@router.post("/summarize", response_model=InferenceResponse)
async def summarize_input(
    inference_request: InferenceRequest,
    http_request: Request,
    _: InternalKey,
    provider_client: ProviderClient,
    provider_api_key: ProviderAPIKey = None,
) -> dict:
    return await run_inference(
        "summarize",
        inference_request,
        provider_client,
        provider_api_key=provider_api_key,
        langfuse_client=http_request.app.state.langfuse_client,
        request_id=http_request.state.request_id,
        node_id=http_request.headers.get("x-node-id"),
        user_id=http_request.headers.get("x-user-id"),
    )


@router.post("/extract", response_model=InferenceResponse)
async def extract_information(
    inference_request: InferenceRequest,
    http_request: Request,
    _: InternalKey,
    provider_client: ProviderClient,
    provider_api_key: ProviderAPIKey = None,
) -> dict:
    return await run_inference(
        "extract",
        inference_request,
        provider_client,
        provider_api_key=provider_api_key,
        langfuse_client=http_request.app.state.langfuse_client,
        request_id=http_request.state.request_id,
        node_id=http_request.headers.get("x-node-id"),
        user_id=http_request.headers.get("x-user-id"),
    )
