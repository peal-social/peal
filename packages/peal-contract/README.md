# peal-contract

The public HTTP API over the domain models, `PublicApi` (`src/PublicApi.ts`): hand-shaped, one group per resource outside developers use, under `/api/v1`. Its OpenAPI document, `out/openapi.json`, is what the TypeScript SDK (`packages/peal-sdk`) is generated from and what the docs' reference renders. It depends on `peal-domain-shared` and `effect` only. A target's options are the publishing model's own schemas, which live in `peal-domain-shared/TargetOptions` so that the contract can take and answer them.

| Group | Path | File |
| --- | --- | --- |
| The workspace and its members | `/api/v1/workspace`, `/api/v1/members` | `WorkspaceGroups.ts` |
| Social accounts, connect links | `/api/v1/social-accounts`, `/api/v1/connect-links` | `SocialAccountsGroup.ts` |
| Media | `/api/v1/media` | `MediaGroup.ts` |
| Posts, approval settings | `/api/v1/posts`, `/api/v1/approval-settings` | `PostsGroup.ts` |
| Queues, tags, signatures, social account sets | `/api/v1/queues`, `/api/v1/tags`, `/api/v1/signatures`, `/api/v1/social-account-sets` | `LibraryGroups.ts` |
| Usage and limits | `/api/v1/usage` | `WorkspaceGroups.ts` |
| Short links | `/api/v1/links` | `ShortLinksGroup.ts` |
| Audit logs | `/api/v1/audit-logs` | `AuditLogsGroup.ts` |

What every endpoint shares:

- **Who and where.** A bearer credential (`Authentication.ts` declares the scheme), and the workspace from `Peal-Workspace`, else the API key's own. A workspace the caller is not in is `WorkspaceNotFound` (404), as one that does not exist.
- **Errors.** One envelope (`Errors.ts`): `_tag`, `code` (the tag in snake case), `message`, `requestId`, then the error's own fields. `ErrorCodes.ts` turns a tag into its code and lists the general errors the server writes itself. `ErrorCatalogue.ts` reads every error the API declares, with those general ones; the server fills the envelope from it. The OpenAPI document names each error after its tag and requires `code`, `message` and `requestId`, with `code` as its literal (`ErrorDocument.ts`). A request that does not decode is `InvalidRequest`, with its `issues` (`RequestValidation`).
- **Idempotency.** A changing request may send `Idempotency-Key`: the server derives the command's id from it, so a retry applies once, and the id of what it creates, so the same key with another request is `IdempotencyKeyReused`.
- **Pages.** `cursor` and `limit` in, `items` and `nextCursor` out (`Page.ts`).
- **Version.** `Version.ts`: the version is the release's day, sent back as `Peal-Version`. `Deprecation.ts` marks an endpoint deprecated; the server then answers with `Deprecation`, `Sunset` and `Link`. `PathSpelling.ts` is the paths the server refuses before routing.

```sh
bun nx run peal-contract:generate   # writes out/openapi.json
bun nx run peal-sdk:generate        # then the SDK from it
```

`test/OpenApi.test.ts` fails while `out/openapi.json` is stale, and lints the document: an id, a summary, a description and the bearer scheme on every operation, the error statuses, the workspace and idempotency headers, links to the docs, and every reference resolved.

It also carries the plain value modules of the former contract that the site, the docs and peal-ui read: the rate card (`peal-contract/rate-card`, with `billing-plans` and `int64`), the data-processing registry (`peal-contract/data-processing`), the docs' address (`peal-contract/docs-link`), the platforms (`peal-contract/platform`), the media content types (`peal-contract/media-content-type`) and the ad networks (`peal-contract/ad-network`).

Apache-2.0, in `LICENSE`, with its `NOTICE`.
