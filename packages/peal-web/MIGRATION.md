# The web app on the domain models

The web app calls the domain models' Apis directly, each through its typed
client inside the app's atoms (`src/api/`). Every screen is ported, the
video editor included; nothing is parked any more.

## How the app reaches the server

| What                       | How                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands and one-off reads | Each model's `MemberApi` client (`Api.layerClient`) over `Domain.protocolWebSocket`, in the browser, at `/api/rpc/<api>` on the app's own origin (`src/api/atoms.ts`, `src/api/domain.ts`)                                                                                                                                                            |
| Live reads                 | The same protocol opens a WebSocket per `watch`, at `/api/rpc/<api>/w/<workspace>` when the call names a workspace (`byWorkspace`, `src/api/workspace-protocol.ts`), since a WebSocket carries no `peal-workspace` header. `liveView` reads the view once over HTTP, then follows its changes, and keeps the last state when the live read is refused |
| Server render              | `Domain.protocolHttp` straight to `PEAL_API_URL` at `/rpc/<api>`, with the visitor's cookie (`src/api/server-clients.ts`): reads only                                                                                                                                                                                                                 |
| The workspace              | The `peal-workspace` header on each call (`inWorkspace`)                                                                                                                                                                                                                                                                                              |
| A command's outcome        | `sendOnce` sends it with its own command id, sends it again with the same id when the answer is lost, then fails with `UnknownOutcome`, whose id a retry reuses. `RefusalLine` and `useRefusalText` word every refusal from the `Refusals` catalogue                                                                                                  |
| Sign-in                    | Better Auth's client at `/api/auth`, without the organization plugin. The session is read with `GET /api/auth/get-session` (`src/auth/session.ts`); `GET /api/me` adds `hasPassword` and the measurement choice (`src/auth/account-facts.ts`)                                                                                                         |
| The server's plain routes  | `callRoute` (`src/api/server-route.ts`): connecting a social account, connect links, ad network sign-ins, checkout and the billing portal, webhook secrets, the assistant's suggestions, provider keys, images, voice-overs and transcripts, the contract functions                                                                                   |
| API keys                   | `POST /api/keys`, which shows the secret once (`src/workspaces/issue-key.ts`); partner keys `POST /api/partner/keys`                                                                                                                                                                                                                                  |
| Invitations                | `POST /api/invitations/<id>/accept`                                                                                                                                                                                                                                                                                                                   |
| The active workspace       | `POST /api/oauth/workspace`, which the session keeps as `activeWorkspaceId`                                                                                                                                                                                                                                                                           |
| The staff console          | The models' `StaffApi`s at `/staff/<model>/<call>`, and the server's own staff routes (`/staff/users`, `/staff/health`, `/staff/rate-limits`, `/staff/impersonation/stop`): `src/api/staff.ts`                                                                                                                                                        |

`src/proxy.ts` forwards `/api/*` to `PEAL_API_URL`, `/api/rpc/<api>` to the
server's `/rpc/<api>` and `/api/staff/<model>/…` to its `/staff/<model>/…`
(`serverPathOf`), and the OAuth discovery documents.

## What the server does not answer yet

Each of these limits a ported screen, and each says so where it shows.

| Missing                                                                                                                                                     | Where it shows                                   | What the screen does meanwhile                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Members' names and addresses, whether each has two-step verification on, and what removing them revokes of their keys                                       | Members, Security                                | Another member shows by their user id; the rest is not shown                                                             |
| Whether the server has a model of its own for each use, and the day's requests left                                                                         | The assistant menu, the assistant settings       | Text and images offer "This server's model"; the requests left are said by the refusal that ends them                    |
| Whether the agent answers in the workspace, and why it stopped                                                                                              | The agent page and panel                         | "Thinking…" shows while the session works; a refusal the session met is not told                                         |
| Staff: signing an account out everywhere, resending its confirmation, resetting its two-step verification                                                   | `admin/users/<id>`                               | Not offered: ban, lift a ban and act as the account are                                                                  |
| Staff: a search across workspaces, setting a workspace's own rate limit, the channels to reconnect                                                          | `admin/workspaces`, `admin/rate-limits`, `admin` | A workspace opens by its id or slug; the rate limits are read only; the System page lists no channels                    |
| In a person's export: inbox replies and messages, ads, agent skills, assistant usage, and what the law keeps of a closed account                            | Account                                          | The export holds every other model's part and the workspaces the person alone belongs to; the closing says no legal hold |
| A queue's reshuffle                                                                                                                                         | Settings: queues                                 | No reshuffle                                                                                                             |
| A server answer behind `Lookup` for Pinterest's boards and sections where the platform's adapter has none                                                   | The composer's options                           | The field says this server does not read the list                                                                        |
| A list of a workspace's review locations, a message count per conversation                                                                                  | Inbox                                            | Locations read from the latest 100 reviews; no count                                                                     |
| Removing an ad network sign-in                                                                                                                              | Ads                                              | Sign-ins are listed only                                                                                                 |
| A post's text for Top posts                                                                                                                                 | Analytics                                        | A post is named by its channel                                                                                           |
| Partner endpoints, how many deliveries are left to send again                                                                                               | Webhooks                                         | No partner endpoint; "Send all failed again" counts the page it read                                                     |
| The upcoming invoice, X reads per workspace, usage by day, handing a workspace to another payer, a refusal's limit and pool, an over-plan or grace standing | Billing, the upgrade dialog                      | Earlier months in place of daily usage; X's rates without the switch; no upgrade dialog or plan gate                     |
| A partner's usage per customer and health, moving an account between customers, a partner's name and logo on its links                                      | Settings: partner, `connect/link`                | Not shown; the hosted page names the workspace                                                                           |
| A signed identity for the support chat                                                                                                                      | The support chat                                 | Opened without an email signature                                                                                        |

## What the server answers that the app does not read yet

| The server's answer                                                                                                   | The screen                                         | What the app does instead                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access's `Workspaces` (a person's workspaces) and `BySlug` (the workspace a slug names)                               | The switcher, `/`, the OAuth picker, every address | The browser remembers the workspaces it saw the person open (`src/workspaces/known.ts`); addresses name the workspace's id                                    |
| `GET /api/invitations`, the invitations waiting for a person                                                          | `/` after sign-up                                  | The invitation opens from its email's link                                                                                                                    |
| `GET /api/sign-in-settings` (who may sign up, the providers, the captcha's key)                                       | Sign-in, sign-up                                   | Read from the web app's own environment under the server's names (`src/auth/captcha.ts`), so the first account of a server by invitation cannot sign up there |
| The agent's transcript (`GET /api/agent/conversations/<id>/transcript`), each message with a `seq`, paged with `next` | The agent page and panel                           | `src/agent/transcript.ts` expects an `at` per message and no paging, so it does not decode the server's answer yet                                            |
| Publishing's `ChooseApprovals`, a workspace's approval policy                                                         | Settings                                           | No form                                                                                                                                                       |
| The channels' names in a review link's `Visit`                                                                        | `review`                                           | A visitor reads each channel by its place                                                                                                                     |
| Media's `Download` for a file in an article                                                                           | Blogs                                              | An article's image shows by its description                                                                                                                   |
| Ads' `PauseBoost` and `ResumeBoost`                                                                                   | A post's paid section                              | A boost is only stopped                                                                                                                                       |
| Access's staff `GrantPartner`                                                                                         | The staff console                                  | No page: staff open a partner account another way                                                                                                             |
| Analytics' `CountedPlatforms` on the Channels page                                                                    | Channels, its Feature filter                       | The analytics model's own list (`countedPlatforms`)                                                                                                           |

## Removed rather than ported

The files no ported screen used were deleted with the parked list
(`parked.ts`): the former contract's client (`src/api/client.ts`,
`health.ts`, `prefetch.ts`) and what only it fed; the old billing views,
the upgrade dialog and the plan gate (they wait for the billing reads
above); the subscription cancellation form (the contract functions
replace it); partner usage and health; the approval policy and short
link default forms (publishing's `ChooseApprovals` and the short links'
default are not offered yet); the legal hold and media usage notices;
a site's sign-in completion. Their rules are in `main`'s history.

## Add a screen

1. Read its model's `MemberApi` and add it to `domainApis` and `clientsAt`
   (`src/api/domain.ts`).
2. Write its atoms over the client (`liveView` for a view, `sendOnce` for a
   command, a refusal's words under `Refusals`).
3. Run `bun nx run peal-web:typecheck`, `:test` and `:build`.
