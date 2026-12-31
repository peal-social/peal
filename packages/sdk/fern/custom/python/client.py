"""The public `Peal` and `AsyncPeal` clients.

They extend the clients in `base_client.py`, which Fern generates, with the `PEAL_BASE_URL` environment variable,
`media.upload` and webhook signature checks. Everything else comes from the generated code.
"""

from __future__ import annotations

import functools
import os
from typing import TYPE_CHECKING, Any, Dict, Optional

from .base_client import AsyncBasePeal, BasePeal
from .media_custom import AsyncPealMediaClient, PealMediaClient
from .webhooks.client import AsyncWebhooksClient, WebhooksClient
from .webhooks_custom import (
    PealWebhookVerificationError,
    WebhookHeaders,
    construct_standard_webhook_event,
    verify_standard_webhook_signature,
)

__all__ = [
    "AsyncPeal",
    "AsyncPealMediaClient",
    "AsyncPealWebhooksClient",
    "Peal",
    "PealMediaClient",
    "PealWebhookVerificationError",
    "PealWebhooksClient",
]


def _with_env_base_url(options: Dict[str, Any]) -> Dict[str, Any]:
    base_url = options.get("base_url")
    environment = options.get("environment")

    if base_url is not None and environment is not None:
        raise ValueError("Pass either base_url or environment, not both")

    if isinstance(base_url, str) and not base_url.strip():
        raise ValueError("base_url must not be empty")

    if base_url is None and environment is None:
        env_base_url = os.environ.get("PEAL_BASE_URL", "").strip()
        if env_base_url:
            return {**options, "base_url": env_base_url}

    return options


class _WebhookSignatures:
    def verify_signature(
        self,
        raw_body: str,
        headers: WebhookHeaders,
        secret: str,
        *,
        tolerance_seconds: int = 300,
    ) -> bool:
        """Return whether the signature is valid. Raise if a header is missing or too old."""
        return verify_standard_webhook_signature(
            raw_body, headers, secret, tolerance_seconds=tolerance_seconds
        )

    def construct_event(
        self,
        raw_body: str,
        headers: WebhookHeaders,
        secret: str,
        *,
        tolerance_seconds: int = 300,
    ) -> Dict[str, Any]:
        """Check the signature and return the event.

        Raises `PealWebhookVerificationError` when the request is not from Peal or is too old.
        """
        return construct_standard_webhook_event(
            raw_body, headers, secret, tolerance_seconds=tolerance_seconds
        )


class PealWebhooksClient(_WebhookSignatures, WebhooksClient):
    """Webhook endpoints, plus signature checks for the requests Peal sends you."""


class AsyncPealWebhooksClient(_WebhookSignatures, AsyncWebhooksClient):
    """Webhook endpoints, plus signature checks. The signature checks are not awaited."""


class Peal(BasePeal):
    """The Peal API client. Reads `PEAL_API_KEY` and `PEAL_BASE_URL` from the environment."""

    _peal_media: Optional[PealMediaClient] = None
    _peal_webhooks: Optional[PealWebhooksClient] = None

    # Type checkers read the generated signature, so new options need no change here.
    if not TYPE_CHECKING:

        @functools.wraps(BasePeal.__init__)
        def __init__(self, **options):
            super().__init__(**_with_env_base_url(options))

    @property
    def media(self) -> PealMediaClient:
        if self._peal_media is None:
            self._peal_media = PealMediaClient(client_wrapper=self._client_wrapper)
        return self._peal_media

    @property
    def webhooks(self) -> PealWebhooksClient:
        if self._peal_webhooks is None:
            self._peal_webhooks = PealWebhooksClient(client_wrapper=self._client_wrapper)
        return self._peal_webhooks


class AsyncPeal(AsyncBasePeal):
    """The async Peal API client. Reads the same environment variables as `Peal`."""

    _peal_media: Optional[AsyncPealMediaClient] = None
    _peal_webhooks: Optional[AsyncPealWebhooksClient] = None

    if not TYPE_CHECKING:

        @functools.wraps(AsyncBasePeal.__init__)
        def __init__(self, **options):
            super().__init__(**_with_env_base_url(options))

    @property
    def media(self) -> AsyncPealMediaClient:
        if self._peal_media is None:
            self._peal_media = AsyncPealMediaClient(client_wrapper=self._client_wrapper)
        return self._peal_media

    @property
    def webhooks(self) -> AsyncPealWebhooksClient:
        if self._peal_webhooks is None:
            self._peal_webhooks = AsyncPealWebhooksClient(client_wrapper=self._client_wrapper)
        return self._peal_webhooks
