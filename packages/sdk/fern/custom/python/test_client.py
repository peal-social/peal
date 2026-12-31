import asyncio
import base64
import hashlib
import hmac
import json
import pickle
import time

import httpx
import pytest

from peal_social import ApiError, AsyncPeal, Peal, PealEnvironment, PealWebhookVerificationError

KEY = b"peal_sdk_test_secret"
SECRET = "whsec_" + base64.b64encode(KEY).decode()
BODY = json.dumps(
    {"data": {"postId": "post_1"}, "event_id": "evt_1", "timestamp": 1, "type": "post.published"}
)


def signed_headers(body):
    timestamp = str(int(time.time()))
    mac = hmac.new(KEY, f"evt_1.{timestamp}.{body}".encode(), hashlib.sha256).digest()
    return {
        "Webhook-Id": "evt_1",
        "Webhook-Signature": "v1," + base64.b64encode(mac).decode(),
        "Webhook-Timestamp": timestamp,
    }


@pytest.fixture(autouse=True)
def environment(monkeypatch):
    monkeypatch.setenv("PEAL_API_KEY", "peal_sk_env")
    monkeypatch.delenv("PEAL_BASE_URL", raising=False)


async def requested(client_type, **options):
    seen = []

    def respond(request):
        seen.append((str(request.url), request.headers.get("authorization")))
        return httpx.Response(200, json=None)

    transport = httpx.MockTransport(respond)
    if client_type is AsyncPeal:
        await AsyncPeal(httpx_client=httpx.AsyncClient(transport=transport), **options).posts.get("ws_northstar")
    else:
        Peal(httpx_client=httpx.Client(transport=transport), **options).posts.get("ws_northstar")
    return seen[0]


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_defaults_to_the_peal_api(client_type):
    url, auth = await requested(client_type)
    assert url == "https://api.peal.social/v1/WorkspacePosts/ws_northstar"
    assert auth == "Bearer peal_sk_env"


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_uses_peal_base_url_unless_the_caller_chooses_a_server(client_type, monkeypatch):
    monkeypatch.setenv("PEAL_BASE_URL", "https://peal.example.com")
    assert (await requested(client_type))[0].startswith("https://peal.example.com/v1/")
    assert (await requested(client_type, base_url="https://other.example.com"))[0].startswith(
        "https://other.example.com/v1/"
    )
    assert (await requested(client_type, environment=PealEnvironment.LOCAL))[0].startswith(
        "http://127.0.0.1:4000/v1/"
    )


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
def test_rejects_unusable_addresses(client_type):
    with pytest.raises(ValueError, match="must not be empty"):
        client_type(base_url=" ")
    with pytest.raises(ValueError, match="not both"):
        client_type(base_url="https://a.example.com", environment=PealEnvironment.LOCAL)


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
def test_checks_webhook_signatures(client_type):
    webhooks = client_type(token="test").webhooks
    headers = signed_headers(BODY)
    assert webhooks.construct_event(BODY, headers, SECRET)["type"] == "post.published"
    assert webhooks.verify_signature(BODY, headers, SECRET) is True
    with pytest.raises(PealWebhookVerificationError):
        webhooks.construct_event(BODY + " ", headers, SECRET)


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
def test_webhooks_keep_the_client_settings(client_type):
    client = client_type(token="test", base_url="https://peal.example.com")
    assert client.webhooks is client.webhooks
    assert client.webhooks._raw_client._client_wrapper is client._client_wrapper
    assert callable(client.webhooks.send_test)


async def test_async_requests_run_at_the_same_time():
    running = 0
    most = 0

    async def respond(request):
        nonlocal running, most
        running += 1
        most = max(most, running)
        await asyncio.sleep(0.05)
        running -= 1
        return httpx.Response(200, json=None)

    client = AsyncPeal(httpx_client=httpx.AsyncClient(transport=httpx.MockTransport(respond)))
    await asyncio.gather(*(client.posts.get("ws_northstar") for _ in range(100)))
    assert most == 100


def test_streams_yield_the_new_state():
    body = 'event: message\ndata: {"state": {"posts": {}}, "cursor": 1, "position": null}\n\n'
    response = httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})
    client = Peal(httpx_client=httpx.Client(transport=httpx.MockTransport(lambda _: response)))
    events = list(client.posts.watch("ws_northstar"))
    assert [event.state.posts for event in events] == [{}]


def test_dictionary_input_is_sent_in_the_api_format():
    sent = []

    def respond(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"commits": [], "reply": None, "stream": "s", "version": 1})

    client = Peal(httpx_client=httpx.Client(transport=httpx.MockTransport(respond)))
    client.posts.schedule(
        input={
            "workspace_id": "ws_northstar",
            "post_id": "post_1",
            "scheduled_at": "2027-01-12T09:00:00.000Z",
            "time_zone": "Europe/Paris",
        }
    )
    assert sent == [
        {
            "input": {
                "workspaceId": "ws_northstar",
                "postId": "post_1",
                "scheduledAt": "2027-01-12T09:00:00.000Z",
                "timeZone": "Europe/Paris",
            }
        }
    ]


STORAGE = "https://storage.example.com"
SINGLE = {"uploadUrl": f"{STORAGE}/one", "headers": {"content-type": "image/png"}}
IN_PARTS = {"partSizeBytes": 4, "parts": [{"partNumber": n, "uploadUrl": f"{STORAGE}/{n}"} for n in (1, 2, 3)]}
READY = {"mediaId": "med_1", "objectKey": "k", "publicUrl": "https://m.example.com/1", "status": "ready"}
COMPLETED = 'Media upload "med_1" cannot be completed from status "completed".'


@pytest.fixture
def upload(monkeypatch):
    """Upload with either client. Returns the outcome and every request, to the API and to storage.

    `storage` and `complete` list the statuses of those requests, in order. `0` drops the connection and `-1`
    is the caller cancelling. After the list, everything works.
    """

    async def no_wait(_):
        pass

    monkeypatch.setattr("time.sleep", lambda _: None)
    monkeypatch.setattr("asyncio.sleep", no_wait)

    async def run(client_type, ticket, *args, storage=(), complete=(), **kwargs):
        sent = []
        storage_statuses, complete_statuses = iter(storage), iter(complete)

        def respond(request):
            body = request.content.decode()
            sent.append((f"{request.method} {request.url.path}", body, request.headers.get("authorization")))
            if request.url.host == "storage.example.com":
                status = next(storage_statuses, 200)
                if status == 0:
                    raise httpx.ReadError("Connection reset")
                if status == -1:
                    raise asyncio.CancelledError
                return httpx.Response(status, headers={"etag": f"etag of {body}"})
            if request.url.path.endswith("/resign"):
                numbers = json.loads(body)["partNumbers"]
                parts = [{"partNumber": n, "uploadUrl": f"{STORAGE}/new-{n}"} for n in numbers]
                return httpx.Response(200, json={"data": {"parts": parts}})
            if request.url.path.endswith("/complete"):
                status = next(complete_statuses, 200)
                if status == 409:
                    error = {"code": "CONFLICT", "message": COMPLETED, "retryable": False}
                    return httpx.Response(409, json={"_tag": "ApiConflictError", "error": error})
                return httpx.Response(status, json={"data": READY})
            return httpx.Response(200, json={"data": {**READY, "expiresInSeconds": 900, **ticket}})

        # Storage gets its requests through the caller's own client too, with its proxy and certificates.
        # Its own headers stay out of it: a signed address must not get a second credential.
        options = {"transport": httpx.MockTransport(respond), "headers": {"Authorization": "Bearer proxy"}}
        try:
            if client_type is AsyncPeal:
                client = AsyncPeal(max_retries=1, httpx_client=httpx.AsyncClient(**options))
                outcome = await client.media.upload(*args, **kwargs)
            else:
                client = Peal(max_retries=1, httpx_client=httpx.Client(**options))
                outcome = client.media.upload(*args, **kwargs)
        except (Exception, asyncio.CancelledError) as error:
            outcome = error
        return outcome, sent

    return run


def puts(sent):
    return [call for call, _, _ in sent if call.startswith("PUT")]


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_sends_a_file_from_disk_without_the_api_key(client_type, upload, tmp_path):
    file = tmp_path / "launch.PNG"
    file.write_bytes(b"pixels")
    media, sent = await upload(client_type, SINGLE, file)
    assert media.media_id == "med_1"
    assert [call for call, _, _ in sent] == [
        "POST /v1/media/uploads",
        "PUT /one",
        "POST /v1/media/uploads/med_1/complete",
    ]
    assert json.loads(sent[0][1]) == {"byteSize": 6, "fileName": "launch.PNG", "mimeType": "image/png"}
    assert sent[1][1:] == ("pixels", None)


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_cuts_a_large_file_into_the_parts_it_is_asked_for(client_type, upload):
    _, sent = await upload(client_type, IN_PARTS, b"0123456789", file_name="reel.mp4")
    assert json.loads(sent[4][1]) == {
        "parts": [
            {"etag": "etag of 0123", "partNumber": 1},
            {"etag": "etag of 4567", "partNumber": 2},
            {"etag": "etag of 89", "partNumber": 3},
        ]
    }


async def test_upload_renews_the_address_of_a_part_that_expired(upload):
    _, sent = await upload(Peal, {**IN_PARTS, "expiresInSeconds": 30}, b"0123456789", file_name="reel.mp4")
    assert puts(sent) == ["PUT /new-1", "PUT /new-2", "PUT /new-3"]
    _, sent = await upload(Peal, IN_PARTS, b"0123456789", file_name="reel.mp4", storage=[200, 403])
    assert puts(sent) == ["PUT /1", "PUT /2", "PUT /new-2", "PUT /3"]


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_survives_lost_answers(client_type, upload):
    media, sent = await upload(
        client_type, SINGLE, b"pixels", file_name="a.png", storage=[0, 412], complete=[502, 409]
    )
    assert media.status == "ready"
    assert puts(sent) == ["PUT /one", "PUT /one"]
    assert "DELETE /v1/media/uploads/med_1" not in [call for call, _, _ in sent]


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_cleans_up_and_says_why_when_storage_refuses_the_file(client_type, upload):
    error, sent = await upload(client_type, SINGLE, b"pixels", file_name="a.png", storage=[400])
    assert isinstance(error, ApiError)
    assert (error.status_code, error.retryable) == (400, False)
    assert "Couldn't send 'a.png' to storage" in str(error)
    assert sent[-1][0] == "DELETE /v1/media/uploads/med_1"


async def test_upload_cleans_up_when_the_caller_cancels(upload):
    error, sent = await upload(AsyncPeal, SINGLE, b"pixels", file_name="a.png", storage=[-1])
    assert isinstance(error, asyncio.CancelledError)
    assert sent[-1][0] == "DELETE /v1/media/uploads/med_1"


async def test_upload_tries_the_last_step_once_when_the_caller_turns_retries_off(upload):
    error, sent = await upload(
        Peal, SINGLE, b"pixels", file_name="a.png", complete=[502], request_options={"max_retries": 0}
    )
    assert error.status_code == 502
    assert [call for call, _, _ in sent].count("POST /v1/media/uploads/med_1/complete") == 1


async def test_upload_refuses_an_empty_file_or_an_unknown_type_before_any_request(upload):
    for args, kwargs, reason in [((b"",), {"file_name": "a.png"}, "is empty"), ((b"1",), {}, "Pass a file_name")]:
        error, sent = await upload(Peal, SINGLE, *args, **kwargs)
        assert isinstance(error, ValueError) and reason in str(error)
        assert sent == []


def test_retries_repeat_their_idempotency_key():
    keys = []

    def respond(request):
        keys.append(request.headers.get("idempotency-key"))
        status = 503 if len(keys) == 1 else 200
        return httpx.Response(status, json={"data": {"id": "prof_1"}}, headers={"retry-after-ms": "1"})

    client = Peal(httpx_client=httpx.Client(transport=httpx.MockTransport(respond)))
    client.profiles.create(display_name="Northstar", external_id="customer_42")
    client.profiles.create(display_name="Northstar", external_id="customer_42", idempotency_key="mine")
    assert keys[0] and keys[1] == keys[0]
    assert keys[2] == "mine"


def fail_with(status, body):
    client = Peal(
        max_retries=0,
        httpx_client=httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(status, json=body))),
    )
    with pytest.raises(ApiError) as caught:
        client.profiles.get("prof_1")
    return caught.value


def test_errors_say_what_went_wrong_and_what_to_do():
    detail = {"code": "NOT_FOUND", "hint": "List them.", "message": "No such profile.", "retryable": False}
    error = fail_with(404, {"_tag": "ApiNotFoundError", "error": detail})
    assert str(error) == "No such profile. List them. (NOT_FOUND, 404)"
    assert (error.code, error.hint, error.retryable, error.status_code) == ("NOT_FOUND", "List them.", False, 404)
    # Worker processes send their errors back this way.
    copy = pickle.loads(pickle.dumps(error))
    assert (type(copy), str(copy)) == (type(error), str(error))


def test_errors_read_the_shapes_of_refused_actions_and_limits():
    refused = fail_with(422, {"_tag": "PostOptionNotSent", "option": "x.poll"})
    assert (refused.code, refused.retryable) == ("PostOptionNotSent", False)
    assert "x.poll" in str(refused)
    assert str(fail_with(403, {"_tag": "Forbidden", "reason": "Token lacks a scope."})) == (
        "Token lacks a scope. (Forbidden, 403)"
    )
    limited = fail_with(429, {"_tag": "TooMany", "code": "RATE_LIMITED", "error": "Too many requests."})
    assert str(limited) == "Too many requests. (RATE_LIMITED, 429)"
    assert limited.retryable is True


def test_lists_fetch_the_next_pages_by_themselves():
    cursors = []

    def respond(request):
        cursor = request.url.params.get("cursor")
        cursors.append(cursor)
        pages = {
            None: {"data": [{"id": "prof_1"}], "pagination": {"hasMore": True, "nextCursor": "next"}},
            "next": {"data": [{"id": "prof_2"}], "pagination": {"hasMore": False, "nextCursor": None}},
        }
        return httpx.Response(200, json=pages[cursor])

    client = Peal(httpx_client=httpx.Client(transport=httpx.MockTransport(respond)))
    assert [profile.id for profile in client.profiles.list(limit=1)] == ["prof_1", "prof_2"]
    assert cursors == [None, "next"]
