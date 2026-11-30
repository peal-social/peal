# The web app on the domain models

The web app calls the domain models' Apis directly, each through its typed
client inside the app's atoms (`src/api/`). It is ported screen by screen.
What is not ported yet stays in the tree, listed in [`parked.ts`](parked.ts):
left out of typecheck, lint, format and tests, its routes moved under
`src/app/_parked/` (a folder Next does not route), each of its pages showing
"Not available yet" in the app's frame.

## How the app reaches the server

| What                       | How                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commands and one-off reads | Each model's `MemberApi` client (`Api.layerClient`) over `Domain.protocolWebSocket`, in the browser, at `/api/rpc/<api>` on the app's own origin (`src/api/atoms.ts`)                                                                                |
| Live reads                 | The same protocol opens a WebSocket per `watch`. `liveView` reads the view once over HTTP, then follows its changes, and keeps the last state when the live read is refused                                                                          |
| Server render              | `Domain.protocolHttp` straight to `PEAL_API_URL` at `/rpc/<api>`, with the visitor's cookie (`src/api/server-clients.ts`): reads only                                                                                                                |
| The workspace              | The `peal-workspace` header on each call (`inWorkspace`)                                                                                                                                                                                             |
| A command's outcome        | `sendOnce` sends it with its own command id, sends it again with the same id when the answer is lost, then fails with `UnknownOutcome`, whose id a retry reuses. `RefusalLine` and `useRefusalText` word every refusal from the `Refusals` catalogue |
| Sign-in                    | Better Auth's client at `/api/auth`, as before, without the organization plugin. The session is read with `GET /api/auth/get-session` (`src/auth/session.ts`)                                                                                        |
| API keys                   | `POST /api/keys`, which shows the secret once (`src/workspaces/issue-key.ts`)                                                                                                                                                                        |
| Invitations                | `POST /api/invitations/<id>/accept`                                                                                                                                                                                                                  |
| The active workspace       | `POST /api/oauth/workspace`, which the session keeps as `activeWorkspaceId`                                                                                                                                                                          |

`src/proxy.ts` forwards `/api/*` to `PEAL_API_URL`, `/api/rpc/<api>` to the
server's `/rpc/<api>` (`serverPathOf`), and the OAuth discovery documents.

## What the server does not answer yet

Each of these limits a ported screen, and each says so where it shows.

| Missing                                                                                     | Where it shows                                | What the screen does meanwhile                                                                                                                                      |
| ------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The workspaces a person belongs to                                                          | The switcher, `/`, the OAuth workspace picker | The browser remembers the workspaces it saw the person open (`src/workspaces/known.ts`), checked against the access model; `/` opens the session's active workspace |
| The workspace a slug names                                                                  | Every workspace address                       | Addresses name the workspace's id (`/<id>/…`); the slug is kept and editable                                                                                        |
| Members' names and addresses                                                                | Members                                       | Another member shows by their user id                                                                                                                               |
| Whether members have two-step verification on, and what removing them revokes of their keys | Members, Security                             | Not shown                                                                                                                                                           |
| The invitations waiting for a person                                                        | `/` after sign-up                             | The invitation opens from its email's link                                                                                                                          |
| Who may sign up, the sign-in providers, the captcha's key                                   | Sign-in, sign-up                              | Read from the web app's own environment, under the server's names (`src/auth/captcha.ts`)                                                                           |
| The last sign-in method's cookie                                                            | Sign-in                                       | No way comes first                                                                                                                                                  |
| The workspace a live read acts in                                                           | Every live view                               | A WebSocket carries no header, so the session reads no workspace: the view keeps its first read and is read again after each change the tab makes                   |
| `/api/client-errors`                                                                        | Error reports                                 | Reports are sent and refused                                                                                                                                        |

## The screens still on the old API

Files count the screen's own folders under `src/` and `src/components/`,
and its tests.

| Area                                                             | Pages                                                                                                 | Models it needs                                         | Hosted            | Files                                                 | Order |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------- | ----------------------------------------------------- | ----- |
| Social accounts and connect                                      | `channels`, `channels/new`, `platforms`, `connect/*`, `create/<id>/channels`, `settings/channel-sets` | SocialAccounts, Billing (the places), Publishing (sets) | Yes               | 59                                                    | 1     |
| Billing and partner                                              | `billing`, `settings/partner`                                                                         | Billing                                                 | Yes (partner: no) | 39                                                    | 2     |
| Media                                                            | `media`                                                                                               | Media                                                   | Yes               | 38                                                    | 3     |
| Posts and the composer, the calendar, approvals, drafts, imports | `posts`, `posts/new`, `posts/<id>`, `posts/import`, `calendar`, `drafts`, `approvals`                 | Publishing, Media, SocialAccounts, ShortLinks           | Yes               | 155                                                   | 4     |
| Publishing's settings, review links                              | `settings/queues`, `tags`, `signatures`, `feeds`, `follow-ups`, `recycling`, `review`                 | Publishing                                              | Yes               | 67                                                    | 5     |
| The workspace's home and setup card                              | `/<id>`                                                                                               | SocialAccounts, Billing                                 | Yes               | in "Social accounts"                                  | 6     |
| Account settings                                                 | `settings/account`, `preferences`, `security`                                                         | Better Auth; the account's closure and export: none yet | Partly            | in `components/account` (16)                          | 7     |
| Notifications                                                    | `notifications`, `settings/notifications`, the account menu's count                                   | Notifications                                           | No                | 10                                                    | 8     |
| Inbox and comment rules                                          | `inbox`, `settings/messages`, `settings/comment-rules`                                                | Inbox                                                   | No                | 40                                                    | 9     |
| Analytics                                                        | `analytics`                                                                                           | Analytics                                               | No                | 30                                                    | 10    |
| Ads                                                              | `ads`, `connect/ads/*`                                                                                | Ads                                                     | No                | 22                                                    | 11    |
| Blogs                                                            | `blogs/*`                                                                                             | Articles                                                | No                | 19                                                    | 12    |
| Webhooks                                                         | `settings/webhooks`                                                                                   | Webhooks                                                | No                | 11                                                    | 13    |
| The writing assistant, the video editor                          | `settings/assistant`, `editor`                                                                        | Assistant                                               | No                | 41                                                    | 14    |
| The agent                                                        | `agent`, `settings/agent`                                                                             | Agent (an AI process)                                   | No                | 43                                                    | 15    |
| Staff console                                                    | `admin/*`                                                                                             | Each model's `StaffApi`                                 | Short links only  | 34                                                    | 16    |
| Contract functions, data deletion status                         | `cancel`, `withdraw`, `contract-request`, `data-deletion/<code>`                                      | Legal, Billing                                          | No                | in "home…"                                            | 17    |
| Measurement                                                      | Every page                                                                                            | Product analytics                                       | No                | in "home…" (51 with home, platforms, contract, emoji) | 18    |

The order follows what the hosted models allow first, then what a person
needs to post: connect an account, then upload, then write and schedule.

## Port a screen

1. Read its model's `MemberApi` and add it to `domainApis` and `clientsAt`
   (`src/api/domain.ts`).
2. Write its atoms over the client (`liveView` for a view, `sendOnce` for a
   command, a refusal's words under `Refusals`).
3. Move its routes out of `src/app/_parked/`, take its folders off
   `parkedFolders` and its pages off `parkedPages` (both in `parked.ts`),
   and run `bun nx run peal-web:typecheck`, `:test` and `:build`.
