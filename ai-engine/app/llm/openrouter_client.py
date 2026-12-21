"""Compatibility import for clients created before the Hugging Face switch."""

from app.llm.huggingface_client import HuggingFaceRouterClient


class OpenRouterClient(HuggingFaceRouterClient):
    """Legacy test/client wrapper; production code uses per-request HF tokens."""

    async def complete(self, *args, provider_api_key=None, **kwargs):
        legacy_key = provider_api_key or self.settings.openrouter_api_key
        return await super().complete(*args, provider_api_key=legacy_key, **kwargs)
