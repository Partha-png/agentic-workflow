import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api.routes.inference import router as inference_router
from app.config import AIEngineSettings, get_settings
from app.errors import AIEngineError
from app.llm.openrouter_client import OpenRouterClient


def create_app(
    settings: AIEngineSettings | None = None,
    openrouter_client: OpenRouterClient | None = None,
) -> FastAPI:
    engine_settings = settings or get_settings()
    app = FastAPI(title="AI Workflow Platform AI Engine", version="0.2.0")
    app.state.settings = engine_settings
    app.state.openrouter_client = openrouter_client or OpenRouterClient(engine_settings)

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
