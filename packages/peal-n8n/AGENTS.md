# peal-n8n (`@peal-social/n8n-nodes-peal`)

Peal's community nodes for n8n: **Peal** (declarative, AI agent tool) for posts,
media, social accounts and analytics, and **Peal Trigger** (programmatic) for
workspace webhooks. Routes follow `peal-contract/out/openapi.json` (checked by
`test/nodes.test.ts` via `nodes/shared/routes.ts`).

## n8n verification rules

Required for n8n's nodes panel and n8n Cloud:

- **MIT license** (`LICENSE.md`) — sole MIT package in this repo; **English
  only** (labels, descriptions, errors, README).
- **Zero runtime dependencies:** `dependencies` stays empty; `n8n-workflow` is a
  peer. Under `nodes/` and `credentials/`, import only `n8n-workflow` and
  `node:crypto`. Every `devDependency` must be an npm version (never workspace
  links or URLs). Ship no `.map` or `.tsbuildinfo` files (`scripts/smoke.mts`
  enforces this).
- **No restricted APIs:** No env vars, filesystem, `setTimeout`, or restricted
  globals in `nodes/` or `credentials/`.
- **Auth & uploads:** Route API calls through `httpRequestWithAuthentication`
  (`pealApi`). Plain `httpRequest` is used only to upload files to Peal-signed
  storage URLs inside a function that never reads credentials.
- **Lint & scan:** `n8n-node lint` and `@n8n/scan-community-package` (on the
  packed tarball) must pass. Keep `eslint.config.mjs` byte-for-byte identical to
  `@n8n/node-cli`'s output (`n8n.strict` checks it; ignored by oxfmt/oxlint).
  Put `displayName` first in parameter objects and sort options by name.
- **Provenance:** Publish only from GitHub Actions (`package.json` `repository`
  must match this repo and folder).

## Tooling & versions

- **TypeScript 6 & CJS:** Stays on TS 6 because `typescript-eslint` (used by
  `n8n-node lint`) rejects TS 7. Output is CommonJS (no `"type": "module"`,
  standalone `tsconfig.json`) because n8n loads nodes via `require()`.
- **`.mts` scripts/configs:** `n8n-node lint` scans every `.ts` file for
  disallowed imports, so package configs/scripts use `.mts`.
- **Pinned n8n line:** `@n8n/node-cli` and `n8n-workflow` track n8n's `2.x`
  `release-v2` tag (not `latest`). Pin `eslint` to the version `@n8n/node-cli`
  expects (`9.29.0` for `0.59.6`); bump majors together by hand.

## Code invariants

- **Untyped boundary (`nodes/shared/parse.ts`):** Sole module relaxing anti-slop
  `typeof`/`unknown` rules (nodes cannot bundle a schema library). Validate all
  n8n parameters and Peal JSON responses here.
- **Trigger lifecycle (`PealTrigger/lifecycle.ts`):**
  - _Activate_ deletes **all** workspace endpoints targeting the node's URL
    (`GET /webhooks`, every page, compared with `new URL`), not only the ID in
    static data (prevents leaked endpoints from exhausting the 10-endpoint cap).
  - _Deactivate_ deletes **only** the endpoint stored in static data (a copied
    workflow whose URL n8n rejected can share the original's URL).
  - _Check_ returns false if Peal disabled the endpoint or settings changed;
    _create_ errors if `id` or `secret` is missing. Event types always come from
    `GET /webhooks/event-types`.
- **Pagination:** Keep `postReceive` (`rootProperty`) on the **Limit** field,
  not the operation — n8n runs operation-level `postReceive` inside
  `paginateByCursor`, which hides `nextCursor`.

## Release

- Any change to published files (`nodes/`, `credentials/`, `icons/`, README,
  LICENSE, or `package.json` outside `devDependencies`) must bump the version
  and add a `CHANGELOG.md` entry (`scripts/ci-plan.ts` enforces this).
- Bump on a branch with `bun scripts/release.ts version peal-n8n <patch|minor|major>`
  and edit the changelog for n8n users (removing/renaming operations, resources,
  or fields is minor before `1.0.0`, major after). On `main`, the Release
  workflow scans, smoke-installs, publishes via npm trusted publishing, and tags
  `peal-n8n-v<version>`.

## E2E (`packages/peal-n8n-e2e`)

`packages/peal-n8n-e2e` is a separate private package so `peal-n8n` stays free
of workspace and Effect dependencies. Run `bun nx run peal-n8n-e2e:e2e` (excluded
from `bun run test`; runs in CI's `n8n` job when affected). It covers the
**Peal** node only because Peal's `InvalidWebhookUrl` requires public HTTPS on
port 443 (`PealTrigger` is covered by unit tests and
`packages/peal-server/test/PublicWebhooks.test.ts`). Keep `@distilled.cloud/n8n`
pinned to an npm release with `alchemy-effect` — never a PR build.
