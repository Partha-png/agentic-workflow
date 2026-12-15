import asyncio
import json
from dataclasses import replace

import httpx
import pytest

from app.errors import AIEngineError
from app.llm.model_factory import create_completion_request
from app.llm.openrouter_client import OpenRouterClient


def test_openrouter_request_returns_validated_result_and_usage(test_settings):
    captured = {}
    schema = {
        "type": "object",
        "properties": {"order_id": {"type": "integer"}},
        "required": ["order_id"],
        "additionalProperties": False,
    }

    def provider(request):
        captured["authorization"] = request.headers["Authorization"]
        captured["url"] = str(request.url)
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "model": "test/model",
                "choices": [{"message": {"content": '{"order_id":42}'}}],
                "usage": {"prompt_tokens": 30, "completion_tokens": 8, "cost": 0.00042},
            },
        )

    client = OpenRouterClient(test_settings, transport=httpx.MockTransport(provider))
    result = asyncio.run(client.complete(
        task="extract",
        messages=[{"role": "user", "content": "extract the order"}],
        execution_id="execution-1",
        output_schema=schema,
    ))

    assert captured["authorization"] == "Bearer test-openrouter-key"
    assert captured["url"] == "https://openrouter.test/api/v1/chat/completions"
    assert captured["body"]["max_completion_tokens"] == 200
    assert captured["body"]["response_format"]["type"] == "json_schema"
    assert captured["body"]["metadata"] == {"execution_id": "execution-1"}
    assert result["result"] == {"order_id": 42}
    assert result["input_tokens"] == 30
    assert result["output_tokens"] == 8
    assert result["estimated_cost"] == 0.00042


def test_openrouter_rejects_json_that_does_not_match_the_schema(test_settings):
    def provider(_request):
        return httpx.Response(
            200,
            json={
                "model": "test/model",
                "choices": [{"message": {"content": '{"order_id":"wrong"}'}}],
                "usage": {},
            },
        )

    client = OpenRouterClient(test_settings, transport=httpx.MockTransport(provider))
    with pytest.raises(AIEngineError) as error:
        asyncio.run(client.complete(
            task="extract",
            messages=[],
            execution_id="execution-2",
            output_schema={"type": "object", "properties": {"order_id": {"type": "integer"}}},
        ))

    assert error.value.code == "INVALID_AI_OUTPUT"


def test_openrouter_maps_rate_limits_to_a_controlled_error(test_settings):
    client = OpenRouterClient(
        test_settings,
        transport=httpx.MockTransport(lambda _request: httpx.Response(429)),
    )
    with pytest.raises(AIEngineError) as error:
        asyncio.run(client.complete(task="generate", messages=[], execution_id="execution-3"))

    assert error.value.status_code == 429
    assert error.value.code == "AI_PROVIDER_RATE_LIMITED"


def test_openrouter_retries_a_provider_server_error(test_settings):
    calls = 0

    def provider(_request):
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(503)
        return httpx.Response(
            200,
            json={
                "model": "test/model",
                "choices": [{"message": {"content": "done"}}],
                "usage": {},
            },
        )

    client = OpenRouterClient(test_settings, transport=httpx.MockTransport(provider))
    result = asyncio.run(client.complete(task="generate", messages=[], execution_id="execution-4"))

    assert calls == 2
    assert result["result"] == "done"


def test_model_factory_prefers_node_then_task_then_global_model(test_settings):
    settings = replace(test_settings, openrouter_classify_model="task/classify-model")
    request_data = create_completion_request(
        settings=settings,
        task="classify",
        model_override=None,
        messages=[],
        execution_id="execution-5",
    )
    assert request_data["model"] == "task/classify-model"

    override_request = create_completion_request(
        settings=settings,
        task="classify",
        model_override="node/override-model",
        messages=[],
        execution_id="execution-6",
    )
    assert override_request["model"] == "node/override-model"

    fallback_settings = replace(settings, openrouter_classify_model="")
    fallback_request = create_completion_request(
        settings=fallback_settings,
        task="classify",
        model_override=None,
        messages=[],
        execution_id="execution-7",
    )
    assert fallback_request["model"] == "test/model"
