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
  `connect` takes `identifier` (empty where the secret alone names the
  account: a Discord webhook, a DEV key) and `server` (a self-hosted
  WordPress site's address); the secret form's refusals name what the
  member fixes (`SignInRefused`'s chat and site reasons).
- A website (WordPress, WordPress.com, DEV, Hashnode) joins the registry
  as a `SiteAccountAdapter`: its sign-in and token only, no `publish`
  (publishing refuses it, `makesPosts`); its calls are the blogs model's
  `SiteAdapter` (`Blogs/RealSites.ts`), through `withToken`.
- A send that makes a post visible and that no lookup can find (the
  chats') is noted in `CallNotes` before it goes; `resume` makes the call
  when no note says it went, and answers `Unknown` otherwise.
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
- A lookup that finds the call's post (Meta's, by its text since the call
  began) answers it `Live` under the post's own id, and `Unknown` when it
  finds none or several: never a container's id. An Instagram story,
  which no listing shows, is `Unknown` for a person to confirm. A reply's
  lookup reads only the replies to its own parent (`replied_to`). A
  delete or an edit whose answer was lost is unavailable, made again,
  never a defect.
- A publish of several steps whose ids the platform gives on the way
  (TikTok's `publish_id`), or whose visible step no lookup can find
  (Snapchat's Spotlight, Facebook's posts), notes them under the call's
  idempotency key in `CallNotes` (`platforms.call_notes`, seven days):
  the step that makes the post visible is noted before it goes, and a
  store that cannot keep it sends nothing; an id the platform answered is
  noted after. `resume` reads the note: none means nothing visible left.
  Ids and step names only.
- Only a refused token (`TokenRefused`, from the platform's 401 or its
  error name for an expired or revoked token) may lead to marking an
  account. A 5xx, a 429 and an operator's unpaid bill never do. A 401 is
  the token's only in the platform's own error body (X's problem,
  LinkedIn's error, Meta's code): a bare one is a page from something on
  the way, unavailable. A renewal is refused as the token's only on the
  platform's OAuth error for the grant (`invalid_grant`, Meta's 102, 190,
  492; a 400 or 401 where the platform names nothing else): a rate limit,
  a transient code, a permission, the client's refusal or another status
  keeps the set (`Meta/Graph.ts` `renewalRefusal`). A chat's bot removed
  from its chat (Telegram's 403) is `cannotPost`, refused as sent: its
  token is good, and renewing mends nothing.
- A token set carries, sealed with it (`Secret` in `TokenVault.ts`), the
  account it reaches (`account.id`, and `account.server` where a platform
  has many: Mastodon's instance, Bluesky's PDS), its `lifetime` and
  `scopes`. An adapter reads the server from there, never from settings.
- Where one revocation ends every set of a grant (Google: a user's
  consent to Peal's client, shared by a sign-in's locations and by a
  channel connected twice), the set carries `grant` (the ID token's
  `sub`), and `Tokens.discard` revokes only while no other account on the
  platform holds a set of it (`TokenVault.grantHeldElsewhere`). A Google
  set without `grant` is never revoked. The Google adapters share
  `Google/` (the OAuth calls, the SDK's failures read as names, the
  Pacific-day quota ledger, `platforms.quota_days`); YouTube's upload
  journal is a note in `CallNotes` (the session's `upload_id`, never its
  address, which is rebuilt on Google's upload host: a session `Location`
  elsewhere is refused before the token goes there).
  A platform that binds its tokens to a key the client holds (Bluesky's
  OAuth, DPoP) seals that key with them (`dpop`: the key, the
  authorization server, its token endpoint, the client id and the client
  key's `kid` that authenticated the session, which its renewals sign
  with, so adding a client key never strands a session), and every
  call under the set carries a proof (`Bluesky/Dpop.ts`); the nonce a
  server asks for is fetched once, since it refuses before acting.
- Files: a part names its files (`media`), and the adapter asks
  `MediaFiles` for each (`deliver`: the media model's `Delivery`, ready,
  the workspace's own, never audio) and its bytes: `bytes` for the whole
  file (an image), `slice(file, { start, end })` for one chunk of a
  chunked upload (`end` excluded; a `Range` read on the bucket, cut at the
  file's end). A chunked upload reads one chunk, sends it and drops it,
  never a whole video in memory; `PlatformRequest.body` stays one chunk,
  with its `timeout` set per chunk. A platform that takes a whole file in
  one request (an object store's form, a raw body, a chat's album) is
  sent it streamed: `PlatformRequest.stream` (`Upload`: its length and
  its chunks), from `streamOf(files, file)` (a chunk of `UploadChunk`, 8
  MiB, in memory at a time; a store that answers short fails it) and, for
  a form, `streamedForm` / `streamedMultipart` (`Multipart.ts`). A chunk
  that fails cuts the request before its end, and `send` fails with that
  chunk's error, never a lost answer. Never `files.bytes` on a video. A
  large file (over 16 MiB) takes one of the process's upload slots
  (`files.hold(file)`, `PEAL_MAX_CONCURRENT_UPLOADS`, one per GiB of the
  container, 2 to 8) in a scope around the whole upload, taken before the
  request opens, never inside it. A platform that fetches files itself
  is given `download.url`, a credential until it expires: never in a log,
  a span, an event or a refusal.

## Calling the platform: its SDK, else `PlatformHttp`

- Where `@distilled.cloud` publishes an SDK for the platform, the adapter
  calls it, and writes no request of its own. Bluesky is the example
  (`Bluesky/Xrpc.ts`, `Bluesky/BlueskyAdapter.ts`). The SDK goes in
  `package.json` pinned to the npm release the other distilled packages
  are on; Dependabot's `alchemy-effect` group then moves it with them.
- One way to call an SDK: `withSdk` from `SdkHttp.ts`, piped onto every
  SDK call. It gives the SDK the guarded client (`SdkHttp`), its
  `Credentials` with the value you pass, its `Retry` set to none, core's
  `ResponseValidation.additionalProperties`, and the tracer off:

  ```ts
  import { Credentials } from "@distilled.cloud/x/Credentials";
  import { Retry } from "@distilled.cloud/x/Retry";
  import { createPosts } from "@distilled.cloud/x/x";
  import { noAnswerOf, withLimits, withSdk } from "../SdkHttp.ts";

  const onX = (grant: Grant) =>
    withSdk({ credentials: Credentials, retry: Retry }, { bearerToken: Redacted.make(grant.secret.accessToken), baseUrl });
  createPosts({ text }).pipe(onX(grant), withLimits({ timeout: "2 minutes" }));
  ```

  Bluesky (`Bluesky/Xrpc.ts`) is the worked example. Write a small helper
  of this kind in the platform's folder, never a second client.
- The client (`SdkHttp`, a `Layer<HttpClient, never, PlatformHttp>`):
  every request goes through `PlatformHttp`, so the outbound guard checks
  each address, no redirect is followed (a 3xx fails the call with its
  status, `Redirected`, so a write is never read as made; a reader of an
  SDK's failures checks `redirectOf` before `noAnswerOf`, as
  `sdkFailureOf` does; a 308 that names no address is a resumable
  upload's "resume incomplete", no redirect, and reaches the SDK), answers are
  cut at their limit, and no span or trace header
  leaves (it drops `traceparent`, `tracestate`, `b3` and the like). It
  sends JSON, raw bytes, `FormData` (the multipart boundary in the content
  type) and streamed bodies (sent as they are read when the SDK gives
  their length, else collected up to `maxRequestBytes`, refused above). Never hand an SDK `FetchHttpClient`.
- Limits are per call: `SdkLimits` (20 seconds, a megabyte of answer, 64
  MB of streamed body by default), raised with `withLimits({ timeout,
  maxBytes, maxRequestBytes })` around an upload.
- Why no answer came back stays in the transport error's cause:
  `noAnswerOf(error)` answers the `NoAnswer` (`sent: "unsent" | "lost"`),
  or undefined for any other failure, so `unsent` and `lost` still decide
  between unavailable and unknown.
- The credentials: Peal holds the tokens (`TokenVault`) and renews them
  (`renewAndSave`, inside the gate), never the SDK. Give `withSdk` the
  grant's token and server (the account's PDS, an instance), never the
  SDK's sign-in or environment layers, which would keep a session of their
  own. Where the SDK's `Credentials` holds a `Checked<Config>`
  (`meta-business`, `telegram`), run its exported `check` first. A renewal
  is the SDK's refresh operation under the refresh token, called from the
  adapter's `renew`; where the SDK has no token calls (X, Meta, Google, Pinterest),
  the adapter writes them over `PlatformHttp`.
- No retry of the SDK's, ever (`withSdk` sets it): its default retries a
  transport error and a 429 on any method, which sends a write that may
  have landed a second time; sending again is `resume`'s decision, after a
  lookup. A read may be tried again by the caller's own schedule.
- The answers: a 2xx that is not the documented shape fails as the SDK's
  parse error (unavailable for a read, `Unknown` `unreadableResponse` for
  a write, never a refusal: the post may be live) instead of a typed value
  that lies. A field the spec leaves open (a record's `value`) is decoded
  with the adapter's own schema.
- A read where Peal uses a few fields is decoded against Peal's own schema
  of those fields (`answerAs(schema)` from `SdkHttp.ts`, piped before
  `withSdk`): the SDK still builds and sends the request, but an SDK schema
  stricter than the live answer never fails the read. A body outside that
  schema is unreadable, as above.
- `@distilled.cloud/gcp` holds 345 services: import one by path
  (`@distilled.cloud/gcp/youtube_v3`), never the package root.
- Errors to refusals: read the SDK's failure as a status and the
  platform's error name (core's status classes carry the body, a typed
  error its class name and status, the unknown error its `code`), then
  decide as above. Never pass on its `message`.
- What stays Peal's whatever the SDK: the gate, the renewal and its save,
  the record key or idempotency key a call is made under, `resume`'s
  lookup, the journal's dispatch step, the refusals and what marks an
  account.
- Where no SDK exists (Mastodon, TikTok, Snapchat, the sites), the
  adapter keeps the hand-written requests over `PlatformHttp`
  and `Exchange.ts`, as Mastodon does.
- A fake server answers as the platform documents, `$type`s and required
  fields included: the SDK checks the shape the fake answers.

## The gate (`Gate/SocialAccountGate.ts`, `Calls.ts`)

- Every platform call goes through `PlatformCalls` (`Calls.ts`), from
  every model's port. Publishing's (`Publishing/PlatformLive.ts`) uses
  `through(socialAccountId, (adapter, grant) => …)` with the platform's
  `PlatformAdapter`. A port with an adapter of its own (the inbox's
  `InboxGateLive`, analytics' `ReaderLive`, the sites' `SiteGateLive`)
  uses `withToken(socialAccountId, (grant, access) => …, refused)`:
  `access` is the account's `Connected` state (workspace, platform,
  scopes), and `refused(error)` says which of the call's failures is the
  platform refusing the token (the inbox's `InboxRefused`
  `reconnectNeeded`, the metrics reader's `TokenRefused`, a site's
  `TokenExpired`). Both doors renew a token that ran out before the call,
  renew once on a refusal, and mark the account on a second refusal,
  with the platform's `PlatformAdapter.renew`. Each port maps
  `GateFailure` (`Unusable`, with `pending` for an account waiting for
  its place; `Unavailable` for a renewal not answered; `NotTaken`;
  `Lost`) to its own words. Never call an adapter outside them.
- Inside the turn it reads `Access` (connected, on, not waiting for a
  reconnect: else `Unusable`), the adapter and the token in force; renews a
  set whose access token ran out; and on `TokenRefused` renews once and
  tries once more. A renewal the platform refuses, or a second refusal,
  sends `RejectToken` and answers `Unusable` `reconnectNeeded`. A renewal
  saved is recorded (`RecordRenewal`).
- `renewAndSave` (`Renewal.ts`) is the only place a token is renewed: the
  platform's call and the save in one uninterruptible step, the save
  retried, because a rotating refresh token works once. It holds the
  account's renewal lock (`TokenVault.exclusive`: a Postgres advisory
  lock in a transaction, across every runner) and reads the vault again
  under it, so a renewal that outlives its gate's turn (the turn ended,
  the call stopped as `Lost`) is never repeated by the next caller with
  the spent refresh token: a set renewed meanwhile is answered as saved.
  A sign-in that connects an account again saves its set under the same
  lock, and `Tokens.discard` deletes an account's sets under it: a newer
  sign-in's set read there is never renewed over (`NewerSignIn`: the call
  uses it), and an account with no set left saves none (`Unavailable`).
  `Tokens.renew` (the model's renewal deadlines) uses it too, inside the
  same gate.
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

## The registries

A platform joins each model's registry it has, each with its own
interface, and a family adds one entry per registry, from its own folder
(`<Platform>/<Platform>Adapter.ts` exporting `<platform>Adapter(settings)`,
`<Platform>Inbox.ts`, `<Platform>Metrics.ts` beside it):

| What | Interface | Real registry (one entry each) |
| --- | --- | --- |
| Sign-in, renewal, publish, resume, edit, delete, follow-ups | `PlatformAdapter` (`Adapter.ts`) | `RealPlatforms` (`Adapters.ts`) |
| Comments, replies, reviews, messages | `InboxAdapter` (`Inbox/InboxPlatforms.ts`) | `RealInboxPlatforms` (`Inbox/RealInbox.ts`) |
| Metrics of a post and an account | `MetricsAdapter` (`Analytics/MetricsAdapters.ts`) | `RealMetrics` (`Analytics/RealMetrics.ts`) |
| Ad networks | `NetworkAdapter` (`Ads/NetworkAdapter.ts`) | `RealNetworks` (`Ads/RealNetworks.ts`) |
| Blog sites | `SiteAdapter` (`Blogs/SiteAdapters.ts`) | `RealSites` (`Blogs/RealSites.ts`) |

- An inbox adapter has each kind of call only where the platform has it:
  `comments`, `reviews` (with `deleteReply` where the platform deletes
  one), `messages` (with `follow` / `unfollow`, a webhook subscription
  the messages sweep renews daily and the `Silencing` policy drops,
  only once no other Peal account on that Page still wants its messages:
  `GateLive` reads the `AccountDirectory`, the social accounts' index by
  the account's id at its platform), `privateReplies`, `moderate`. A kind left out is refused by the inbox
  before any call (`Standings`, `GateLive`), never answered "not
  supported" or with an empty read.
- Meta's Human Agent tag is the model's to allow (`MessageWritten.humanAgent`,
  a person in their own session where the operator has the feature): the
  adapter reads it at delivery and refuses a late message it does not
  allow, rather than tagging it.
- A platform's quota shared by every runner (LinkedIn's daily comment
  calls, Meta's two Conversations calls a second, Google's units, the
  secret sign-ins a workspace may try an hour) is counted on the server's
  quota ledger (`Google/Quota.ts` `QuotaLedger`, `platforms.quota_days`,
  `QuotaLedgerFromConfig`), never in a process's memory; each user names
  its buckets and days so they sort, and the hourly `quotaPrune` job
  forgets what no longer counts (add a new prefix there).
- A read a platform bills the server for (X's) is claimed on billing's
  meter before the platform is asked: analytics' `UsageLive`, the inbox's
  `InboxMeter`.
- Each real registry is a Layer over `PlatformHttp` (and `MediaFiles`
  where files go out) whose `Effect.all({ … })` record takes one line per
  platform. `OutsideFromConfig` (`Outside.ts`) uses them when the fakes
  are off; with `PEAL_FAKE_PLATFORM=on` the fakes take every platform.
- A platform whose settings are unset is left out of each registry (not
  offered, nothing sent), never registered half-configured. Read the
  settings with `Config` (secrets `Config.Redacted`) under the old
  server's names, keep the test host override (`<PLATFORM>_API_URL`), and
  document each in the docs' environment variables page, in both
  languages.
- Edit a registry with one small exact edit, after reading it again: the
  other families edit the same lines.

## Connecting (`Connect/`)

- `ConnectFlow` holds the steps; `ConnectRoutes` serves them to members
  (`/api/v1/social-accounts/connect/:platform`, `/callback`, `/accounts`,
  `/secret`), `LinkRoutes` to a connect link's holder
  (`GET /api/connect-links/hosted`, what the page shows; `/start`,
  `/complete`, `/accounts`, and `/secret` for a secret sign-in on the
  page; the token in `x-connect-link-token`, a page sign-in's browser
  bound by the `peal_connect_link` cookie's digest).
- A platform with several ways in declares them in
  `capabilities.logins` (the model's `Login`: Instagram's three,
  LinkedIn's `linkedinProfile` and `linkedinPage`), only those its
  settings allow, in the order offered. The connect routes take the
  member's choice as `login` (refused `NotConnectable` when the adapter
  does not offer it; the first when none is sent), the attempt records
  it, and `start` and `complete` receive it: the adapter picks its app
  from it, never from `server`. The listing
  (`GET /api/v1/social-accounts/connect`) answers each platform's
  `logins` and `capabilities` (what the adapter has: `unpublish`, `edit`,
  `reply`, `postCounts`, `accountCounts`, `comments`, `threads`,
  `maxMedia`), and `Connected` answers `accounts` with each one's handle
  and display name beside `socialAccountIds`.
- Meta's data deletion and deauthorize callbacks
  (`SocialAccounts/DataDeletionRoutes.ts`, `/api/data-deletion/:app` and
  `…/deauthorize`, the status at `…/requests/:code`) reach the accounts
  whose newest set rests on the signed request's user (`Secret.grant`,
  `TokenVault.holdersOf`): a Meta adapter keeps the app-scoped user id
  there with every set it saves, or no request reaches its accounts.
  The ad connections Meta's ads sign-in made are in the same vault
  (`ads-connection:<id>`, the person as `grant`): the routes split them
  out (`Ads/PlatformUsers.ts`) and tell the ads model (`RejectToken`; a
  deletion also drops the token).
- Meta's ad network (`MetaAds/MetaAdsNetwork.ts`) makes a boost's objects
  from the ads model's `Placing` view, which `NetworkAdapter.create` is
  given (`placing`, read by `Ads/Placings.ts`, a slot filled once the ads
  model is up, the post from publishing through `PromotedPostsLive`):
  never from what a saga carries. Each object is made paused and named
  `Peal boost <id>`, found again by that name; a write whose answer was
  lost, unreadable, or that Meta failed on is `OutcomeUnknown`, never a
  refusal. Reads stop where Meta's usage headers say its limits are near
  (`Meta/Graph.ts` `usageOf`: 75% for the ads sweep, 50% for the inbox),
  and the Conversations API's calls of one account are kept to two a
  second across the cluster (`MetaInbox.ts` `ledgerPace`, on the quota
  ledger).
- Each step sends the model's command first (`StartAttempt`,
  `CompleteAttempt`, `OfferChoice`, `MakeChoice`), so the session and
  `social-accounts:connect` are checked, and the attempt recorded, before
  the platform sees anything. The state and a choice's selection stay with
  the browser; the server keeps their SHA-256 and, in `SignInStore`, what
  it needs sealed for 15 minutes, taken once.
- The token set is saved before `ConnectAccount` or `ReconnectAccount`; a
  refused command drops the set it saved. A reconnect's sign-in is first
  checked against the platform account the account is (its claim, in the
  `Access` view): the vault answers its newest set to the gate, so a set
  of another platform account is never saved, not even for a moment.
- A link's `/complete` and `/accounts` check the browser (the cookie's
  digest against the `Hosted` view's `browser`, and its platform) before
  the platform sees the code: another browser spends neither the code nor
  the attempt. The callback carries the platform's `iss` (RFC 9207) where
  it sends one, and Bluesky's sign-in refuses a code whose `iss` is not
  the authorization server it asked, before exchanging it.
- A secret sign-in hands the platform what the member typed: a workspace
  tries 30 an hour (`ConnectFlow.ts` `secretTriesPerHour`, counted on the
  quota ledger), then `ConnectLimited` (429), nothing sent.
- The redirect addresses are registered at each platform: they stay
  `<PUBLIC_URL>/connect/<platform>/callback` (`wordpress-com` for
  WordPress.com, `googleBusiness` as written), the web app's page, which
  posts what came back to the API.

## Testing a platform

- A fake server per platform in `test/Platforms/fakeServers.ts` (or
  `test/Platforms/<platform>Fake.ts`), behind the adapters' own port
  (`fakeHttp`, which an SDK reaches through `SdkHttp`; see
  `test/Platforms/SdkHttp.test.ts`): it speaks the platform's shapes,
  keeps what it was sent, and can lose an answer after acting
  (`loseAnswer`) or never be reached (`unreachable`). No network.
- Each adapter has a test file: sign-in (and its refusal), publish with a
  file, a lost answer resumed without a double, a never-reached call, a
  thread's next part, delete and edit, a refused token, renewal (a rotating
  refresh token refused the second time), and every read.
- `test/Platforms/Flow.test.ts` connects through the routes and publishes
  through the gate to the fakes, and reads metrics and comments through
  `withToken` (a token that ran out renewed first, one refused twice
  marking the account); add the new platform's account there.

## Never

- Send again a call that may have gone through, unless the platform keeps
  the call's key or the lookup proved nothing landed.
- Put a platform's message, a post's or a comment's text, a token or a
  signed URL in an event, an error's field, a log or a span.
- Mark an account for anything but the platform's own refusal of its token.
- Call an adapter outside `PlatformCalls.through` or `withToken`, or renew
  a token outside `renewAndSave`.
- Call an SDK without `withSdk`, or hand it any other client.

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
pinned release or pull request build): X `x` (posts, chunked media,
messages; no OAuth token calls); Bluesky `bluesky` (the repository, feed,
actor and identity calls, and the video service's `uploadVideo` and
`getJobStatus`; the OAuth sign-in and DPoP are Peal's); Facebook Pages,
Instagram and Meta's ads `meta-business` (ids as strings, containers and
`media_publish` on both hosts, the insights edges, the ad's creation; no
token calls, no `appsecret_proof`, no resumable upload, and an ad
creative's `product_extensions.action_metadata` untyped, sent as given);
YouTube, Google Business Profile and Google Ads `gcp`
(`youtube_v3`, its video sent part by part through `ResumableUpload`,
one request at a time, so Peal's journal decides what is sent and when,
and its thumbnail through `setThumbnails` with the image, both on
`www.googleapis.com` as YouTube's upload guide gives it; `gcp` follows
the build of distilled's pull request #2026 until it merges;
`mybusiness_v4` and the
account and information APIs, `googleads_v26` without its developer-token
header); Discord `discord` (webhook calls carry no files); Telegram
`telegram`; Slack `slack`; Threads `meta-threads` (containers, publish,
replies, insights, long-lived token exchange and refresh); Pinterest
`pinterest` (`Pinterest/PinterestApi.ts`; no token calls, a delete's
empty 204 typed as a Pin, and a Pin's analytics sending its metrics as
repeated parameters, so those three stay written by hand); LinkedIn
`linkedin` (`LinkedIn/LinkedInApi.ts`, its token calls included; the
comment lists, which it cannot page (no `start` or `count`: LinkedIn's
first ten only; distilled's issue #2145), a `ugcPost`'s statistics, which
it cannot ask for (no `ugcPosts` beside `shares`; distilled's issue
#2146), and a new comment, whose path it leaves with unescaped
parentheses, stay written by hand; the first two move to the SDK once
distilled ships those issues, and the fake answers as LinkedIn does, ten
comments a page without `count` and a ugcPost's statistics only when
named in `ugcPosts`, so a move that drops either fails the tests). None for TikTok, Snapchat or the
sites: those stay hand-written over `PlatformHttp`.

The websites (WordPress, DEV, Hashnode, WordPress.com) are the blogs
model's `Site`, not this contract's `publish`: their adapter shares
`SignIn`, the gate and the refusals, and adds the site's own calls.

What the other models' fakes stand in for, to be replaced by this
contract: the inbox's reply and its lookup are `reply`/`findReply` and
`comments` (replies to reviews will need `replyToReview` on Google
Business); analytics' `Reader` is `postCounts` and `accountCounts`; the
ads networks keep a gate of their own (an ad account is not a social
account).
