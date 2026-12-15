"""Standard Webhooks HMAC-SHA256 verification helpers for the `peal-social` Python SDK.

Using only the Python standard library (`hmac`, `hashlib`, `base64`, `json`, `time`) with constant-time
comparison and 5-minute replay protection.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any, Dict, Mapping, Optional


class PealWebhookVerificationError(ValueError):
    """Raised when a Peal Standard Webhooks delivery fails verification."""


def _get_header(headers: Mapping[str, str], name: str) -> Optional[str]:
    target = name.lower()
    for key, value in headers.items():
        if key.lower() == target:
            return value
    return None


def verify_standard_webhook_signature(
    raw_body: str,
    headers: Mapping[str, str],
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

    if not webhook_id or not webhook_timestamp or not webhook_signature:
        raise PealWebhookVerificationError(
            "Missing Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)"
        )

    try:
        parsed_timestamp = int(webhook_timestamp)
    except ValueError as exc:
        raise PealWebhookVerificationError("Invalid webhook-timestamp header") from exc

    current_time = now_seconds if now_seconds is not None else int(time.time())
    if abs(current_time - parsed_timestamp) > tolerance_seconds:
        raise PealWebhookVerificationError(
            f"Webhook timestamp outside {tolerance_seconds}s tolerance window"
        )

    signed_content = f"{webhook_id}.{webhook_timestamp}.{raw_body}".encode("utf-8")
    digest = hmac.new(secret.encode("utf-8"), signed_content, hashlib.sha256).digest()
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
    headers: Mapping[str, str],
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

    if not isinstance(payload, dict) or not all(
        k in payload for k in ("event_id", "type", "timestamp", "data")
    ):
        raise PealWebhookVerificationError(
            "Webhook payload does not match Peal Standard Webhooks envelope"
        )

    return payload
