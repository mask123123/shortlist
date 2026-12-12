"""One OpenAI-compatible client (Nebius Token Factory by default) with timing for the badge."""
from __future__ import annotations

import json
import logging
import re
import time

from openai import AsyncOpenAI

from . import store
from .config import settings

log = logging.getLogger("advisor.llm")
_client: AsyncOpenAI | None = None


def client() -> AsyncOpenAI:
    global _client
    if _client is None:
        _client = AsyncOpenAI(
            base_url=settings.llm_base_url, api_key=settings.llm_api_key,
            timeout=settings.llm_timeout, max_retries=0,
        )
    return _client


def _parse_json(text: str) -> dict:
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        return json.loads(m.group(0)) if m else {}


async def chat_json(system: str, messages: list[dict], max_tokens: int = 400,
                    model: str | None = None, timeout: float | None = None) -> dict | None:
    """Return parsed JSON, or None if the LLM is off, slow or broken (caller falls back to rules)."""
    if not settings.llm_enabled:
        return None
    started = time.perf_counter()
    try:
        r = await client().chat.completions.create(
            model=model or settings.llm_model,
            timeout=timeout or settings.llm_timeout,
            messages=[{"role": "system", "content": system}, *messages],
            temperature=0.2,
            max_tokens=max_tokens,
            response_format={"type": "json_object"},
        )
    except Exception as exc:  # timeout, auth, model id, network: all degrade to rules
        log.warning("llm call failed: %s", type(exc).__name__)
        return None
    latency_ms = int((time.perf_counter() - started) * 1000)
    tokens = r.usage.completion_tokens if r.usage else None
    tps = round(tokens / latency_ms * 1000, 1) if tokens and latency_ms else None
    store.log_llm_call(r.model or model or settings.llm_model, latency_ms, tps)
    try:
        return _parse_json(r.choices[0].message.content or "")
    except (json.JSONDecodeError, IndexError):
        return None
