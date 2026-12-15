def test_health_does_not_require_provider_credentials(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_generate_requires_internal_authentication(client):
    response = client.post(
        "/internal/v1/inference/generate",
        json={"execution_id": "execution-1", "input": {"order": 42}, "prompt": "Write a summary"},
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AI_ENGINE_AUTH_REQUIRED"


def test_generate_returns_text_and_provider_usage(client, fake_openrouter_client):
    response = client.post(
        "/internal/v1/inference/generate",
        headers={"X-AI-Engine-Key": "test-internal-key"},
        json={"execution_id": "execution-1", "input": {"order": 42}, "prompt": "Write a summary"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["result"] == "Generated text"
    assert body["usage"] == {
        "model": "test/model",
        "prompt_version": "v1",
        "input_tokens": 12,
        "output_tokens": 8,
        "estimated_cost": 0.00042,
        "latency_ms": 4,
    }
    assert fake_openrouter_client.calls[0]["messages"][1]["content"].endswith('{"order":42}')


def test_request_validation_returns_a_safe_error_envelope(client):
    response = client.post(
        "/internal/v1/inference/classify",
        headers={"X-AI-Engine-Key": "test-internal-key"},
        json={"execution_id": "execution-1", "input": "message", "categories": ["urgent"]},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_AI_REQUEST"


def test_classification_rejects_a_category_not_in_the_requested_list(client, fake_openrouter_client):
    fake_openrouter_client.result = {"category": "spam", "confidence": 0.9}
    response = client.post(
        "/internal/v1/inference/classify",
        headers={"X-AI-Engine-Key": "test-internal-key"},
        json={
            "execution_id": "execution-2",
            "input": {"subject": "Hello"},
            "categories": ["support", "sales"],
        },
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "INVALID_AI_OUTPUT"


def test_classification_returns_a_validated_category_and_confidence(client, fake_openrouter_client):
    fake_openrouter_client.result = {"category": "support", "confidence": 0.94}
    response = client.post(
        "/internal/v1/inference/classify",
        headers={"X-AI-Engine-Key": "test-internal-key"},
        json={
            "execution_id": "execution-4",
            "input": {"email_content": "I need assistance"},
            "categories": ["support", "sales", "other"],
        },
    )

    assert response.status_code == 200
    assert response.json()["result"] == {"category": "support", "confidence": 0.94}


def test_extraction_requires_a_schema(client):
    response = client.post(
        "/internal/v1/inference/extract",
        headers={"X-AI-Engine-Key": "test-internal-key"},
        json={"execution_id": "execution-3", "input": "Order 42"},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "OUTPUT_SCHEMA_REQUIRED"
