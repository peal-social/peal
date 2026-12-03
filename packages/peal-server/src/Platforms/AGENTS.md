# Platforms

Social platform adapters, the per-account gate, distilled SDK plumbing and
account connect routes.

## Adapter contract (`Adapter.ts`)

- Implement `PlatformAdapter` with required `platform`, `capabilities`,
  `signIn`, `publish` and `resume`. Omit optional methods (`renew`, `revoke`,
  `remove`, `edit`, `reply`, `findReply`, `postCounts`, `accountCounts`,
  `comments`) when unsupported so callers refuse via `notSupported`—never write
  a stub that throws or fails "not supported".
- `signIn` is `RedirectSignIn` (`start`/`complete`; put PKCE verifiers or
  instance apps in `kept`, sealed by the connect flow) or `SecretSignIn`
  (`connect`). Websites (WordPress, WordPress.com, DEV, Hashnode) register as
  `SiteAccountAdapter` (sign-in/token only; blog calls live in
  `Blogs/RealSites.ts`).
- Map every failure to `Refusal/` (`Unavailable` including
  `operatorRefusalCodes`, `RateLimited`, `TokenRefused`, `ContentRefused`,
  `MediaRefused`, `SignInRefused`) from HTTP status and platform error *name*
  (`code` = name or `http<status>`). Never put platform error messages, post or
  comment text, tokens or signed URLs in errors, events, logs or spans.
- Write uncertainty: `NoAnswer` `lost` is `Unknown` (`unknownOutcome` in
  `Exchange.ts`); only `unsent` is `Unavailable`. Never blind-retry writes.
  `resume` resends only if the platform honors the idempotency key (Mastodon's
  `Idempotency-Key`, 50 min) or a lookup proves nothing landed (Bluesky record
  key); otherwise return `Unknown` (lookup returns `Live` with the post's own
  id, never a container id; Instagram stories return `Unknown`; reply lookups
  filter by `replied_to`). Lost deletes/edits return `Unavailable`.
- Multi-step or unfindable writes (TikTok `publish_id`, Snapchat Spotlight,
  Facebook posts, chats, YouTube `upload_id`) record ids and step names only in
  `CallNotes` (`platforms.call_notes`, 7 days) *before* the visible step (a
  store failure sends nothing); `resume` consults the note first.
- Mark an account `reconnectNeeded` only on `TokenRefused` from a structured
  platform error body (bare 401 is `Unavailable`; 5xx, 429 and unpaid-app
  errors never mark). Renewal refusals mark only on grant-revoked OAuth errors
  (`invalid_grant`, Meta 102/190/492; `Meta/Graph.ts` `renewalRefusal`). A bot
  removed from a chat (Telegram 403) is `cannotPost`, not `TokenRefused`.

## Media streaming

- Fetch attachments via `MediaFiles.deliver` (workspace's own, ready, never
  audio). Use `bytes` only for images—never `files.bytes` on video.
- Use `slice(file, { start, end })` with per-chunk `timeout` for chunked
  uploads, and `PlatformRequest.stream` via `streamOf` (`UploadChunk`, 8 MiB)
  or `streamedForm`/`streamedMultipart` (`Multipart.ts`) for single-request
  uploads; a failed chunk aborts the request with the chunk error (never
  `lost`).
- Files over 16 MiB must hold a `files.hold(file)` slot
  (`PEAL_MAX_CONCURRENT_UPLOADS`) in a scope acquired *before* opening the
  request. Never log or span `download.url`.

## Distilled SDKs and `SdkHttp.ts`

- Use `@distilled.cloud/<name>` wherever published; write raw `PlatformHttp`
  requests only where no SDK exists (Mastodon, TikTok, Snapchat, blog sites) or
  for specific SDK gaps below.
- Pipe every SDK call through `withSdk` (`SdkHttp.ts`), which provides
  `SdkHttp`, `Credentials`, `Retry` set to none,
  `ResponseValidation.additionalProperties` and tracer off, plus `withLimits`
  (`SdkLimits` defaults: 20 s, 1 MB response, 64 MB streamed body). Never pass
  `FetchHttpClient` or SDK sign-in/environment/session layers (`meta-business`
  and `telegram` run their exported `check` for `Checked<Config>`).
- `SdkHttp` routes through `PlatformHttp` (outbound guard, no trace headers,
  no redirects: 3xx fails as `Redirected`; readers check `redirectOf` before
  `noAnswerOf`, except bare 308 without `Location` which reaches the SDK for
  resumable uploads). `noAnswerOf(error)` preserves `unsent`/`lost`.
- Use `answerAs(schema)` before `withSdk` for subset reads so strict SDK
  schemas do not fail live responses. A 2xx parse error is `Unavailable` on
  reads and `Unknown` (`unreadableResponse`) on writes.
- Import `@distilled.cloud/gcp/<service>` by subpath (e.g. `youtube_v3`), never
  the package root.
- Known SDK workarounds (keep hand-written until fixed upstream):
  - **LinkedIn (`LinkedIn/LinkedInApi.ts`)**: comment paging (issue #2145),
    `ugcPost` stats (issue #2146), and new-comment unescaped parentheses.
  - **Pinterest (`Pinterest/PinterestApi.ts`)**: token calls, 204 delete typed
    as Pin, and Pin analytics repeated query params.
  - **Meta (`meta-business`)**: no token calls, `appsecret_proof` or resumable
    upload; ad creative `product_extensions.action_metadata` is untyped.
  - **GCP (`gcp`)**: `youtube_v3` uses `ResumableUpload` part-by-part and
    `setThumbnails` on `www.googleapis.com` (PR #2026); `googleads_v26` lacks
    the developer-token header.
  - **Bluesky (`bluesky`)**: OAuth sign-in and DPoP (`Bluesky/Dpop.ts`) stay in
    Peal. **X, Meta, Google, Pinterest**: OAuth token calls use `PlatformHttp`.

## Gate, tokens and renewals

- Every call goes through `PlatformCalls.through` or `withToken` (`Calls.ts`)
  over `SocialAccountGate` (`Gate/SocialAccountGate.ts`; `MemoryGate` in one
  process; `test/Platforms/Gate.test.ts`). `NotTaken` means unsent; `Lost`
  means the call may have landed. Never call an adapter outside the gate.
- `renewAndSave` (`Renewal.ts`) is the only token renewal path: uninterruptible
  call + retried save under `TokenVault.exclusive` (Postgres advisory lock),
  re-reading the vault to avoid re-spending rotating refresh tokens
  (`NewerSignIn`). Sign-in saves and `Tokens.discard` take the same lock.
- `Secret` (`TokenVault.ts`) seals `account.id`, `account.server` (never read
  from settings), `lifetime` and `scopes`.
- **Google**: seals `grant` (`sub`); `Tokens.discard` revokes only when
  `!TokenVault.grantHeldElsewhere` (never revoke without `grant`). YouTube
  rebuilds upload URLs on Google's host and refuses off-host `Location`.
- **Bluesky**: seals `dpop` (key, auth server, token endpoint, client id,
  `kid`); callback verifies RFC 9207 `iss` before exchanging the code.
- **Meta**: seals app-scoped user id in `Secret.grant` for data deletion and
  deauthorize callbacks (`TokenVault.holdersOf`,
  `SocialAccounts/DataDeletionRoutes.ts`, `Ads/PlatformUsers.ts`). Meta ads
  (`MetaAds/MetaAdsNetwork.ts`) creates paused `Peal boost <id>` objects from
  the `Placing` view (`Ads/Placings.ts`), stops at `usageOf` thresholds (75%
  ads, 50% inbox) and paces Conversations calls at 2/s via `ledgerPace`.

## Registries, quotas and connecting

- Real registries: `RealPlatforms`, `RealInboxPlatforms`, `RealMetrics`,
  `RealNetworks`, `RealSites`. Omit platforms whose `Config`/`Config.Redacted`
  settings are unset (keep `<PLATFORM>_API_URL` overrides). Inbox adapters omit
  unsupported kinds, check `AccountDirectory` before `unfollow`, and enforce
  `MessageWritten.humanAgent` from the model.
- Cluster-wide quotas live in `QuotaLedger` (`Google/Quota.ts`,
  `platforms.quota_days`), never process memory; register new prefixes in the
  hourly `quotaPrune` job. Billed reads (X) claim on `UsageLive` / `InboxMeter`
  before calling the platform.
- Connecting (`Connect/`): send the domain command before calling the platform;
  keep state/choice in the browser (SHA-256 + 15-min sealed `SignInStore` on
  the server). Reconnect verifies the platform account against `Access` before
  saving tokens. Connect links verify the `peal_connect_link` cookie digest
  before code exchange; secret sign-ins cap at 30/hr per workspace
  (`secretTriesPerHour`, `ConnectLimited` 429).
- Callback URLs are registered externally and stay
  `<PUBLIC_URL>/connect/<platform>/callback` (`wordpress-com`,
  `googleBusiness`).
- Tests use per-platform fakes behind `fakeHttp` (`loseAnswer`, `unreachable`)
  matching documented SDK schemas, plus `test/Platforms/Flow.test.ts`.
