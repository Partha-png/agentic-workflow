import pytest
from fastapi.testclient import TestClient

from app.config import AIEngineSettings
from app.main import create_app


class FakeOpenRouterClient:
    def __init__(self, result=None):
        self.result = result or "Generated text"
        self.calls = []

    @staticmethod
    def validate_output_schema(output_schema):
        return None

    async def complete(self, **kwargs):
        self.calls.append(kwargs)
        return {
            "result": self.result,
            "model": kwargs.get("model_override") or "test/model",
            "input_tokens": 12,
            "output_tokens": 8,
            "estimated_cost": 0.00042,
            "latency_ms": 4,
        }


@pytest.fixture
def test_settings():
    return AIEngineSettings(
        internal_api_key="test-internal-key",
        openrouter_api_key="test-openrouter-key",
        openrouter_default_model="test/model",
        openrouter_base_url="https://openrouter.test/api/v1",
        openrouter_timeout_seconds=1,
        openrouter_max_attempts=2,
        max_completion_tokens=200,
    )


@pytest.fixture
def fake_openrouter_client():
    return FakeOpenRouterClient()


@pytest.fixture
def app(test_settings, fake_openrouter_client):
    return create_app(settings=test_settings, openrouter_client=fake_openrouter_client)


@pytest.fixture
def client(app):
    return TestClient(app)
