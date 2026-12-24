import asyncio
import json
from time import perf_counter
from typing import Any

import httpx
from jsonschema import Draft202012Validator, SchemaError, ValidationError

from app.config import AIEngineSettings, HF_ROUTER_URL
from app.errors import AIEngineError
from app.llm.model_factory import create_completion_request


class HuggingFaceRouterClient:
    """OpenAI-compatible HTTP client for Hugging Face Inference Providers."""

    def __init__(self, settings: AIEngineSettings, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.settings = settings
        self.transport = transport

    async def complete(
        self,
        task: str,
        messages: list[dict[str, str]],
        execution_id: str,
        model_override: str | None = None,
        output_schema: dict[str, Any] | None = None,
        provider_api_key: str | None = None,
    ) -> dict[str, Any]:
        api_key = provider_api_key
        if not api_key:
            raise AIEngineError(
                400,
                "AI_PROVIDER_KEY_REQUIRED",
                "Save your Hugging Face API token in AI provider settings before running AI nodes",
            )

        request_data = create_completion_request(
            settings=self.settings,
            task=task,
            model_override=model_override,
            messages=messages,
            execution_id=execution_id,
            output_schema=output_schema,
        )
        started_at = perf_counter()
        response_data = await self._send_request(request_data, api_key)
        latency_ms = max(0, round((perf_counter() - started_at) * 1000))

        try:
            content = response_data["choices"][0]["message"]["content"]
            model_name = response_data["model"]
        except (KeyError, IndexError, TypeError) as error:
            raise AIEngineError(502, "INVALID_AI_PROVIDER_RESPONSE", "Hugging Face returned an unexpected response") from error

        if not isinstance(content, str) or not content.strip():
            raise AIEngineError(502, "EMPTY_AI_OUTPUT", "Hugging Face returned an empty response")

        result: Any = content.strip()
        if output_schema is not None:
            result = self._parse_and_validate_json(content, output_schema)

        usage = response_data.get("usage") or {}
        return {
            "result": result,
            "model": model_name,
            "input_tokens": self._read_token_count(usage.get("prompt_tokens")),
            "output_tokens": self._read_token_count(usage.get("completion_tokens")),
            "estimated_cost": self._read_cost(usage.get("cost")),
            "latency_ms": latency_ms,
        }

    async def _send_request(self, request_data: dict[str, Any], api_key: str) -> dict[str, Any]:
        base_url = self.settings.hf_router_base_url or self.settings.openrouter_base_url or HF_ROUTER_URL
        endpoint = f"{base_url.rstrip('/')}/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        timeout_seconds = self.settings.hf_timeout_seconds or self.settings.openrouter_timeout_seconds or 45
        max_attempts = self.settings.hf_max_attempts or self.settings.openrouter_max_attempts or 2

        for attempt in range(max_attempts):
            try:
                async with httpx.AsyncClient(timeout=timeout_seconds, transport=self.transport) as client:
                    response = await client.post(endpoint, headers=headers, json=request_data)
            except httpx.TimeoutException as error:
                if attempt + 1 < max_attempts:
                    await asyncio.sleep(0.25 * (attempt + 1))
                    continue
                raise AIEngineError(504, "AI_PROVIDER_TIMEOUT", "Hugging Face did not respond before the timeout") from error
            except httpx.RequestError as error:
                if attempt + 1 < max_attempts:
                    await asyncio.sleep(0.25 * (attempt + 1))
                    continue
                raise AIEngineError(503, "AI_PROVIDER_UNAVAILABLE", "Hugging Face could not be reached") from error

            if response.status_code == 429:
                raise AIEngineError(429, "AI_PROVIDER_RATE_LIMITED", "The Hugging Face Inference Providers rate limit was reached")
            if response.status_code >= 500 and attempt + 1 < max_attempts:
                await asyncio.sleep(0.25 * (attempt + 1))
                continue
            if response.status_code in (401, 403):
                raise AIEngineError(502, "AI_PROVIDER_AUTH_FAILED", "Hugging Face rejected the saved API token ai auth failure")
            if response.is_error:
                
                try:
                    error_detail = response.json().get("error", response.text)
                except ValueError:
                    error_detail = response.text
                print(f"HF Error [{response.status_code}]: {error_detail}")
                raise AIEngineError(
                       502,
                        "AI_PROVIDER_REQUEST_FAILED",
                        f"Hugging Face API failure ({response.status_code}): {error_detail}"
                    )
            try:
                return response.json()
            except (ValueError, json.JSONDecodeError) as error:
                raise AIEngineError(502, "INVALID_AI_PROVIDER_RESPONSE", "Hugging Face returned invalid JSON") from error

        raise AIEngineError(503, "AI_PROVIDER_UNAVAILABLE", "Hugging Face could not complete the request")

    @staticmethod
    def _parse_and_validate_json(content: str, output_schema: dict[str, Any]) -> Any:
        try:
            result = json.loads(content)
        except json.JSONDecodeError as error:
            raise AIEngineError(502, "INVALID_AI_OUTPUT", "The AI response was not valid JSON") from error

        try:
            Draft202012Validator(output_schema).validate(result)
        except ValidationError as error:
            raise AIEngineError(502, "INVALID_AI_OUTPUT", "The AI response did not match the required output schema") from error
        return result

    @staticmethod
    def validate_output_schema(output_schema: dict[str, Any]) -> None:
        try:
            Draft202012Validator.check_schema(output_schema)
        except SchemaError as error:
            raise AIEngineError(422, "INVALID_OUTPUT_SCHEMA", "The output schema is not a valid JSON Schema") from error

    @staticmethod
    def _read_token_count(value: Any) -> int | None:
        return value if isinstance(value, int) and value >= 0 else None

    @staticmethod
    def _read_cost(value: Any) -> float | None:
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0:
            return float(value)
        return None
