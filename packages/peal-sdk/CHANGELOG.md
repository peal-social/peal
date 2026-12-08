# @peal-social/sdk

What changed in each release of Peal's TypeScript SDK, published on npm as
`@peal-social/sdk` with provenance (`peal-sdk` until 1.0.0;
`peal-sdk-v<version>` tags the commit). The newest is first.
`bun scripts/release.ts version peal-sdk <patch|minor|major>` starts an
entry; the package's guide says how a release goes.

## 1.0.2

This release changes how every call is written. Code on 1.0.1 has to be
updated before it compiles.

- `createPeal` now returns one client with a method per operation, grouped
  like the API: `peal.posts.create(...)`, `peal.media.get(...)`,
  `peal.socialAccounts.list(...)`. The flat functions (`postsCreate`,
  `mediaCreate`, `socialAccountsList`…) are gone.
- Error types are named after the error (`RateLimited`, `InvalidRequest`),
  without the `Encoded` suffix. Each has a literal `code`, a `message` and a
  `requestId`. Every operation also types the `400`, `500` and `503` it can
  answer, the `409 idempotency_key_in_use` the server answers while the
  same request still runs, and `413` where it takes a body.
- A target's `options` is typed per platform. Set `platform` beside the
  options (`{ platform: "youtube", title: "..." }`) and TypeScript checks
  the rest.
- New `paginate`, which reads any list page after page and takes the
  method's result with or without `throwOnError`. New `paginatePages`
  gives each page with its cursor and its response. Both can start from a
  saved `cursor`, and stop with an error when a page answers the cursor it
  was read with. New `collectAll` gathers a list into an array, up to a
  cap you set.
- New `uploadMedia`, which uploads a Blob, a File, a Uint8Array or an
  ArrayBuffer in one call and returns the file once it is ready. It throws
  `UploadMediaError`. If sending fails or you abort before completion, it
  asks the API once to delete the pending media.
- Runs on Node.js 20.3 or later, which the package's `engines` states.
- New `verifyWebhook`, which checks a delivery's signature and timestamp and
  returns the event. It runs wherever the Web Crypto API does. The event is
  a `WebhookEvent`, the union of every event's body, which a `switch` on
  `type` narrows. `WebhookEventOf<T>` names one of them, `AnyWebhookEvent`
  reads a type the SDK does not list yet, and `WebhookEventName` names the
  event types.
- New `signWebhook`, which signs a test delivery that `verifyWebhook`
  accepts.
- Errors are `Error` objects: `PealApiError` for an error answer, with
  every field of its envelope and the answer's `httpStatus`,
  `PealConnectionError` when no answer came, and `PealTimeoutError` when it
  came too late. All three extend `PealError` and carry the `request` they
  were sent as, which logging the error does not print. An envelope field
  called `name` is read from `error.body.name`. A call that fails before
  anything is sent, your own abort and an error a hook throws come back as
  they are.
- The client sends a call again, up to twice, after a `429` whose
  `Retry-After` is 60 seconds or less, whatever its method. It also sends a
  `GET`, `HEAD`, `OPTIONS` or `DELETE`, and a `PUT`, `POST` or `PATCH` that
  carries an idempotency key, again after a dropped connection or its own
  time limit, while the answer's body comes in too, or after a `408`,
  `500`, `502`, `503` or `504` answer, with the same key and body. A call
  refused with `409 idempotency_key_in_use` is sent again once its
  `Retry-After` has passed. The writes the server runs again rather than
  give back a first answer, such as `peal.webhooks.create`, and the writes
  that may have acted outside Peal before failing are sent once: every ads
  write but those of ad rules and ad comments, the tracking tag writes,
  `peal.conversionEvents.sendConversionEvents`, `peal.mentions.reply`,
  `peal.labels.create`, `peal.messages.accept`, `peal.messages.addReaction`,
  `peal.messages.editMessage`, `peal.messages.threadControl`,
  `peal.workflows.trigger`, `peal.lookups.createYouTubePlaylist` and
  `peal.lookups.createPinterestBoard`. A write cut off before its answer
  keeps its key in use for up to a minute, since the server may already
  have acted, so it can end with `409 idempotency_key_in_use` once its
  attempts are spent. After that minute, read the resource for an
  operation that does not read the key, then send it again under the same
  key. `meta: { idempotent: true }` sends any call again,
  and `meta: { idempotent: false }` stops it. These retries rely on a
  server that answers `Peal-Version: 2026-12-08` or later, which gives the
  first answer back to the same request under the same key: if you host
  Peal yourself, update the server before the SDK. Each attempt
  has 60 seconds, body included, so a call takes about five minutes at
  worst. Change this with `maxRetries` and `timeoutMs`, or per call with
  `meta`. A signal of your own that fires ends the call with its reason
  when it is an `Error`, and otherwise with an `AbortError` whose `cause`
  is the reason.
- A call given its own `fetch` is sent once, with no time limit, and a
  dropped connection comes back as the error that fetch threw. It still runs
  the hooks, the key, the version headers and the path check. A call given
  its own `client` is that client's in every respect: no retries, hooks,
  key, idempotency key, version headers, path check or error classes.
- A POST, PUT or PATCH sent without an `idempotency-key`, or with an
  empty one, gets a random one. A bulk import does not: its `importKey` stays its only key.
- `createPeal()` reads the key from `PEAL_API_KEY` when you pass no
  `apiKey`. With no key, or an empty one, each call fails before anything
  is sent. `apiKey` can also be a function, called before each call.
- `createPeal` takes default `headers`.
- Every call sends `Peal-Version: 2026-12-08` and
  `Peal-Sdk: typescript/<version>`.
- New `onRequest`, `onResponse` and `onError` hooks, which run once per
  call, and `debug`, which logs each attempt.
- A path value that is empty, `.` or `..`, or that is not text, is refused
  before anything is sent, since it would reach another endpoint.
- A list that needs one item at least, such as a webhook's `eventTypes`, is
  typed as an array. It was typed as exactly two items.
- Covers every operation added to the API since 1.0.1: webhooks, ads,
  inbox, analytics, queues, feeds, automations, approvals and templates.

## 1.0.1

- Published as `@peal-social/sdk`, in Peal's npm organisation: install
  it with `npm install @peal-social/sdk` and import from
  `"@peal-social/sdk"`. The code is 1.0.0's. Every version of `peal-sdk` is
  deprecated and points here.

## 1.0.0

- A new SDK, generated by hey api from the API's OpenAPI document: one
  function per operation (`postsCreate`, `mediaCreate`,
  `socialAccountsList`…), the types of what each sends and answers, and
  `createPeal`, which sets a client up with an API key. It replaces the 0.x
  releases, whose functions and names it does not keep.
- Ships compiled JavaScript (ES modules) with its declarations, for Node.js,
  Bun, Deno and bundlers, and has no runtime dependency.
