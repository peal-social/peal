<p align="center">
  <a href="https://peal.social"><img src="https://raw.githubusercontent.com/peal-social/peal/main/.github/logo/peal-mark.svg" alt="Peal" width="64" height="64" /></a>
</p>

<h1 align="center">Peal Python SDK</h1>

<p align="center">
  Schedule social media posts and manage Meta and Google Ads from Python with the <a href="https://peal.social">Peal</a> API.
</p>

<p align="center">
  <a href="https://pypi.org/project/peal-social/"><img src="https://img.shields.io/pypi/v/peal-social" alt="PyPI version" /></a>
  <a href="https://pypi.org/project/peal-social/"><img src="https://img.shields.io/pypi/pyversions/peal-social" alt="Python versions" /></a>
  <a href="https://github.com/peal-social/peal-python-sdk/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal-python-sdk/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="https://github.com/peal-social/peal-python-sdk/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license" /></a>
</p>

<p align="center">
  <a href="https://peal.social/docs/developers/python/">Docs</a> ·
  <a href="https://peal.social/docs/api-reference/">API reference</a> ·
  <a href="https://github.com/peal-social/peal-python-sdk/blob/main/reference.md">All methods</a> ·
  <a href="https://discord.gg/VBZ5pPT9ss">Discord</a>
</p>

Peal is the modern marketing infrastructure for teams and agents. With this SDK you can:

- publish to LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky from one post
- upload images, videos, and PDFs
- read post, account, and ad results
- propose changes to Meta Ads and Google Ads for an owner to approve
- receive signed webhooks when a post is published or fails

It has a sync and an async client, and everything is typed.

## Install

```sh
pip install peal-social
```

You need Python 3.10 or later. The versions on PyPI are pre-releases, and this command installs the newest one.

## Make your first call

A workspace owner creates the API key in Peal, under **Settings > API Keys**. For the examples below, give it the `workspace:read`, `workspace:write`, and `workspace:publish` scopes. Then set it as an environment variable:

```sh
export PEAL_API_KEY="peal_sk_..."
```

This prints your workspace ID and its connected accounts:

```python
from peal_social import Peal

client = Peal()  # reads PEAL_API_KEY

usage = client.billing.get_usage().data
view = client.connections.get(usage.workspace_id)

print(usage.workspace_id)

if view:
    for account_id, account in view.connections.items():
        print(account_id, account.platform, account.handle)
```

If no account is listed, [connect one](https://peal.social/docs/guides/connect-accounts/) in Peal first.

You can also pass the key yourself, with `Peal(token=...)`.

## Create and schedule a post

Use the workspace ID and account ID from the first call. This creates a draft, then schedules it for tomorrow:

```python
from datetime import datetime, timedelta, timezone

from peal_social import Peal

client = Peal()
workspace_id = "ws_northstar"
post_id = "post_winter_blend"

client.posts.create(
    input={
        "workspace_id": workspace_id,
        "post_id": post_id,
        "idempotency_key": post_id,
        "title": "Winter blend",
        "parts": [{"text": "Our winter blend is back.", "media_ids": []}],
        "targets": [
            {
                "target_id": "tgt_linkedin",
                "platform": "linkedin",
                "social_account_id": "conn_li_northstar",
            }
        ],
    }
)

tomorrow = datetime.now(timezone.utc) + timedelta(days=1)

client.posts.schedule(
    input={
        "workspace_id": workspace_id,
        "post_id": post_id,
        "scheduled_at": tomorrow.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "time_zone": "Europe/Paris",
    }
)
```

Names use `snake_case`, including the keys inside dictionaries.

You choose the post's ID. If you create a second post with the same ID, Peal refuses it with `PostAlreadyExists`. `scheduled_at` is in UTC, and `time_zone` records the timezone you planned the post in.

`posts.create` saves the draft without checking it against each network's rules. Run `posts.validate` before you schedule:

```python
check = client.posts.validate(
    parts=[{"text": "Our winter blend is back."}],
    targets=[{"target_id": "tgt_linkedin", "platform": "linkedin"}],
).data

for issue in check.issues:
    print(issue.platform, issue.code, issue.message)
```

[Publish posts](https://peal.social/docs/developers/publish-posts/) covers threads, different text per network, and first comments.

## Read your own writes

A write returns before every list has caught up. Pass the `stream` and `version` from its receipt to a read, and Peal waits until the result includes that write. This cancels the post you scheduled, then reads its status:

```python
receipt = client.posts.cancel(
    input={"workspace_id": workspace_id, "post_id": "post_winter_blend"}
)

view = client.posts.get(
    workspace_id,
    stream=receipt.stream,
    version=receipt.version,
)

if view:
    print(view.posts["post_winter_blend"].status)
```

## Upload media

Ask for an upload address, send the file to it, then finish the upload:

```python
from pathlib import Path

import httpx

file = Path("winter.jpg").read_bytes()

upload = client.media.initiate_upload(
    file_name="winter.jpg",
    mime_type="image/jpeg",
    byte_size=len(file),
).data

if upload.upload_url is None:
    raise RuntimeError("This file has to be sent in parts")

httpx.put(
    upload.upload_url,
    content=file,
    headers=upload.headers,
    timeout=60,
).raise_for_status()

client.media.complete_upload(upload.media_id)
```

Then put `upload.media_id` in a post's `media_ids`. Files over 90 MB are [sent in parts](https://peal.social/docs/developers/upload-media/#upload-a-large-file).

If the file already has a public HTTPS address, Peal can fetch it:

```python
media = client.media.from_url(
    file_name="winter.jpg",
    source_url="https://cdn.example.com/winter.jpg",
).data

print(media.media_id)
```

## Verify webhooks

A workspace owner adds the endpoint in **Settings > Webhooks** and copies its signing secret. `construct_event` checks that a request came from Peal and returns the event as a dictionary. Give it the raw body, before any JSON parsing. With Flask:

```python
import os

from flask import Flask, request
from peal_social import Peal, PealWebhookVerificationError

app = Flask(__name__)
client = Peal()


@app.post("/webhooks/peal")
def peal_webhook() -> tuple[str, int]:
    try:
        event = client.webhooks.construct_event(
            request.get_data(as_text=True),
            request.headers,
            os.environ["PEAL_WEBHOOK_SECRET"],
        )
    except PealWebhookVerificationError:
        return "", 400

    if event["type"] == "post.failed":
        print("Failed post:", event["data"].get("postId"))

    return "", 204
```

It raises `PealWebhookVerificationError` when the signature is wrong or the request is more than five minutes old. The keys inside `data` stay in `camelCase`, as Peal sends them. The same event can arrive more than once, so skip a `webhook-id` header you've already handled. [All events](https://peal.social/docs/developers/webhooks/)

## Handle errors

A `4xx` or `5xx` response raises an `ApiError`. Common statuses have their own class, such as `ForbiddenError`, which extends `ApiError`, so check for it first. When Peal can't be reached or takes too long, you get the error from [httpx](https://www.python-httpx.org), which the SDK uses to send requests:

```python
import httpx

from peal_social import ForbiddenError
from peal_social.core.api_error import ApiError

try:
    client.posts.get(workspace_id)
except ForbiddenError as error:
    print("The key isn't allowed to do this", error.body)
except ApiError as error:
    print(error.status_code, error.body)
except httpx.TransportError as error:
    print("No answer from Peal", error)
```

`error.body` names the problem. [What each error means](https://peal.social/docs/developers/errors/)

## Retries and timeouts

When Peal is busy, has a temporary problem, or can't be reached (`408`, `409`, `429`, `5xx`, or a failed connection), the SDK tries again up to twice, and waits as long as Peal asks. Timeouts and dropped connections are yours to retry.

A request times out after 60 seconds. You can change both settings for the whole client, or for one call:

```python
patient = Peal(max_retries=4, timeout=120)

patient.posts.get(
    workspace_id,
    request_options={"max_retries": 0, "timeout": 10},
)
```

When you send a write again, give it a `command_id`. Peal applies the same `command_id` with the same input once:

```python
scheduled_at = tomorrow.strftime("%Y-%m-%dT%H:%M:%SZ")  # keep this value when you retry

client.posts.schedule(
    command_id="schedule_winter_blend_1",
    input={
        "workspace_id": workspace_id,
        "post_id": "post_winter_blend",
        "scheduled_at": scheduled_at,
        "time_zone": "Europe/Paris",
    },
)
```

A few methods, such as `media.from_url`, take an `Idempotency-Key` header instead. [More about safe retries](https://peal.social/docs/developers/requests-and-retries/#retry-without-doing-it-twice)

## Page through a list

Lists such as `profiles.list` return one page at a time:

```python
cursor = None

while True:
    page = client.profiles.list(cursor=cursor, limit=100)

    for profile in page.data:
        print(profile.id, profile.display_name)

    cursor = page.pagination.next_cursor
    if cursor is None:
        break
```

Views such as `posts.get` and `connections.get` return everything in one response.

## Stream changes

`posts.watch`, `connections.watch`, and `ads.watch` send the full state now and each time it changes:

```python
for event in client.posts.watch(workspace_id):
    post = event.state.posts.get("post_winter_blend") if event.state else None

    if post and post.status == "published":
        print("It's live")
        break
```

The SDK doesn't reconnect when the connection drops, so open a new stream. For a background job, [webhooks](https://peal.social/docs/developers/webhooks/) are simpler.

## Use it with asyncio

`AsyncPeal` has the same methods as `Peal`. Await each call:

```python
import asyncio

from peal_social import AsyncPeal


async def main() -> None:
    client = AsyncPeal()

    posts, connections = await asyncio.gather(
        client.posts.get("ws_northstar"),
        client.connections.get("ws_northstar"),
    )
    print(len(posts.posts) if posts else 0)
    print(len(connections.connections) if connections else 0)


asyncio.run(main())
```

Read streams with `async for`. The webhook checks, such as `construct_event`, don't need `await`.

## Read the raw response

```python
response = client.posts.with_raw_response.get(workspace_id)

print(response.status_code, response.headers["content-type"])
print(response.data)
```

## Use a self-hosted server

Set `PEAL_BASE_URL`, or pass the address of [your server](https://peal.social/docs/self-hosting/):

```python
self_hosted = Peal(base_url="https://peal.example.com")
```

## What needs a person

Some decisions stay with people, so these calls return a `403` when you use an API key:

- approving, rejecting, or rolling back an ad change
- approving a post
- scheduling a YouTube post, or a TikTok post that isn't sent as a draft, before someone approves it
- inviting members, creating API keys, adding webhooks, and changing billing

From your code, you can propose an ad change with `ads.propose_change` or send a post for approval with `posts.submit_for_review`. Someone then decides in Peal. [See the full list](https://peal.social/docs/agents/permissions/#what-always-needs-a-person)

## Get help

- Ask in [Discussions](https://github.com/peal-social/peal/discussions) or on [Discord](https://discord.gg/VBZ5pPT9ss)
- Report a bug in [this SDK's issues](https://github.com/peal-social/peal-python-sdk/issues), without your API key
- Report a security problem privately to [security@peal.social](mailto:security@peal.social)

## Contributing

Bug reports and fixes are welcome. [Fern](https://buildwithfern.com) generates most of this code from Peal's API, so a fix usually belongs in [peal-social/peal](https://github.com/peal-social/peal), where the API lives. Edits to generated files here are overwritten.

The hand-written files, such as the webhook checks and this README, are listed in `.fernignore`. Change them here and in [`fern/custom/python`](https://github.com/peal-social/peal/tree/main/packages/sdk/fern/custom/python), which keeps the originals.

```sh
poetry install
poetry run mypy .
poetry run pytest
```

## License

[Apache-2.0](https://github.com/peal-social/peal-python-sdk/blob/main/LICENSE), so you can use it in closed-source products. The Peal server is a separate project under AGPL-3.0-only.
