"""Gemini-only inference with adaptive AIMD rate control, multi-key/model routing, and single-flight dedup."""
from __future__ import annotations

import hashlib
import logging
import os
import random
import re
import threading
import time
from dataclasses import dataclass, field

from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

from cloud_store import ROOT

load_dotenv(ROOT / ".env", override=True)
logger = logging.getLogger("gradecraft.gemini")

MODEL_DEFAULT = os.getenv("GEMINI_MODEL", os.getenv("GEMINI_OCR_MODEL", "gemini-3.8-flash"))
MAX_IN_FLIGHT = max(1, min(24, int(os.getenv("GEMINI_MAX_IN_FLIGHT", "12"))))
DEFAULT_FALLBACK_MODELS = ("gemini-3.7-flash", "gemini-3.6-flash", "gemini-3-flash-preview")
_RETRYABLE_STATUS_CODES = {408, 429, 500, 502, 503, 504}
_UNAVAILABLE_MODEL_STATUS = {404}
_AUTH_ERROR_STATUS = {401, 403}


def _parse_rpm_setting(raw: str | None) -> tuple[bool, float, float]:
    """Return (auto_mode, initial_rpm, max_rpm)."""
    text = (raw or "auto").strip().casefold()
    if not text or text == "auto":
        return True, 48.0, 600.0
    try:
        rpm = max(1.0, float(text))
    except ValueError:
        return True, 48.0, 600.0
    return False, min(rpm, max(12.0, rpm * 0.85 if rpm > 60 else rpm)), rpm


def _load_api_keys() -> list[str]:
    keys: list[str] = []
    multi = os.getenv("GEMINI_API_KEYS", "")
    for chunk in re.split(r"[\s,;]+", multi.strip()):
        cleaned = chunk.strip().strip('"').strip("'")
        if cleaned and cleaned not in keys:
            keys.append(cleaned)
    single = os.getenv("GEMINI_API_KEY", "").strip().strip('"').strip("'")
    if single and single not in keys:
        keys.insert(0, single)
    return keys


def _fallback_models_for(primary: str) -> list[str]:
    enabled = os.getenv("GEMINI_RATE_LIMIT_FALLBACK", "1").strip().casefold()
    if enabled in {"0", "false", "no", "off"}:
        return []
    raw = os.getenv("GEMINI_FALLBACK_MODELS", "")
    items = [m.strip() for m in raw.split(",") if m.strip()] if raw.strip() else list(DEFAULT_FALLBACK_MODELS)
    return [m for m in items if m != primary]


@dataclass
class _BucketState:
    key_index: int
    model: str
    auto_mode: bool
    rpm: float
    max_rpm: float
    min_rpm: float = 4.0
    cwnd: int = 4
    in_flight: int = 0
    tokens: float = 2.0
    last_refill: float = field(default_factory=time.monotonic)
    cooldown_until: float = 0.0
    success_streak: int = 0
    disabled: bool = False
    daily_exhausted: bool = False
    total_calls: int = 0
    total_429s: int = 0

    def _refill(self, now: float) -> None:
        elapsed = max(0.0, now - self.last_refill)
        self.last_refill = now
        rate_per_sec = self.rpm / 60.0
        max_burst = min(4.0, max(1.0, self.rpm / 20.0))
        self.tokens = min(max_burst, self.tokens + elapsed * rate_per_sec)

    def available_wait(self, now: float) -> float:
        if self.disabled or self.daily_exhausted:
            return float("inf")
        if now < self.cooldown_until:
            return self.cooldown_until - now
        if self.in_flight >= self.cwnd:
            return 0.15
        self._refill(now)
        if self.tokens >= 1.0:
            return 0.0
        rate_per_sec = max(0.05, self.rpm / 60.0)
        return (1.0 - self.tokens) / rate_per_sec

    def try_acquire(self, now: float) -> bool:
        if self.disabled or self.daily_exhausted:
            return False
        if now < self.cooldown_until or self.in_flight >= self.cwnd:
            return False
        self._refill(now)
        if self.tokens < 1.0:
            return False
        self.tokens -= 1.0
        self.in_flight += 1
        self.total_calls += 1
        return True

    def release_success(self, now: float) -> None:
        self.in_flight = max(0, self.in_flight - 1)
        self.success_streak += 1
        threshold = 4 if self.auto_mode else 10
        if self.success_streak >= threshold:
            self.success_streak = 0
            self.rpm = min(self.max_rpm, self.rpm * 1.2 + 3.0)
            self.cwnd = min(MAX_IN_FLIGHT, self.cwnd + 1)

    def release_error(self, now: float, *, status: int | None, retry_delay: float | None,
                      daily_limit_zero: bool = False, disable_bucket: bool = False) -> None:
        self.in_flight = max(0, self.in_flight - 1)
        self.success_streak = 0
        if disable_bucket:
            self.disabled = True
            return
        if daily_limit_zero:
            self.daily_exhausted = True
            self.cooldown_until = now + 3600.0
            return
        if status == 429:
            self.total_429s += 1
            self.rpm = max(self.min_rpm, self.rpm * 0.55)
            self.cwnd = max(1, self.cwnd // 2)
            base_delay = retry_delay if retry_delay is not None else min(30.0, max(2.0, 60.0 / max(1.0, self.rpm)))
            jitter = random.uniform(0.1, 0.75)
            self.cooldown_until = max(self.cooldown_until, now + base_delay + jitter)
            self.tokens = 0.0
        elif status in _RETRYABLE_STATUS_CODES or status is None:
            delay = retry_delay if retry_delay is not None else 1.5
            self.cooldown_until = max(self.cooldown_until, now + delay + random.uniform(0.05, 0.4))


_state_lock = threading.Lock()
_clients: dict[int, genai.Client] = {}
_buckets: dict[tuple[int, str], _BucketState] = {}
_disabled_models: set[str] = set()
_disabled_keys: set[int] = set()
_cached_keys_sig: str = ""

_inflight_lock = threading.Lock()
_inflight_events: dict[str, tuple[threading.Event, dict]] = {}


def _sync_keys() -> list[str]:
    global _cached_keys_sig
    keys = _load_api_keys()
    if not keys:
        raise RuntimeError("Set GEMINI_API_KEY in .env to use Gemini OCR and grading.")
    sig = "|".join(hashlib.sha256(k.encode()).hexdigest()[:12] for k in keys)
    with _state_lock:
        if sig != _cached_keys_sig:
            _clients.clear()
            _buckets.clear()
            _disabled_models.clear()
            _disabled_keys.clear()
            _cached_keys_sig = sig
    return keys


def _client_for_key(key_index: int, key_value: str) -> genai.Client:
    with _state_lock:
        client = _clients.get(key_index)
        if client is None:
            client = genai.Client(
                api_key=key_value,
                http_options=types.HttpOptions(
                    timeout=180_000,
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
            _clients[key_index] = client
        return client


def _bucket_for(key_index: int, model: str) -> _BucketState:
    bucket_key = (key_index, model)
    bucket = _buckets.get(bucket_key)
    if bucket is None:
        auto_mode, initial_rpm, max_rpm = _parse_rpm_setting(os.getenv("GEMINI_REQUESTS_PER_MINUTE"))
        initial_cwnd = min(MAX_IN_FLIGHT, max(2, min(4 if auto_mode else 8, int(initial_rpm // 15) or 2)))
        bucket = _BucketState(
            key_index=key_index,
            model=model,
            auto_mode=auto_mode,
            rpm=initial_rpm,
            max_rpm=max_rpm,
            cwnd=initial_cwnd,
        )
        _buckets[bucket_key] = bucket
    return bucket


def _extract_status(exc: Exception) -> int | None:
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int):
            return val
    resp = getattr(exc, "response", None)
    if resp is not None:
        sc = getattr(resp, "status_code", None)
        if isinstance(sc, int):
            return sc
    msg = str(exc)
    match = re.search(r"\b(400|401|403|404|408|429|500|502|503|504)\b", msg)
    return int(match.group(1)) if match else None


def _extract_retry_delay(exc: Exception) -> float | None:
    resp = getattr(exc, "response", None)
    if resp is not None:
        headers = getattr(resp, "headers", None) or {}
        ra = headers.get("Retry-After") or headers.get("retry-after")
        if ra:
            try:
                return max(0.5, min(90.0, float(ra)))
            except ValueError:
                pass
    text = str(exc)
    for pat in (
        r"retry\s+in\s+([0-9]+(?:\.[0-9]+)?)\s*s",
        r"retryDelay['\"]?\s*[:=]\s*['\"]?([0-9]+(?:\.[0-9]+)?)\s*s",
    ):
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            try:
                return max(0.5, min(90.0, float(m.group(1))))
            except ValueError:
                pass
    return None


def _is_daily_quota_exhausted(exc: Exception) -> bool:
    text = str(exc).casefold()
    return ("limit: 0" in text or "perday" in text or "daily" in text) and "429" in text


def _is_thinking_config_error(exc: Exception) -> bool:
    text = str(exc).casefold()
    return "thinking" in text and ("400" in text or "invalid_argument" in text)


def _select_candidate(keys: list[str], models: list[str], now: float) -> tuple[int | None, str | None, float]:
    """Pick the best ready (key_index, model), or minimum wait time across all active buckets."""
    primary = models[0]
    with _state_lock:
        # 1. Prefer primary model across all active keys first.
        best_wait = float("inf")
        if primary not in _disabled_models:
            for ki in range(len(keys)):
                if ki in _disabled_keys:
                    continue
                b = _bucket_for(ki, primary)
                if b.try_acquire(now):
                    return ki, primary, 0.0
                w = b.available_wait(now)
                if w < best_wait:
                    best_wait = w

        # 2. Only fall back to equivalent-tier models if primary has a noticeable cooldown/wait (> 0.75s).
        if best_wait > 0.75:
            for alt_model in models[1:]:
                if alt_model in _disabled_models:
                    continue
                for ki in range(len(keys)):
                    if ki in _disabled_keys:
                        continue
                    b = _bucket_for(ki, alt_model)
                    if b.try_acquire(now):
                        return ki, alt_model, 0.0
                    w = b.available_wait(now)
                    if w < best_wait:
                        best_wait = w

        return None, None, best_wait


def _strip_thinking_config(config):
    if config is None or not getattr(config, "thinking_config", None):
        return config
    data = config.model_dump(exclude_none=True) if hasattr(config, "model_dump") else {}
    data.pop("thinking_config", None)
    return types.GenerateContentConfig(**data) if data else None


def generate(model: str, contents, *, config=None):
    """Run one Gemini call with coordinated AIMD rate limiting, retries, and fallback routing."""
    keys = _sync_keys()
    primary = model or MODEL_DEFAULT
    models = [primary] + _fallback_models_for(primary)
    max_attempts = max(4, int(os.getenv("GEMINI_MAX_ATTEMPTS", "10")))
    deadline = time.monotonic() + float(os.getenv("GEMINI_MAX_WAIT_SECONDS", "180"))
    last_exc: Exception | None = None
    active_config = config
    attempt = 0

    while attempt < max_attempts:
        now = time.monotonic()
        if now >= deadline:
            break
        ki, chosen_model, wait_s = _select_candidate(keys, models, now)
        if ki is None or chosen_model is None:
            if wait_s == float("inf"):
                break
            sleep_for = min(max(0.03, wait_s), max(0.05, deadline - now))
            time.sleep(sleep_for)
            continue

        attempt += 1
        client = _client_for_key(ki, keys[ki])
        try:
            response = client.models.generate_content(
                model=chosen_model,
                contents=contents,
                config=active_config,
            )
            with _state_lock:
                _bucket_for(ki, chosen_model).release_success(time.monotonic())
            return response
        except Exception as exc:
            last_exc = exc
            status = _extract_status(exc)
            retry_delay = _extract_retry_delay(exc)
            daily_zero = _is_daily_quota_exhausted(exc)

            if status in _AUTH_ERROR_STATUS:
                with _state_lock:
                    _disabled_keys.add(ki)
                    _bucket_for(ki, chosen_model).release_error(
                        time.monotonic(), status=status, retry_delay=None, disable_bucket=True
                    )
                logger.warning("Gemini API key #%d rejected with HTTP %s; disabling key for session", ki + 1, status)
                continue

            if status in _UNAVAILABLE_MODEL_STATUS:
                with _state_lock:
                    _disabled_models.add(chosen_model)
                    _bucket_for(ki, chosen_model).release_error(
                        time.monotonic(), status=status, retry_delay=None, disable_bucket=True
                    )
                logger.warning("Gemini model %s returned 404; removing from active pool", chosen_model)
                continue

            if _is_thinking_config_error(exc) and getattr(active_config, "thinking_config", None) is not None:
                with _state_lock:
                    _bucket_for(ki, chosen_model).in_flight = max(
                        0, _bucket_for(ki, chosen_model).in_flight - 1
                    )
                active_config = _strip_thinking_config(active_config)
                attempt -= 1
                continue

            is_retryable = status in _RETRYABLE_STATUS_CODES
            if not is_retryable and status is None:
                # Network/connection timeouts are retryable; value/serialization errors are not.
                name = type(exc).__name__.casefold()
                msg = str(exc).casefold()
                is_retryable = any(tok in name or tok in msg for tok in ("timeout", "connect", "reset", "eof", "remote"))

            with _state_lock:
                _bucket_for(ki, chosen_model).release_error(
                    time.monotonic(),
                    status=status,
                    retry_delay=retry_delay,
                    daily_limit_zero=daily_zero,
                )

            if status == 429:
                logger.warning(
                    "Gemini 429 on model=%s key=#%d (delay=%ss); AIMD adjusted rate",
                    chosen_model, ki + 1, f"{retry_delay:.1f}" if retry_delay else "auto",
                )

            if not is_retryable:
                raise

    if last_exc is not None:
        raise last_exc
    raise RuntimeError("No healthy Gemini API key or model was available to complete the request.")


def single_flight(key: str, fn):
    """Coalesce concurrent calls for the exact same uncached key onto a single execution."""
    with _inflight_lock:
        entry = _inflight_events.get(key)
        if entry is None:
            event = threading.Event()
            box: dict = {}
            _inflight_events[key] = (event, box)
            leader = True
        else:
            event, box = entry
            leader = False

    if not leader:
        event.wait()
        if "error" in box:
            raise box["error"]
        return box["value"]

    try:
        value = fn()
        box["value"] = value
        return value
    except BaseException as exc:
        box["error"] = exc
        raise
    finally:
        with _inflight_lock:
            _inflight_events.pop(key, None)
        event.set()


def scheduler_stats() -> dict:
    """Return live diagnostic rate-limiter metrics per (key, model) bucket."""
    with _state_lock:
        return {
            "max_in_flight": MAX_IN_FLIGHT,
            "disabled_models": sorted(_disabled_models),
            "buckets": [
                {
                    "key_index": b.key_index,
                    "model": b.model,
                    "rpm": round(b.rpm, 1),
                    "cwnd": b.cwnd,
                    "in_flight": b.in_flight,
                    "total_calls": b.total_calls,
                    "total_429s": b.total_429s,
                    "cooldown_remaining": round(max(0.0, b.cooldown_until - time.monotonic()), 2),
                }
                for b in _buckets.values()
            ],
        }


def json_config(schema: dict, *, max_output_tokens=8192, media_resolution=None, thinking_level=None):
    values = {
        "response_mime_type": "application/json",
        "response_json_schema": schema,
        "max_output_tokens": max_output_tokens,
    }
    if media_resolution:
        values["media_resolution"] = media_resolution
    if thinking_level:
        values["thinking_config"] = types.ThinkingConfig(thinking_level=thinking_level)
    return types.GenerateContentConfig(**values)
