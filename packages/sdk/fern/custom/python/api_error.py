"""The error the API's refusals raise. Reads the API's explanation from the response."""

from typing import Any, Callable, Dict, Optional, Tuple, Type


def _fields(body: Any) -> Dict[str, Any]:
    if isinstance(body, dict):
        return body
    # Documented errors arrive as models, whose fields go by their API names here.
    fields = body.dict() if hasattr(body, "dict") else None
    return fields if isinstance(fields, dict) else {}


def _text(value: Any) -> Optional[str]:
    return value if isinstance(value, str) and value else None


def _restore(error_type: Type["ApiError"], state: Dict[str, Any]) -> "ApiError":
    error = error_type.__new__(error_type)
    error.__dict__.update(state)
    return error


class ApiError(Exception):
    headers: Optional[Dict[str, str]]
    status_code: Optional[int]
    body: Any
    message: Optional[str]
    """What went wrong, in a sentence, when the API says so."""
    code: Optional[str]
    """What went wrong, to use in your code. For example `NOT_FOUND` or `PostAlreadyExists`."""
    hint: Optional[str]
    """What to do about it, when the API says so."""
    retryable: bool
    """Whether the same request can work later."""

    def __init__(
        self,
        *,
        headers: Optional[Dict[str, str]] = None,
        status_code: Optional[int] = None,
        body: Any = None,
    ) -> None:
        super().__init__()
        self.headers = headers
        self.status_code = status_code
        self.body = body

        # The API describes an error in one of three ways, depending on the endpoint.
        fields = _fields(body)
        error = fields.get("error")
        retryable = None
        if isinstance(error, dict):
            self.message = _text(error.get("message"))
            self.code = _text(error.get("code"))
            self.hint = _text(error.get("hint"))
            retryable = error.get("retryable")
        else:
            self.message = _text(error) or _text(fields.get("reason"))
            self.code = _text(fields.get("code")) or _text(fields.get("_tag"))
            self.hint = None
        if not isinstance(retryable, bool):
            retryable = status_code is not None and (status_code in (408, 429) or status_code >= 500)
        self.retryable = retryable

    def __reduce__(self) -> Tuple[Callable[..., "ApiError"], Tuple[Any, ...]]:
        """Lets the error travel between processes. Each subclass has its own constructor."""
        return _restore, (type(self), self.__dict__)

    def __str__(self) -> str:
        if self.message is None:
            return f"status_code: {self.status_code}, body: {self.body}"
        source = ", ".join(str(part) for part in (self.code, self.status_code) if part is not None)
        return " ".join(part for part in (self.message, self.hint, f"({source})" if source else None) if part)
