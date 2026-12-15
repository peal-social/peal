"""Template copied into `peal-social/peal-python-sdk/src/peal_social/client.py`
and preserved via `.fernignore` across Fern SDK regenerations.
"""

from __future__ import annotations

import os
import typing

import httpx

from .base_client import AsyncBasePeal, BasePeal
from .environment import PealEnvironment
from .webhooks.client import (
    AsyncWebhooksClient as GeneratedAsyncWebhooksClient,
    WebhooksClient as GeneratedWebhooksClient,
)
from .webhooks_custom import (
    construct_standard_webhook_event,
    verify_standard_webhook_signature,
)


class PealWebhooksClient(GeneratedWebhooksClient):
    """Webhooks resource client with built-in Standard Webhooks verification."""

    def verify_signature(
        self,
        raw_body: str,
        headers: typing.Mapping[str, str],
        secret: str,
        *,
        tolerance_seconds: int = 300,
    ) -> bool:
        return verify_standard_webhook_signature(
            raw_body, headers, secret, tolerance_seconds=tolerance_seconds
        )

    def construct_event(
        self,
        raw_body: str,
        headers: typing.Mapping[str, str],
        secret: str,
        *,
        tolerance_seconds: int = 300,
    ) -> typing.Dict[str, typing.Any]:
        return construct_standard_webhook_event(
            raw_body, headers, secret, tolerance_seconds=tolerance_seconds
        )


class AsyncPealWebhooksClient(GeneratedAsyncWebhooksClient):
    """Async webhooks resource client with built-in Standard Webhooks verification."""

    def verify_signature(
        self,
        raw_body: str,
        headers: typing.Mapping[str, str],
        secret: str,
        *,
        tolerance_seconds: int = 300,
    ) -> bool:
        return verify_standard_webhook_signature(
            raw_body, headers, secret, tolerance_seconds=tolerance_seconds
        )

    def construct_event(
        self,
        raw_body: str,
        headers: typing.Mapping[str, str],
        secret: str,
        *,
        tolerance_seconds: int = 300,
    ) -> typing.Dict[str, typing.Any]:
        return construct_standard_webhook_event(
            raw_body, headers, secret, tolerance_seconds=tolerance_seconds
        )


class Peal(BasePeal):
    """Synchronous Peal SDK client with `PEAL_API_KEY` & `PEAL_BASE_URL` env fallbacks."""

    def __init__(
        self,
        *,
        base_url: typing.Optional[str] = None,
        environment: PealEnvironment = PealEnvironment.PRODUCTION,
        token: typing.Optional[str] = None,
        headers: typing.Optional[typing.Dict[str, str]] = None,
        timeout: typing.Optional[float] = 60.0,
        follow_redirects: typing.Optional[bool] = True,
        httpx_client: typing.Optional[httpx.Client] = None,
    ) -> None:
        resolved_base_url = base_url or os.getenv("PEAL_BASE_URL")
        resolved_token = token or os.getenv("PEAL_API_KEY")
        super().__init__(
            base_url=resolved_base_url,
            environment=environment,
            token=resolved_token,
            headers=headers,
            timeout=timeout,
            follow_redirects=follow_redirects,
            httpx_client=httpx_client,
        )
        self._custom_webhooks = PealWebhooksClient(client_wrapper=self._client_wrapper)

    @property
    def webhooks(self) -> PealWebhooksClient:
        return self._custom_webhooks


class AsyncPeal(AsyncBasePeal):
    """Asynchronous Peal SDK client with `PEAL_API_KEY` & `PEAL_BASE_URL` env fallbacks."""

    def __init__(
        self,
        *,
        base_url: typing.Optional[str] = None,
        environment: PealEnvironment = PealEnvironment.PRODUCTION,
        token: typing.Optional[str] = None,
        headers: typing.Optional[typing.Dict[str, str]] = None,
        timeout: typing.Optional[float] = 60.0,
        follow_redirects: typing.Optional[bool] = True,
        httpx_client: typing.Optional[httpx.AsyncClient] = None,
    ) -> None:
        resolved_base_url = base_url or os.getenv("PEAL_BASE_URL")
        resolved_token = token or os.getenv("PEAL_API_KEY")
        super().__init__(
            base_url=resolved_base_url,
            environment=environment,
            token=resolved_token,
            headers=headers,
            timeout=timeout,
            follow_redirects=follow_redirects,
            httpx_client=httpx_client,
        )
        self._custom_webhooks = AsyncPealWebhooksClient(
            client_wrapper=self._client_wrapper
        )

    @property
    def webhooks(self) -> AsyncPealWebhooksClient:
        return self._custom_webhooks
