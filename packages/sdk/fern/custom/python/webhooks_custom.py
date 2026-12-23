"""Standard Webhooks HMAC-SHA256 verification helpers for the `peal-social` Python SDK.

Using only the Python standard library (`hmac`, `hashlib`, `base64`, `json`, `time`) with constant-time
comparison and 5-minute replay protection.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import time
from typing import Any, Dict, Iterable, Optional, Protocol, Tuple


class WebhookHeaders(Protocol):
    """A dictionary, or the headers object of Flask, FastAPI, Django or httpx."""

    def items(self) -> Iterable[Tuple[str, str]]: ...


class PealWebhookVerificationError(ValueError):
    """Raised when a Peal Standard Webhooks delivery fails verification."""


def _get_header(headers: WebhookHeaders, name: str) -> Optional[str]:
    target = name.lower()
    for key, value in headers.items():
        if key.lower() == target:
            return value
    return None


def _decode_secret_bytes(secret: str) -> bytes:
    if secret.startswith("whsec_"):
        raw_part = secret[len("whsec_") :].strip()
        if not raw_part:
            raise PealWebhookVerificationError("Webhook secret is required")
        try:
            decoded = base64.b64decode(raw_part, validate=True)
            if not decoded:
                raise PealWebhookVerificationError("Webhook secret is required")
            return decoded
        except PealWebhookVerificationError:
            raise
        except Exception:
            pass
    return secret.encode("utf-8")


def verify_standard_webhook_signature(
    raw_body: str,
    headers: WebhookHeaders,
    secret: str,
    *,
    now_seconds: Optional[int] = None,
    tolerance_seconds: int = 300,
) -> bool:
    """Verify Standard Webhooks HMAC-SHA256 signature headers."""
    if not secret or not secret.strip():
        raise PealWebhookVerificationError("Webhook secret is required")

    webhook_id = _get_header(headers, "webhook-id")
    webhook_timestamp = _get_header(headers, "webhook-timestamp")
    webhook_signature = _get_header(headers, "webhook-signature")

    if (
        not webhook_id
        or not webhook_id.strip()
        or not webhook_timestamp
        or not webhook_timestamp.strip()
        or not webhook_signature
        or not webhook_signature.strip()
    ):
        raise PealWebhookVerificationError(
            "Missing Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)"
        )

    if (
        isinstance(tolerance_seconds, bool)
        or not isinstance(tolerance_seconds, (int, float))
        or not math.isfinite(tolerance_seconds)
        or tolerance_seconds < 0
    ):
        raise PealWebhookVerificationError("Invalid tolerance_seconds option")

    if now_seconds is not None and (
        isinstance(now_seconds, bool)
        or not isinstance(now_seconds, (int, float))
        or not math.isfinite(now_seconds)
    ):
        raise PealWebhookVerificationError("Invalid now_seconds option")

    trimmed_id = webhook_id.strip()
    trimmed_timestamp = webhook_timestamp.strip()
    if not (trimmed_timestamp.isascii() and trimmed_timestamp.isdigit()):
        raise PealWebhookVerificationError("Invalid webhook-timestamp header")

    parsed_timestamp = int(trimmed_timestamp)

    current_time = now_seconds if now_seconds is not None else int(time.time())
    if abs(current_time - parsed_timestamp) > tolerance_seconds:
        raise PealWebhookVerificationError(
            f"Webhook timestamp outside {tolerance_seconds}s tolerance window"
        )

    signed_content = f"{trimmed_id}.{trimmed_timestamp}.{raw_body}".encode("utf-8")
    digest = hmac.new(_decode_secret_bytes(secret), signed_content, hashlib.sha256).digest()
    expected = "v1," + base64.b64encode(digest).decode("ascii")

    candidates = [
        token.strip()
        for token in webhook_signature.split()
        if token.strip().startswith("v1,")
    ]
    if not candidates:
        raise PealWebhookVerificationError(
            "No v1 signature found in webhook-signature header"
        )

    return any(hmac.compare_digest(candidate, expected) for candidate in candidates)


def construct_standard_webhook_event(
    raw_body: str,
    headers: WebhookHeaders,
    secret: str,
    *,
    now_seconds: Optional[int] = None,
    tolerance_seconds: int = 300,
) -> Dict[str, Any]:
    """Verify the Standard Webhooks signature and return the parsed Peal event dict."""
    if not verify_standard_webhook_signature(
        raw_body,
        headers,
        secret,
        now_seconds=now_seconds,
        tolerance_seconds=tolerance_seconds,
    ):
        raise PealWebhookVerificationError("Webhook signature verification failed")

    try:
        payload = json.loads(raw_body)
    except json.JSONDecodeError as exc:
        raise PealWebhookVerificationError("Webhook body is not valid JSON") from exc

    if (
        not isinstance(payload, dict)
        or not isinstance(payload.get("event_id"), str)
        or not payload["event_id"].strip()
        or not isinstance(payload.get("type"), str)
        or not payload["type"].strip()
        or isinstance(payload.get("timestamp"), bool)
        or not isinstance(payload.get("timestamp"), int)
        or not isinstance(payload.get("data"), dict)
    ):
        raise PealWebhookVerificationError(
            "Webhook payload does not match Peal Standard Webhooks envelope"
        )

    return payload
