# @peal-social/sdk

```sh
npm install @peal-social/sdk
```

Peal's TypeScript SDK: a typed client of the public HTTP API, with the types of what each operation sends and answers. The client has one method per operation, grouped as in the API: the operation `posts.create` is `peal.posts.create`, and `socialAccounts.list` is `peal.socialAccounts.list`. It runs on Node.js 20.3 or later, Bun, Deno and current browsers. Its retries rely on a Peal server that answers `Peal-Version: 2026-12-08` or later: if you host Peal yourself, update the server before the SDK.

```ts
import { createPeal } from "@peal-social/sdk";

const peal = createPeal();

const { data, error } = await peal.posts.create({
  body: {
    content: { parts: [{ text: "Hello from the SDK" }] },
    targets: [{ socialAccountId: "<social account id>" }],
    schedule: { type: "nextSlot", queueId: "<queue id>" },
  },
});
```

`createPeal()` reads the key from `PEAL_API_KEY` when the client is created. Pass `apiKey` to use another one. It can also be a function, such as one that returns an OAuth access token that rotates: the client calls it before each call. With no key, or an empty one, the client is still created and each call fails before anything is sent, with a plain `Error` that has no `code`. An empty `apiKey` does not fall back to `PEAL_API_KEY`. The key replaces any `authorization` header a call sets, so to act with another key, create another client. A call's own `auth` option does replace the key for that call.

A self-hosted server passes its own `baseUrl` to `createPeal`, and a credential that is not bound to one workspace passes `workspace`. These options are also available:

- `headers`: sent with every call.
- `fetch`: the fetch each attempt goes through.
- `maxRetries` and `timeoutMs`: see [Retries and time limits](#retries-and-time-limits).
- `onRequest`, `onResponse` and `onError`: see [Hooks and debugging](#hooks-and-debugging).
- `debug`: logs each attempt.

A call's own `headers` must be a plain object: a call that sends a body keeps nothing of a `Headers` instance or of an array of pairs. A call can also pass `meta` to change `maxRetries`, `timeoutMs` and `idempotent` for that call alone.

Every call sends `Peal-Version`, the API version the SDK was generated for, and `Peal-Sdk: typescript/<version>`. A `headers` value of the same name replaces either one.

A path value that is empty, `.` or `..`, or that is not text, would send the call to another endpoint, so the client refuses it with a `TypeError` before anything is sent. A call that passes its own `requestValidator` loses this check.

## Errors

An error answer comes back as `error`, a `PealApiError`. It carries each field of the API's envelope (`_tag`, `code`, `message`, `requestId` and the operation's own fields) and the answer's `httpStatus`. Pass `throwOnError: true` to a call to have the error thrown instead. When no answer came, the error is a `PealConnectionError`. When an attempt ran past its time limit, it is a `PealTimeoutError`. All three extend `PealError`, which extends `Error`. A call that fails before anything is sent (no key, a refused path value), your own abort and an error a hook throws come back as they are, not as a `PealError`.

Each operation's error type lists the codes it declares. An answer of a status it does not declare carries `_tag: "HttpError"` and `code: "http_<status>"`, and a 503 with no body gets `code: "service_unavailable"`, so a `switch` on `code` needs a default branch. An envelope field called `name` is read from `error.body.name`, since `error.name` is the class's name.

```ts
import {
  createPeal,
  PealApiError,
  PealConnectionError,
} from "@peal-social/sdk";

const peal = createPeal();

try {
  await peal.posts.get({ path: { postId: "<post id>" }, throwOnError: true });
} catch (error) {
  if (error instanceof PealApiError) {
    console.error(error.httpStatus, error.code, error.requestId);
  } else if (error instanceof PealConnectionError) {
    console.error("No answer from Peal", error.cause);
  } else {
    throw error;
  }
}
```

The error's `request` holds your key, so logging the error does not print it, with `console.log`, `util.inspect` or Node.js's `%o`.

## Idempotency keys

The client adds a random `idempotency-key` to every POST, PUT and PATCH you send without one. A DELETE gets none. A bulk import (`peal.posts.bulkImport`) gets none: its body's `importKey` stays its only key, the one you retry under, and the server keeps no idempotency record for it. A key you set yourself is sent unchanged, however the header's name is spelt. An empty key counts as none, and gets a random one.

To send a call again yourself after the client gave up, send it under the same key: pass your own, or read the one it sent from the result, `result.request.headers.get("idempotency-key")`. With `throwOnError: true`, read it from the error's `request` the same way. Within 24 hours of a success, the server gives back the first answer, with the header `Peal-Idempotent-Replay: true`, to the same request from the same caller. After a failure, it runs the request again. See [Idempotency & reliability](https://docs.peal.social/peal-api/conventions/idempotency). Never send one of the writes the client sends once again after a time limit or a `5xx`, under its key or not, before you read what is there. For an ads write, list the ad account's campaigns.

A server that answers `Peal-Version: 2026-12-08` or later behaves this way, which the client's retries of keyed writes rely on. Against an older server, set `meta: { idempotent: false }` on writes, or `maxRetries: 0`.

This has a cost on the server: for each keyed request it reads the body and keeps the key for 30 days, and the answer of a success for 24 hours. Sending `peal.webhooks.create` again under a key that already made an endpoint answers `409 webhook_already_created` by design, since the endpoint's secret is shown only once.

## Retries and time limits

Each attempt of a call may take 60 seconds, the answer's body included. The client sends a call again by itself in these cases only:

- After a `429` whose `Retry-After` is 60 seconds or less, it waits that long and sends the call again, whatever its method. The rate limiter answers before anything runs.
- A GET, HEAD, OPTIONS or DELETE, and a PUT, POST or PATCH that carries an idempotency key, are also sent again after a dropped connection or the client's own time limit, while the answer's body comes in too, or after a `408`, `500`, `502`, `503` or `504` answer, after a short wait. If the first attempt succeeded, the server gives its answer back; if it failed, the request runs again.
- A call refused with `409 idempotency_key_in_use`, because the first attempt still runs or was cut off less than a minute ago, is sent again once its `Retry-After` has passed.
- A few writes are sent once and you get the error: the ones the server runs again rather than give back a first answer, such as `peal.webhooks.create` or `peal.media.create`, and the writes that may have acted outside Peal before failing: every ads write but those of ad rules and ad comments, the tracking tag writes, `peal.conversionEvents.sendConversionEvents`, `peal.mentions.reply`, `peal.labels.create`, `peal.messages.accept`, `peal.messages.addReaction`, `peal.messages.editMessage`, `peal.messages.threadControl`, `peal.workflows.trigger`, `peal.lookups.createYouTubePlaylist` and `peal.lookups.createPinterestBoard`. [Idempotency & reliability](https://docs.peal.social/peal-api/conventions/idempotency#exceptions) lists them.

A call is tried three times at most, and every attempt sends the same body and the same idempotency key. A `429` with no `Retry-After`, or one past a minute, comes back at once.

Set `maxRetries` (`0` to never retry) and `timeoutMs` (`Infinity` for no limit) on `createPeal`, or on one call with `meta`:

```ts
import { createPeal } from "@peal-social/sdk";

const peal = createPeal({ maxRetries: 1 });

const { data } = await peal.posts.list({
  meta: { maxRetries: 0, timeoutMs: 5_000 },
});

console.log(data?.items.length);
```

With the defaults, a call can take about five minutes at worst: three attempts of 60 seconds each, and up to a minute of waiting before each of the two retries. Some calls do their work while you wait for the answer, and can take longer than a minute. `peal.broadcasts.send` sends the broadcast to every recipient before it answers. `peal.posts.create` and `peal.posts.edit` with media URLs fetch each file in turn, and so does `peal.media.import`; upload the files first with `uploadMedia` to avoid that. An ads create or update waits for its ad account's turn on the network. Give these calls a longer limit:

```ts
import { createPeal } from "@peal-social/sdk";

const peal = createPeal();

const { data: broadcast } = await peal.broadcasts.send({
  path: { broadcastId: "<broadcast id>" },
  meta: { timeoutMs: 10 * 60_000 },
});

console.log(broadcast?.status);
```

`meta: { idempotent: true }` lets the client send any call again after a dropped connection, a time limit or a `408`, `500`, `502`, `503` or `504` answer, a write sent once included. Set it only for an operation you know is harmless to run twice. `meta: { idempotent: false }` stops those retries for any call; a `429` that says when to come back is still waited out. After a call the client sent again, a `404` or a `409` can mean the first attempt went through, such as a DELETE that already deleted the thing: read the resource before acting on the error, and use `debug` to see the earlier attempts. A `PealTimeoutError` means the server may still be working on the request. A write cut off before its answer, by the time limit or a dropped connection, keeps its key in use while the server still runs it and for up to a minute after, since it may already have acted. The client's next attempts then get `409 idempotency_key_in_use`, and it gives that `409` back once its attempts are spent. Sent again under the same key after that, the write gets its answer back if it went through, and otherwise runs as new: for an operation that does not [read the key](https://docs.peal.social/peal-api/conventions/idempotency#idempotency), read the resource first. A signal of your own that fires ends the call with its own reason when it is an `Error`, and otherwise with an `AbortError` whose `cause` is the reason.

A call given its own `client` skips all of this: retries, the time limit, the hooks, `debug`, the version headers, the path check, the API key, the automatic idempotency key and the error classes. The call is the other client's in every respect. A call given its own `fetch` is sent once, with no time limit and no `debug` log, and a dropped connection reaches you as the error your fetch threw, not a `PealConnectionError`. It still runs the hooks, the key, the version headers and the path check.

## Hooks and debugging

`onRequest`, `onResponse` and `onError` run once per call, whatever its retries:

- `onRequest(request)` runs after the idempotency key is set and before the first attempt. A header it sets goes with every attempt. To read the body, read `request.clone()`, since reading `request` itself breaks the call.
- `onResponse(response, request)` runs with the last attempt's answer, before the client reads its body. Read `response.clone()`, since reading `response` itself breaks the call.
- `onError(error, request)` runs with the error the call gives back. `request` is undefined when the call failed before a request was built, such as without a key.

A hook that throws fails the call with its error. An `onError` that throws makes the call reject, even without `throwOnError`.

`debug: true` writes one `console.debug` line per attempt. A function receives each attempt as an object instead: its method, path, attempt number, duration, status, request id, the name of the failure when no answer came, and the wait before the next attempt. It never holds a header, a body or a query string. Retries hide the failures before the last one, and `debug` shows them.

```ts
import { createPeal } from "@peal-social/sdk";

const peal = createPeal({
  onError: (error, request) => {
    console.error(request?.method, request?.url, error.message);
  },
  debug: (entry) => {
    console.debug(entry.method, entry.path, entry.attempt, entry.status);
  },
});

await peal.workspace.get();
```

## Read every page of a list

`paginate` reads a list page after page and gives you its items. It hands your function the cursor to read next: spread it into the query. An error answer rejects the loop with the call's error.

```ts
import { createPeal, paginate } from "@peal-social/sdk";

const peal = createPeal();

for await (const post of paginate((page) =>
  peal.posts.list({ query: { ...page, limit: 100 } })
)) {
  console.log(post.id, post.status);
}
```

A page is read only once the items before it are used, so a `break` stops the reads.

`paginatePages` gives you each page instead: its `items`, its `nextCursor`, the whole page as `data`, and the `response` it came in. Save `nextCursor` and pass it back as `cursor` to start from that page later; a saved `null` reads nothing. A page that answers the cursor it was read with rejects the loop. `collectAll` gathers a list into an array and stops reading once it has `max` values, so a result of exactly `max` may mean the list has more. `max` counts values, so empty pages do not count toward it.

```ts
import {
  collectAll,
  createPeal,
  paginate,
  paginatePages,
} from "@peal-social/sdk";

const peal = createPeal();

for await (const page of paginatePages(
  (cursor) => peal.posts.list({ query: { ...cursor, limit: 100 } }),
  { cursor: "<a saved nextCursor>" }
)) {
  console.log(page.items.length, page.nextCursor);
  console.log(page.response?.headers.get("ratelimit-remaining"));
}

const drafts = await collectAll(
  paginate((page) => peal.posts.list({ query: { ...page, status: "draft" } })),
  { max: 1000 }
);

console.log(drafts.length);
```

## Upload a file

`uploadMedia` uploads a file in one call and returns it once it is ready to post. On Node.js, `openAsBlob` from `node:fs` reads the file from disk part by part. A `File`, a `Blob`, a `Uint8Array` (so a Node.js `Buffer`) or an `ArrayBuffer` works too; pass `contentType` when the file has no type.

```ts
import { openAsBlob } from "node:fs";

import { createPeal, uploadMedia } from "@peal-social/sdk";

const peal = createPeal();

const media = await uploadMedia({
  peal,
  file: await openAsBlob("spring.png", { type: "image/png" }),
  altText: "Three ceramic vases on a shelf",
});

console.log(media.id, media.status);
```

It declares the file, sends its bytes straight to the bucket with the signed requests the API answers, completes it and waits until it is ready. The requests to the bucket go through a plain fetch that never carries your key. Four parts go at a time. A part is tried four times at most after a dropped connection or a `408`, `429` or `5xx` answer, and signed again when it is about to expire or the bucket answers `403`. Each request to the bucket may take 10 minutes, so a file over 16 MiB needs about 0.5 Mbit/s of upload speed, and a smaller one about 0.25 Mbit/s. If sending fails, or you abort through `signal` before completion was sent, the SDK asks the API once to delete the media. A pending file it could not delete expires at the end of its upload window (7 hours) and counts against storage until then. After completion was sent the media is kept, since the completion may have gone through. `onProgress` is called after each request to the bucket, so a file of 16 MiB or less reports once. It throws an `UploadMediaError` whose `code` says what failed. An abort rejects with the signal's reason when it is an `Error`, and otherwise with an `AbortError` whose `cause` is the reason.

The key needs `media:upload` and `media:read`. The cleanup also needs `media:delete`; without it, a failed upload leaves its pending file until the window ends.

`uploadMedia` is made for servers. A browser page on another origin than the Peal app cannot send to Peal Cloud's bucket, and an API key does not belong in a browser anyway. A stream is not taken: write it to disk first, or read it with `await new Response(stream).blob()`.

## Wait for an upload

`waitForMedia({ peal, mediaId })` polls a media file until it is ready to post, for a file imported with `peal.media.import` or an upload you completed yourself. It throws a `MediaWaitError` if the file is rejected, fails its checks or is not ready within `timeoutMs`.

## Verify a webhook delivery

`verifyWebhook` checks a delivery's signature against your endpoint's secret and returns its event. Pass the body exactly as received, as text or as bytes. It refuses a timestamp more than five minutes from your clock, accepts the delivery when any of its `v1` signatures matches (after a rotation, the old and the new secret both match for a day), and throws a `WebhookVerificationError` with a `code` otherwise. It uses only the Web Crypto API.

The event is typed by its `type`, so a `switch` on it narrows `data` to that type's fields. A newer server can send a type this version does not list, so keep a `default:` branch, where the event reads as an `AnyWebhookEvent`. Only the signature and the envelope are checked when it runs, never each type's fields.

```ts
import { type AnyWebhookEvent, verifyWebhook } from "@peal-social/sdk";

export const receive = async (request: Request): Promise<Response> => {
  const event = await verifyWebhook({
    secret: process.env.PEAL_WEBHOOK_SECRET ?? "",
    headers: request.headers,
    body: await request.text(),
  });

  switch (event.type) {
    case "post.published":
      console.log(event.data.postId, event.data.permalink);
      break;
    case "post.failed":
      console.log(event.data.postId, event.data.reason);
      break;
    default: {
      const other: AnyWebhookEvent = event;
      console.log(other.type, other.data.workspaceId);
    }
  }

  return new Response(null, { status: 204 });
};
```

### Test your handler

`signWebhook` signs a made-up delivery the way Peal signs a real one, so a test can send it to your handler. It is meant for tests only. Pass the event's `id` to sign it as Peal would, and a `timestamp` to sign at another time. `WebhookEventOf` types the made-up event, so it has every field its type has.

```ts
import { signWebhook, type WebhookEventOf } from "@peal-social/sdk";

// A test secret, never a real one.
const secret = `whsec_${btoa("a synthetic test key, 32 bytes!!")}`;

const event = {
  id: "evt_synthetic_1",
  type: "post.unscheduled",
  timestamp: new Date().toISOString(),
  version: 1,
  workspaceExternalId: null,
  data: { workspaceId: "ws_synthetic", postId: "post_synthetic" },
} satisfies WebhookEventOf<"post.unscheduled">;

const body = JSON.stringify(event);

const headers = await signWebhook({ secret, body, id: event.id });

// Give this request to your handler, such as `receive` above, with the same secret.
const request = new Request("http://localhost/webhooks/peal", {
  method: "POST",
  headers,
  body,
});

console.log(request.headers.get("webhook-signature"));
```

## Bundle size

The client is one class that holds every operation, so a bundler keeps all of them, including the ones you never call. This does not matter on a server. Code shipped to a browser carries the whole client.

## How it is made

`src/generated/` is written by [hey api](https://heyapi.dev) from the public API's OpenAPI document, `packages/peal-contract/out/openapi.json`, and is never edited by hand. The Fetch client is bundled into it, so the SDK has no runtime dependency. Each operation's id, `<group>.<endpoint>`, names its method on the client.

```sh
bun nx run peal-sdk:generate
```

This writes the document again first (`peal-contract:generate`), then the SDK, and records the document's SHA-256 in `src/generated/openapi.sha256`. The package's tests, and CI's plan, fail while the document changed and the SDK was not generated again. The generator runs on TypeScript 6, whose compiler API it uses; the rest of the workspace is on TypeScript 7.

`packages/peal-server/test/Sdk.test.ts` calls a server listening on a local port through the SDK.

Its releases and what changed in each are in [`CHANGELOG.md`](CHANGELOG.md).

## Links & Resources

- [Peal TypeScript SDK overview](https://peal.social/sdk/)
- [SDK documentation](https://docs.peal.social/peal-api/sdks) · [API reference](https://docs.peal.social/reference)
- [2026 Platform Specs & API Limits](https://peal.social/platform-specs/) · [All supported platforms](https://peal.social/platforms/)
- [Pricing](https://peal.social/pricing/) (first 2 connected accounts free, no credit card; or self-host the AGPL-3.0 server)
- [OpenAPI 3.1 specification](https://peal.social/openapi.json) · [llms.txt](https://peal.social/llms.txt)

Apache-2.0, in `LICENSE`, with its `NOTICE`. It depends on no other package of the workspace.
