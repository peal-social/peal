"""`media.upload`, which sends a file in one call instead of three."""

from __future__ import annotations

import asyncio
import io
import os
import time
from pathlib import Path
from typing import BinaryIO, Dict, Iterator, List, Optional, Tuple, Union, cast

import httpx

from .media.client import AsyncMediaClient, MediaClient
from .media.requests.complete_media_upload_request_parts_item import CompleteMediaUploadRequestPartsItemParams
from .types.initiate_media_upload_response import InitiateMediaUploadResponse
from .types.media_type import MediaType
from .types.media_upload_status import MediaUploadStatus

__all__ = ["AsyncPealMediaClient", "PealMediaClient", "UploadSource"]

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

_ATTEMPTS = 3
_TIMEOUT_SECONDS = 300
# One address, its headers, and where its bytes start and stop in the file. The number is `None` for a file sent whole.
_Request = Tuple[Optional[int], str, Dict[str, str], int, int]


def _describe(file: UploadSource, file_name: Optional[str]) -> Tuple[str, MediaType]:
    name = file_name or ("" if isinstance(file, bytes) else Path(file).name)
    mime_type = _MIME_TYPES.get(Path(name).suffix[1:].lower())

    if mime_type is None:
        raise ValueError(f"Can't tell the type of {name!r}. Pass a file_name that ends in .{', .'.join(_MIME_TYPES)}")

    return name, cast(MediaType, mime_type)


def _open(file: UploadSource) -> BinaryIO:
    return io.BytesIO(file) if isinstance(file, bytes) else open(file, "rb")


def _size(source: BinaryIO) -> int:
    return source.seek(0, os.SEEK_END)


def _read(source: BinaryIO, start: int, stop: int) -> bytes:
    source.seek(start)
    return source.read(stop - start)


def _requests(ticket: InitiateMediaUploadResponse, size: int) -> Iterator[_Request]:
    if ticket.upload_url is not None:
        yield None, ticket.upload_url, ticket.headers or {}, 0, size
        return

    part_size = ticket.part_size_bytes or size
    for part in ticket.parts or []:
        start = (part.part_number - 1) * part_size
        yield part.part_number, part.upload_url, {}, start, min(start + part_size, size)


def _should_retry(response: httpx.Response, attempt: int) -> bool:
    return attempt < _ATTEMPTS and (response.status_code in (408, 429) or response.status_code >= 500)


def _check(response: httpx.Response, name: str, attempt: int) -> None:
    # Storage keeps the first copy. A 412 on a retry means an earlier attempt had stored the file.
    if not response.is_success and not (response.status_code == 412 and attempt > 1):
        raise RuntimeError(f"Couldn't upload {name!r}: storage answered with status {response.status_code}")


def _add_part(
    parts: List[CompleteMediaUploadRequestPartsItemParams], number: Optional[int], response: httpx.Response
) -> None:
    if number is not None:
        parts.append({"part_number": number, "etag": response.headers.get("etag", "")})


class PealMediaClient(MediaClient):
    """The media endpoints, plus `upload`, which sends a file in one call."""

    def upload(self, file: UploadSource, *, file_name: Optional[str] = None) -> MediaUploadStatus:
        """
        Uploads a file and returns it ready to use. Put its `media_id` in a post's `media_ids`.

        Parameters
        ----------
        file : UploadSource
            A path, or the bytes themselves.

        file_name : typing.Optional[str]
            The file's name, with its extension. Needed for bytes.

        Examples
        --------
        from peal_social import Peal

        client = Peal()
        media = client.media.upload("launch.png")
        """
        name, mime_type = _describe(file, file_name)
        parts: List[CompleteMediaUploadRequestPartsItemParams] = []

        with _open(file) as source:
            size = _size(source)
            ticket = self.initiate_upload(byte_size=size, file_name=name, mime_type=mime_type).data

            # The addresses are signed, so these requests must not carry the API key.
            with httpx.Client(timeout=_TIMEOUT_SECONDS) as http:
                for number, url, headers, start, stop in _requests(ticket, size):
                    body = _read(source, start, stop)
                    attempt = 1
                    response = http.put(url, content=body, headers=headers)
                    while _should_retry(response, attempt):
                        time.sleep(2 ** (attempt - 1))
                        attempt += 1
                        response = http.put(url, content=body, headers=headers)
                    _check(response, name, attempt)
                    _add_part(parts, number, response)

        if parts:
            return self.complete_upload(ticket.media_id, parts=parts).data
        return self.complete_upload(ticket.media_id).data


class AsyncPealMediaClient(AsyncMediaClient):
    """The media endpoints, plus `upload`, which sends a file in one call."""

    async def upload(self, file: UploadSource, *, file_name: Optional[str] = None) -> MediaUploadStatus:
        """
        Uploads a file and returns it ready to use. Put its `media_id` in a post's `media_ids`.

        Parameters
        ----------
        file : UploadSource
            A path, or the bytes themselves.

        file_name : typing.Optional[str]
            The file's name, with its extension. Needed for bytes.

        Examples
        --------
        from peal_social import AsyncPeal

        client = AsyncPeal()
        media = await client.media.upload("launch.png")
        """
        name, mime_type = _describe(file, file_name)
        parts: List[CompleteMediaUploadRequestPartsItemParams] = []

        with await asyncio.to_thread(_open, file) as source:
            size = _size(source)
            ticket = (await self.initiate_upload(byte_size=size, file_name=name, mime_type=mime_type)).data

            # The addresses are signed, so these requests must not carry the API key.
            async with httpx.AsyncClient(timeout=_TIMEOUT_SECONDS) as http:
                for number, url, headers, start, stop in _requests(ticket, size):
                    body = await asyncio.to_thread(_read, source, start, stop)
                    attempt = 1
                    response = await http.put(url, content=body, headers=headers)
                    while _should_retry(response, attempt):
                        await asyncio.sleep(2 ** (attempt - 1))
                        attempt += 1
                        response = await http.put(url, content=body, headers=headers)
                    _check(response, name, attempt)
                    _add_part(parts, number, response)

        if parts:
            return (await self.complete_upload(ticket.media_id, parts=parts)).data
        return (await self.complete_upload(ticket.media_id)).data
