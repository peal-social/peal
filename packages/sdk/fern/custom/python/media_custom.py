"""`media.upload`, which sends a file in one call instead of three."""

from __future__ import annotations

import asyncio
import contextlib
import functools
import io
import os
import re
import time
from pathlib import Path
from typing import Any, BinaryIO, Callable, Dict, Generator, List, NamedTuple, Optional, Tuple, TypeVar, Union, cast

import httpx

from .core.api_error import ApiError
from .core.request_options import RequestOptions
from .media.client import AsyncMediaClient, MediaClient
from .media.requests.complete_media_upload_request_parts_item import CompleteMediaUploadRequestPartsItemParams
from .types.initiate_media_upload_response import InitiateMediaUploadResponse
from .types.media_type import MediaType
from .types.media_upload_status import MediaUploadStatus

__all__ = ["AsyncPealMediaClient", "PealMediaClient", "UploadSource"]

_Result = TypeVar("_Result")

UploadSource = Union[str, "os.PathLike[str]", bytes]
"""A path, or the bytes themselves."""

_MIME_TYPES: Dict[str, str] = {
    "gif": "image/gif",
    "jpeg": "image/jpeg",
    "jpg": "image/jpeg",
    "mov": "video/quicktime",
    "mp4": "video/mp4",
    "pdf": "application/pdf",
    "png": "image/png",
    "webp": "image/webp",
}

_STORAGE_TIMEOUT_SECONDS = 300
# Addresses are renewed a little before they stop working.
_RENEWAL_MARGIN_SECONDS = 60
# Longer than the server waits for storage, so that a slow answer still reaches us.
_COMPLETE_TIMEOUT_SECONDS = 150
# How often we look again while the server is still finishing an earlier attempt of ours.
_COMPLETING_CHECKS = 5

def _describe(file: UploadSource, file_name: Optional[str]) -> Tuple[str, MediaType]:
    name = file_name or ("" if isinstance(file, bytes) else Path(file).name)
    mime_type = _MIME_TYPES.get(Path(name).suffix[1:].lower())

    if mime_type is None:
        raise ValueError(f"Can't tell the type of {name!r}. Pass a file_name that ends in .{', .'.join(_MIME_TYPES)}")

    return name, cast(MediaType, mime_type)


def _open(file: UploadSource) -> BinaryIO:
    return io.BytesIO(file) if isinstance(file, bytes) else open(file, "rb")


def _read(source: BinaryIO, start: int, stop: int) -> bytes:
    source.seek(start)
    return source.read(stop - start)


class _Read(NamedTuple):
    start: int
    stop: int


class _Wait(NamedTuple):
    seconds: float


# A request to make: called with the media client and the `httpx` client. It returns an awaitable for async clients.
_Call = Callable[[Any, Any], Any]
_Steps = Generator[Union[_Read, _Wait, _Call], Any, _Result]


def _is_temporary(status_code: int) -> bool:
    return status_code in (408, 429) or status_code >= 500


def _send(
    name: str,
    url: str,
    headers: Dict[str, str],
    body: bytes,
    options: RequestOptions,
    renew: Optional[Callable[[], _Steps[str]]] = None,
) -> _Steps[httpx.Response]:
    timeout = options.get("timeout", options.get("timeout_in_seconds", _STORAGE_TIMEOUT_SECONDS))
    renewed = False
    attempt = 0

    while True:
        response: Optional[httpx.Response] = None
        try:
            # The address is signed, so this request must not carry the API key, or anything else the caller's client adds.
            request = httpx.Request(
                "PUT",
                url,
                content=body,
                headers=headers,
                extensions={"timeout": httpx.Timeout(timeout).as_dict()},
            )
            response = yield lambda _, http: http.send(request, auth=None)
        except httpx.TransportError:
            if attempt >= options["max_retries"]:
                raise

        if response is not None:
            # Storage never replaces a file. A 412 means that an earlier attempt had stored this one.
            if response.is_success or (response.status_code == 412 and renew is None):
                return response
            if response.status_code == 403 and renew is not None and not renewed:
                renewed = True
                url = yield from renew()
                continue
            if not _is_temporary(response.status_code) or attempt >= options["max_retries"]:
                error = ApiError(status_code=response.status_code, headers=dict(response.headers), body=response.text)
                error.message = f"Couldn't send {name!r} to storage"
                raise error

        yield _Wait(2**attempt)
        attempt += 1


def _finish(
    ticket: InitiateMediaUploadResponse,
    parts: List[CompleteMediaUploadRequestPartsItemParams],
    options: RequestOptions,
) -> _Steps[MediaUploadStatus]:
    """Repeat the last step until the file is ready, even when an answer gets lost on the way."""
    request: Dict[str, Any] = {"parts": parts} if parts else {}
    request["request_options"] = {"timeout": _COMPLETE_TIMEOUT_SECONDS, **options, "max_retries": 0}
    attempt = 0

    while True:
        try:
            completed = yield lambda media, _: media.complete_upload(ticket.media_id, **request)
            return cast(MediaUploadStatus, completed.data)
        except (ApiError, httpx.TransportError) as error:
            may_try_again = attempt < options["max_retries"]
            if isinstance(error, ApiError):
                found = re.search(r'status "(\w+)"', error.message or "") if error.status_code == 409 else None
                status = found.group(1) if found else None
                # Only this call knows the upload, so an earlier attempt of ours is what finished it.
                if status == "completed":
                    return MediaUploadStatus(
                        media_id=ticket.media_id,
                        object_key=ticket.object_key,
                        public_url=ticket.public_url,
                        status="ready",
                    )
                if status == "completing":
                    may_try_again = attempt < _COMPLETING_CHECKS
                elif not error.retryable:
                    may_try_again = False
            if not may_try_again:
                raise

        yield _Wait(2**attempt)
        attempt += 1


def _send_all(
    ticket: InitiateMediaUploadResponse, name: str, size: int, signed_at: float, options: RequestOptions
) -> _Steps[MediaUploadStatus]:
    if ticket.upload_url is not None:
        body = yield _Read(0, size)
        yield from _send(name, ticket.upload_url, ticket.headers or {}, body, options)
        return (yield from _finish(ticket, [], options))

    part_size = ticket.part_size_bytes or size
    parts: List[CompleteMediaUploadRequestPartsItemParams] = []

    for part in ticket.parts or []:
        number = part.part_number

        def renew(number: int = number) -> _Steps[str]:
            signed = yield lambda media, _: media.resign_upload_parts(
                ticket.media_id, part_numbers=[number], request_options=options
            )
            return cast(str, signed.data.parts[0].upload_url)

        expired = time.monotonic() - signed_at >= ticket.expires_in_seconds - _RENEWAL_MARGIN_SECONDS
        url = (yield from renew()) if expired else part.upload_url
        body = yield _Read((number - 1) * part_size, min(number * part_size, size))
        response = yield from _send(name, url, {}, body, options, renew)
        parts.append({"part_number": number, "etag": response.headers.get("etag", "")})

    return (yield from _finish(ticket, parts, options))


def _upload(
    name: str, mime_type: MediaType, size: int, options: RequestOptions
) -> _Steps[MediaUploadStatus]:
    """The whole upload, one step at a time. Both clients carry out the steps, each in its own way."""
    signed_at = time.monotonic()
    started = yield lambda media, _: media.initiate_upload(
        byte_size=size, file_name=name, mime_type=mime_type, request_options=options
    )
    ticket = cast(InitiateMediaUploadResponse, started.data)

    try:
        return (yield from _send_all(ticket, name, size, signed_at, options))
    except GeneratorExit:
        raise
    except BaseException:
        # Also when the caller cancels or presses Ctrl+C. Lets Peal delete what was sent. The server refuses this for a file that is ready.
        with contextlib.suppress(ApiError, httpx.HTTPError):
            yield lambda media, _: media.abort_upload(
                ticket.media_id, request_options={"max_retries": 0, "timeout": 10}
            )
        raise


def _measure(source: BinaryIO, name: str) -> int:
    size = source.seek(0, os.SEEK_END)
    if size == 0:
        raise ValueError(f"{name!r} is empty")
    return size


class PealMediaClient(MediaClient):
    """The media endpoints, plus `upload`, which sends a file in one call."""

    def upload(
        self,
        file: UploadSource,
        *,
        file_name: Optional[str] = None,
        request_options: Optional[RequestOptions] = None,
    ) -> MediaUploadStatus:
        """
        Uploads a file and returns it ready to use. Put its `media_id` in a post's `media_ids`.

        Parameters
        ----------
        file : UploadSource
            A path, or the bytes themselves.

        file_name : typing.Optional[str]
            The file's name, with its extension. Needed for bytes.

        request_options : typing.Optional[RequestOptions]
            Applied to each request of the upload.

        Examples
        --------
        from peal_social import Peal

        client = Peal()
        media = client.media.upload("launch.png")
        """
        name, mime_type = _describe(file, file_name)
        wrapper = self._raw_client._client_wrapper
        http = wrapper.httpx_client.httpx_client
        options: RequestOptions = {"max_retries": wrapper.get_max_retries()}
        options.update(request_options or {})

        with _open(file) as source:
            steps = _upload(name, mime_type, _measure(source, name), options)
            resume: Callable[[], Any] = lambda: next(steps)
            while True:
                try:
                    step = resume()
                except StopIteration as done:
                    return cast(MediaUploadStatus, done.value)
                result: Any = None
                try:
                    if isinstance(step, _Read):
                        result = _read(source, step.start, step.stop)
                    elif isinstance(step, _Wait):
                        time.sleep(step.seconds)
                    else:
                        result = step(self, http)
                    resume = functools.partial(steps.send, result)
                except BaseException as error:
                    resume = functools.partial(steps.throw, error)


class AsyncPealMediaClient(AsyncMediaClient):
    """The media endpoints, plus `upload`, which sends a file in one call."""

    async def upload(
        self,
        file: UploadSource,
        *,
        file_name: Optional[str] = None,
        request_options: Optional[RequestOptions] = None,
    ) -> MediaUploadStatus:
        """
        Uploads a file and returns it ready to use. Put its `media_id` in a post's `media_ids`.

        Parameters
        ----------
        file : UploadSource
            A path, or the bytes themselves.

        file_name : typing.Optional[str]
            The file's name, with its extension. Needed for bytes.

        request_options : typing.Optional[RequestOptions]
            Applied to each request of the upload.

        Examples
        --------
        from peal_social import AsyncPeal

        client = AsyncPeal()
        media = await client.media.upload("launch.png")
        """
        name, mime_type = _describe(file, file_name)
        wrapper = self._raw_client._client_wrapper
        http = wrapper.httpx_client.httpx_client
        options: RequestOptions = {"max_retries": wrapper.get_max_retries()}
        options.update(request_options or {})

        with await asyncio.to_thread(_open, file) as source:
            steps = _upload(name, mime_type, _measure(source, name), options)
            resume: Callable[[], Any] = lambda: next(steps)
            while True:
                try:
                    step = resume()
                except StopIteration as done:
                    return cast(MediaUploadStatus, done.value)
                result: Any = None
                try:
                    if isinstance(step, _Read):
                        result = await asyncio.to_thread(_read, source, step.start, step.stop)
                    elif isinstance(step, _Wait):
                        await asyncio.sleep(step.seconds)
                    else:
                        result = await step(self, http)
                    resume = functools.partial(steps.send, result)
                except BaseException as error:
                    resume = functools.partial(steps.throw, error)
