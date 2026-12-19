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


def _resolve_client_kwargs(
    *,
    base_url: typing.Optional[str],
    environment: typing.Optional[PealEnvironment],
    token: typing.Optional[str],
    posthog_session_id: typing.Optional[str],
    headers: typing.Optional[typing.Dict[str, str]],
    timeout: typing.Optional[float],
    follow_redirects: typing.Optional[bool],
    extra_kwargs: typing.Dict[str, typing.Any],
) -> typing.Dict[str, typing.Any]:
    if base_url is not None and not base_url.strip():
        raise ValueError("base_url must not be empty")

    if base_url is not None and environment is not None:
        raise ValueError("Cannot specify both base_url and environment")

    env_base_url = (os.getenv("PEAL_BASE_URL") or "").strip() or None
    env_token = (os.getenv("PEAL_API_KEY") or "").strip() or None

    normalized_base_url = base_url.strip() if base_url is not None else None
    resolved_base_url = (
        normalized_base_url
        if normalized_base_url is not None
        else (env_base_url if environment is None else None)
    )
    normalized_token = token.strip() if isinstance(token, str) else token
    resolved_token = normalized_token if normalized_token else env_token

    init_kwargs: typing.Dict[str, typing.Any] = {**extra_kwargs}

    if resolved_token is not None:
        init_kwargs["token"] = resolved_token
    if headers is not None:
        init_kwargs["headers"] = headers
    if timeout is not None:
        init_kwargs["timeout"] = timeout
    if follow_redirects is not None:
        init_kwargs["follow_redirects"] = follow_redirects

    if resolved_base_url is not None:
        init_kwargs["base_url"] = resolved_base_url
    else:
        init_kwargs["environment"] = environment if environment is not None else PealEnvironment.PRODUCTION

    if posthog_session_id is not None:
        init_kwargs["posthog_session_id"] = posthog_session_id

    return init_kwargs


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
        environment: typing.Optional[PealEnvironment] = None,
        token: typing.Optional[str] = None,
        posthog_session_id: typing.Optional[str] = None,
        headers: typing.Optional[typing.Dict[str, str]] = None,
        timeout: typing.Optional[float] = None,
        follow_redirects: typing.Optional[bool] = None,
        httpx_client: typing.Optional[httpx.Client] = None,
        **kwargs: typing.Any,
    ) -> None:
        init_kwargs = _resolve_client_kwargs(
            base_url=base_url,
            environment=environment,
            token=token,
            posthog_session_id=posthog_session_id,
            headers=headers,
            timeout=timeout,
            follow_redirects=follow_redirects,
            extra_kwargs=kwargs,
        )
        super().__init__(
            httpx_client=httpx_client,
            **init_kwargs,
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
        environment: typing.Optional[PealEnvironment] = None,
        token: typing.Optional[str] = None,
        posthog_session_id: typing.Optional[str] = None,
        headers: typing.Optional[typing.Dict[str, str]] = None,
        timeout: typing.Optional[float] = None,
        follow_redirects: typing.Optional[bool] = None,
        httpx_client: typing.Optional[httpx.AsyncClient] = None,
        **kwargs: typing.Any,
    ) -> None:
        init_kwargs = _resolve_client_kwargs(
            base_url=base_url,
            environment=environment,
            token=token,
            posthog_session_id=posthog_session_id,
            headers=headers,
            timeout=timeout,
            follow_redirects=follow_redirects,
            extra_kwargs=kwargs,
        )
        super().__init__(
            httpx_client=httpx_client,
            **init_kwargs,
        )
        self._custom_webhooks = AsyncPealWebhooksClient(
            client_wrapper=self._client_wrapper
        )

    @property
    def webhooks(self) -> AsyncPealWebhooksClient:
        return self._custom_webhooks
