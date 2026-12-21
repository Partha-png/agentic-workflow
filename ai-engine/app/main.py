import asyncio
import json
import logging
import os
import re
import time
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from langfuse import get_client

from app.api.routes.inference import router as inference_router
from app.config import AIEngineSettings, get_settings
from app.errors import AIEngineError
from app.llm.huggingface_client import HuggingFaceRouterClient


def create_app(
    settings: AIEngineSettings | None = None,
    provider_client: HuggingFaceRouterClient | None = None,
    openrouter_client: HuggingFaceRouterClient | None = None,
) -> FastAPI:
    engine_settings = settings or get_settings()
    langfuse_client = get_client() if engine_settings.langfuse_enabled else None

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        if langfuse_client is not None:
            try:
                await asyncio.to_thread(langfuse_client.shutdown)
            except Exception:
                logging.getLogger("ai-engine").warning("Langfuse shutdown did not flush cleanly")

    app = FastAPI(title="AI Workflow Platform AI Engine", version="0.2.0", lifespan=lifespan)
    app.state.settings = engine_settings
    app.state.hf_client = provider_client or openrouter_client or HuggingFaceRouterClient(engine_settings)
    app.state.openrouter_client = app.state.hf_client
    app.state.langfuse_client = langfuse_client

    if bool(os.getenv("LANGFUSE_PUBLIC_KEY")) != bool(os.getenv("LANGFUSE_SECRET_KEY")):
        logging.getLogger("ai-engine").warning("Langfuse tracing is disabled because both project keys are required")
    elif engine_settings.langfuse_enabled:
        logging.getLogger("ai-engine").info(json.dumps({
            "event": "langfuse.enabled",
            "environment": engine_settings.langfuse_environment,
            "content_capture": engine_settings.langfuse_capture_content,
        }))

    @app.middleware("http")
    async def log_request(request: Request, call_next):
        supplied_id = request.headers.get("x-request-id", "")
        request_id = supplied_id if re.fullmatch(r"[A-Za-z0-9._-]{1,100}", supplied_id) else str(uuid4())
        request.state.request_id = request_id
        started_at = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception as error:
            logging.getLogger("ai-engine").exception(json.dumps({
                "event": "ai.http.unhandled_error",
                "request_id": request_id,
                "execution_id": request.headers.get("x-execution-id"),
                "node_id": request.headers.get("x-node-id"),
                "method": request.method,
                "path": request.url.path,
                "error_type": type(error).__name__,
            }))
            raise
        response.headers["X-Request-ID"] = request_id
        logging.getLogger("ai-engine").info(json.dumps({
            "event": "ai.http.request",
            "request_id": request_id,
            "execution_id": request.headers.get("x-execution-id"),
            "node_id": request.headers.get("x-node-id"),
            "method": request.method,
            "path": request.url.path,
            "status_code": response.status_code,
            "duration_ms": round((time.perf_counter() - started_at) * 1000, 2),
        }))
        return response

    @app.exception_handler(AIEngineError)
    async def handle_ai_engine_error(request: Request, error: AIEngineError) -> JSONResponse:
        return JSONResponse(
            status_code=error.status_code,
            content={
                "success": False,
                "error": {"code": error.code, "message": error.message},
            },
        )

    @app.exception_handler(RequestValidationError)
    async def handle_request_validation_error(request: Request, error: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "success": False,
                "error": {"code": "INVALID_AI_REQUEST", "message": "The AI inference request is invalid"},
            },
        )

    @app.get("/health")
    async def health_check() -> dict[str, str]:
        """Report process liveness without making a paid provider request."""
        return {"status": "ok"}

    app.include_router(inference_router, prefix="/internal/v1/inference", tags=["inference"])
    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
