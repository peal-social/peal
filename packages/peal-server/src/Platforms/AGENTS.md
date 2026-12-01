# Platforms

How the server speaks to the social platforms: one adapter per platform on
one contract, every call through the account's gate, and the routes a
browser goes through to connect an account. Bluesky and Mastodon are
ported; this guide is how to port the others onto the same pattern.

## The contract (`Adapter.ts`)

- A platform is a `PlatformAdapter`. Required: `platform`, `capabilities`,
  `signIn`, `publish` and `resume`. Everything else (`renew`, `revoke`,
  `remove`, `edit`, `reply`, `findReply`, `postCounts`, `accountCounts`,
  `comments`) is there only where the platform has it: a platform that
  cannot edit has no `edit`, and its callers refuse before any call
  (`notSupported`). Never write a method that throws or fails "not
  supported".
- `signIn` is a `RedirectSignIn` (the platform's page and back to
  `<PUBLIC_URL>/connect/<platform>/callback`, with `start` and `complete`)
  or a `SecretSignIn` (an app password, a webhook: `connect`). What `start`
  must find again (a PKCE verifier, an instance's app) goes in `kept`: the
  connect flow seals it under the state's digest, never the adapter.
- Every failure is one of `Refusal/`: `Unavailable` (no answer, a 5xx, the
  operator's app refused until paid, with a code from `operatorRefusalCodes`),
  `RateLimited`, `TokenRefused`, `ContentRefused`, `MediaRefused`,
  `SignInRefused`. Decide on the status and the platform's error *name*;
  `code` is a name or `http<status>`, never the platform's message, which
  may quote someone's text.
- A call that changes something and got no answer (`NoAnswer` `lost`) is
  `Unknown`, never a refusal: `unknownOutcome` in `Exchange.ts`. Only a
  request that never left (`unsent`) is unavailable.
- `resume` never sends blindly. Look the post up by what the call was made
  under (Bluesky: a record key derived from `idempotencyKey` and
  `startedAt`; send again when the record is absent, since a second create
  under the key is refused), or send again only where the platform keeps
  the call's key (Mastodon's `Idempotency-Key`, for 50 minutes of its hour),
  and answer `Unknown` otherwise.
- Only a refused token (`TokenRefused`, from the platform's 401 or its
  error name for an expired or revoked token) may lead to marking an
  account. A 5xx, a 429 and an operator's unpaid bill never do.
- A token set carries, sealed with it (`Secret` in `TokenVault.ts`), the
  account it reaches (`account.id`, and `account.server` where a platform
  has many: Mastodon's instance, Bluesky's PDS), its `lifetime` and
  `scopes`. An adapter reads the server from there, never from settings.
- Files: a part names its files (`media`), and the adapter asks
  `MediaFiles` for each (`deliver`: the media model's `Delivery`, ready,
  the workspace's own, never audio) and its bytes (`bytes`). A platform
  that fetches files itself is given `download.url`, a credential until it
  expires: never log it.

## Calling the platform: its SDK, else `PlatformHttp`

- Where `@distilled.cloud` publishes an SDK for the platform, the adapter
  calls it, and writes no request of its own. Bluesky is the example
  (`Bluesky/Xrpc.ts`, `Bluesky/BlueskyAdapter.ts`). The SDK goes in
  `package.json` pinned to the commit the other distilled packages are on;
  `scripts/upstream-builds.ts` then moves it with them.
- The client: every SDK takes Effect's `HttpClient` from its context. Give
  it the one `PlatformClient.ts` builds over `PlatformHttp` (`onPlatform`),
  never `FetchHttpClient`: the outbound guard checks each address, no
  redirect is followed, answers are cut at their limit, and no span or
  trace header is made (`onPlatform` turns the tracer off for the call, the
  SDK's own operation spans included). Why no answer came back stays in
  the transport error's cause: `noAnswerOf` reads it, so `unsent` and
  `lost` still decide between unavailable and unknown.
- The credentials: Peal holds the tokens (`TokenVault`) and renews them
  (`renewAndSave`, inside the gate), never the SDK. Provide the SDK's
  `Credentials` service per call with the grant's token and server (the
  account's PDS, an instance), never its sign-in or environment layers,
  which would keep a session of their own. A renewal is the SDK's refresh
  operation under the refresh token, called from the adapter's `renew`.
- No retry of the SDK's: provide its `Retry.none` on every call. Its
  default retries a transport error on any method, which sends a write
  that may have landed a second time; sending again is `resume`'s
  decision, after a lookup.
- The answers: provide core's `ResponseValidation.additionalProperties`,
  so a 2xx that is not the documented shape fails as the SDK's parse error
  (unavailable for a read, `Unknown` for a write) instead of a typed value
  that lies. A field the spec leaves open (a record's `value`) is decoded
  with the adapter's own schema.
- Errors to refusals: read the SDK's failure as a status and the
  platform's error name (core's status classes carry the body, a typed
  error its class name and status, the unknown error its `code`), then
  decide as above. Never pass on its `message`.
- What stays Peal's whatever the SDK: the gate, the renewal and its save,
  the record key or idempotency key a call is made under, `resume`'s
  lookup, the journal's dispatch step, the refusals and what marks an
  account.
- Where no SDK exists (Mastodon, LinkedIn, TikTok, Pinterest, Snapchat,
  the sites), the adapter keeps the hand-written requests over `PlatformHttp`
  and `Exchange.ts`, as Mastodon does.
- A fake server answers as the platform documents, `$type`s and required
  fields included: the SDK checks the shape the fake answers.

## The gate (`Gate/SocialAccountGate.ts`, `Calls.ts`)

- Every platform call goes through `PlatformCalls.through(socialAccountId,
  (adapter, grant) => …)`, from every model's port: publishing's
  (`Publishing/PlatformLive.ts`), the inbox's, analytics', the sites'.
  Never call an adapter outside it.
- Inside the turn it reads `Access` (connected, on, not waiting for a
  reconnect: else `Unusable`), the adapter and the token in force; renews a
  set whose access token ran out; and on `TokenRefused` renews once and
  tries once more. A renewal the platform refuses, or a second refusal,
  sends `RejectToken` and answers `Unusable` `reconnectNeeded`. A renewal
  saved is recorded (`RecordRenewal`).
- `renewAndSave` (`Renewal.ts`) is the only place a token is renewed: the
  platform's call and the save in one uninterruptible step, the save
  retried, because a rotating refresh token works once. `Tokens.renew`
  (the model's renewal deadlines) uses it too, inside the same gate.
- The gate is the domain's `Gate` port (`serial`). On the pool it is the
  `SocialAccountGate` cluster entity: one instance per account, one call at
  a time in arrival order, idle after ten minutes, a defect answered to its
  caller. The call never travels: the caller asks for a turn (`Hold`, its
  payload a random call id), runs the call itself while the instance holds
  the turn, and lets go. A turn never given after four retries is
  `NotTaken` (nothing was sent); a turn that ends while the call runs
  (runner gone, 15 minutes passed) stops the call, which is `Lost` (it may
  have reached the platform). In one process (tests, `bun run dev`) it is
  `MemoryGate`. `test/Platforms/Gate.test.ts` runs both.

## Connecting (`Connect/`)

- `ConnectFlow` holds the steps; `ConnectRoutes` serves them to members
  (`/api/v1/social-accounts/connect/:platform`, `/callback`, `/accounts`,
  `/secret`), `LinkRoutes` to a connect link's holder
  (`/api/connect-links/start`, `/complete`, `/accounts`, the token in
  `x-connect-link-token`, the browser bound by the `peal_connect_link`
  cookie's digest).
- Each step sends the model's command first (`StartAttempt`,
  `CompleteAttempt`, `OfferChoice`, `MakeChoice`), so the session and
  `social-accounts:connect` are checked, and the attempt recorded, before
  the platform sees anything. The state and a choice's selection stay with
  the browser; the server keeps their SHA-256 and, in `SignInStore`, what
  it needs sealed for 15 minutes, taken once.
- The token set is saved before `ConnectAccount` or `ReconnectAccount`; a
  refused command drops the set it saved.
- The redirect addresses are registered at each platform: they stay
  `<PUBLIC_URL>/connect/<platform>/callback` (`wordpress-com` for
  WordPress.com, `googleBusiness` as written), the web app's page, which
  posts what came back to the API.

## Testing a platform

- A fake server per platform in `test/Platforms/fakeServers.ts`, behind
  the adapters' own port (`fakeHttp`, which an SDK reaches through
  `PlatformClient`): it speaks the platform's shapes,
  keeps what it was sent, and can lose an answer after acting
  (`loseAnswer`) or never be reached (`unreachable`). No network.
- Each adapter has a test file: sign-in (and its refusal), publish with a
  file, a lost answer resumed without a double, a never-reached call, a
  thread's next part, delete and edit, a refused token, renewal (a rotating
  refresh token refused the second time), and every read.
- `test/Platforms/Flow.test.ts` connects through the routes and publishes
  through the gate to the fakes; add the new platform's account there.

## Never

- Send again a call that may have gone through, unless the platform keeps
  the call's key or the lookup proved nothing landed.
- Put a platform's message, a post's or a comment's text, a token or a
  signed URL in an event, an error's field, a log or a span.
- Mark an account for anything but the platform's own refusal of its token.
- Call an adapter outside `PlatformCalls.through`, or renew a token outside
  `renewAndSave`.

## The other platforms

From the old server on `main` (`packages/peal-server/src/`): publishing's
client in `publishing/infrastructure/platforms/<p>/`, the sign-in in
`channels/infrastructure/platforms/<p>/`, the readers in
`analytics/…/platforms/<p>/` and `engagement/…/platforms/<p>/`, each
context's `AGENTS.md`. Lines are the old code's, to size the work.

| Platform | Old folders (publishing / sign-in / analytics / inbox, lines) | Beyond the pattern | Size |
| --- | --- | --- | --- |
| X | `x` (1211 / 275 / 339 / –) | OAuth 2 with PKCE, rotating refresh tokens (2 h); billed per call (the `xApi` meter, admission at connect); 402 `creditsDepleted` and `usage-capped` are the operator's; chunked media upload | L |
| LinkedIn | `linkedin` (1968 / 693 / 287 / 1086) | Two apps (profiles, pages) on one redirect; pages offer a choice; finders only, never batch reads; tokens of 60 days, pages renewed only with a refresh token; `tokenOwner` for the inbox; app review (Community Management) | XL |
| Facebook Pages | `meta` (shared: 3018 / 2033 / 502 / 3271) | Facebook Login, a choice of Pages; `appsecret_proof` on every call, the token `Redacted`; data deletion and deauthorize callbacks (signed requests); app review | XL (with Instagram and Threads) |
| Instagram | `meta` | Three ways in (`instagramLogin`, `facebookLogin`, `unifiedLogin`) on one redirect; containers published after processing (resumable, polled); app review | XL |
| Threads | `meta` | Its own OAuth, 60-day tokens renewed ahead; `debug_token` for the scopes granted; containers | M |
| TikTok | `tiktok` (1471 / 371 / 223 / –) | No PKCE; rotating refresh tokens; chunked video upload, publish status polled; `revoke`; app audit (`appNotAudited` until approved) | L |
| YouTube | `youtube` (1801 / 180 / 198 / 1053) | Google OAuth (`google/google-oauth.ts`), a choice of channels; resumable upload; `keptPrivate`, thumbnails; `revoke` only when no other account uses the grant; quota (`quotaExceeded`) | L |
| Pinterest | `pinterest` (1042 / 263 / 237 / –) | Basic credentials, comma scopes, rotating 60-day refresh; boards in the options; `PINTEREST_SANDBOX` hosts; trial access | M |
| Google Business Profile | `google-business` (921 / 335 / – / 752) | Google OAuth, a choice of locations (paged accounts then locations); reviews and their replies (the inbox's `replyToReview`); project access by Google (quota 0) | M |
| Discord | `discord` (686 / 122 / – / –) | Secret sign-in (a webhook address, checked before any call); the secret in the path: no span, `Redacted`; forum titles; never renewed | S |
| Telegram | `telegram` (784 / 190 / – / –) | Secret sign-in (the member's bot and a chat, checked with `getMe`, `getChat`, `getChatMember`); the token in the path; `chatMigrated` | S |
| Slack | `slack` (991 / 231 / – / –) | OAuth v2 installing the operator's app, the channel picked on Slack's page; `ok: false` answers read by code; no `revoke` | M |
| Snapchat | none | Not on `main`: the app is being made (sandbox first); design from the platform's documentation | M |

The SDKs distilled publishes for them (`@distilled.cloud/<name>`, at the
pinned commit): X `x` (posts, chunked media, messages; no OAuth token
calls); Facebook Pages, Instagram and Meta's ads `meta-business` (no token
calls, no `appsecret_proof`, Instagram Login's host and resumable upload
missing); YouTube, Google Business Profile and Google Ads `gcp`
(`youtube_v3` without the resumable upload, `mybusiness_v4` and the
account and information APIs, `googleads_v26` without its developer-token
header); Discord `discord` (webhook calls carry no files); Telegram
`telegram`; Slack `slack`; Threads `meta-threads` (containers, publish,
replies, insights, long-lived token exchange and refresh). None for
LinkedIn, TikTok, Pinterest, Snapchat or the sites: those stay
hand-written over `PlatformHttp`.

The websites (WordPress, DEV, Hashnode, WordPress.com) are the blogs
model's `Site`, not this contract's `publish`: their adapter shares
`SignIn`, the gate and the refusals, and adds the site's own calls.

What the other models' fakes stand in for, to be replaced by this
contract: the inbox's reply and its lookup are `reply`/`findReply` and
`comments` (replies to reviews will need `replyToReview` on Google
Business); analytics' `Reader` is `postCounts` and `accountCounts`; the
ads networks keep a gate of their own (an ad account is not a social
account).
