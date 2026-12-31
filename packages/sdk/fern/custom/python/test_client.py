import asyncio
import base64
import hashlib
import hmac
import json
import time

import httpx
import pytest

from peal_social import AsyncPeal, Peal, PealEnvironment, PealWebhookVerificationError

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
