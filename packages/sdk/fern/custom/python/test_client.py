import asyncio
import base64
import hashlib
import hmac
import json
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


SINGLE = {"uploadUrl": "https://storage.example.com/one", "headers": {"content-type": "image/png"}}


@pytest.fixture
def upload(monkeypatch):
    """Upload with either client. Returns the result and every request, to the API and to storage."""

    async def run(client_type, ticket, storage, *args, **kwargs):
        sent = []
        statuses = iter(storage)

        def respond(request):
            body = request.content.decode()
            sent.append((f"{request.method} {request.url.path}", body, request.headers.get("authorization")))
            if request.url.host == "storage.example.com":
                return httpx.Response(next(statuses), headers={"etag": f"etag of {body}"})
            data = {"mediaId": "med_1", "objectKey": "k", "publicUrl": "https://m.example.com/1", "status": "ready"}
            return httpx.Response(200, json={"data": data if request.url.path.endswith("/complete") else {**data, **ticket}})

        transport = httpx.MockTransport(respond)
        sync_client, async_client = httpx.Client, httpx.AsyncClient
        monkeypatch.setattr("peal_social.media_custom.httpx.Client", lambda **_: sync_client(transport=transport))
        monkeypatch.setattr("peal_social.media_custom.httpx.AsyncClient", lambda **_: async_client(transport=transport))
        monkeypatch.setattr("time.sleep", lambda _: None)
        if client_type is AsyncPeal:
            result = await AsyncPeal(httpx_client=async_client(transport=transport)).media.upload(*args, **kwargs)
        else:
            result = Peal(httpx_client=sync_client(transport=transport)).media.upload(*args, **kwargs)
        return result, sent

    return run


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_sends_a_file_from_disk_without_the_api_key(client_type, upload, tmp_path):
    file = tmp_path / "launch.PNG"
    file.write_bytes(b"pixels")
    media, sent = await upload(client_type, SINGLE, [200], file)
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
    parts = [{"partNumber": n, "uploadUrl": f"https://storage.example.com/{n}"} for n in (1, 2, 3)]
    ticket = {"partSizeBytes": 4, "parts": parts}
    _, sent = await upload(client_type, ticket, [200] * 3, b"0123456789", file_name="reel.mp4")
    assert json.loads(sent[4][1]) == {
        "parts": [
            {"etag": "etag of 0123", "partNumber": 1},
            {"etag": "etag of 4567", "partNumber": 2},
            {"etag": "etag of 89", "partNumber": 3},
        ]
    }


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_finishes_when_a_retry_finds_the_file_already_stored(client_type, upload):
    media, sent = await upload(client_type, SINGLE, [503, 412], b"pixels", file_name="a.png")
    assert media.status == "ready"
    assert len(sent) == 4


@pytest.mark.parametrize("client_type", [Peal, AsyncPeal])
async def test_upload_stops_when_storage_refuses_or_the_type_is_unknown(client_type, upload):
    with pytest.raises(RuntimeError, match="status 412"):
        await upload(client_type, SINGLE, [412], b"pixels", file_name="a.png")
    with pytest.raises(ValueError, match="Pass a file_name"):
        await upload(client_type, SINGLE, [], b"pixels")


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
