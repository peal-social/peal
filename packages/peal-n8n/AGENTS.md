# peal-n8n (`@peal-social/n8n-nodes-peal` on npm)

Peal's community nodes for n8n. **Peal** (declarative, usable as an AI
agent's tool) creates and manages posts, media and social accounts and
exports analytics through Peal's public API; **Peal Trigger**
(programmatic) creates a webhook endpoint in the workspace and starts
workflows on its events. The API is `peal-contract`'s: read its
`out/openapi.json` before calling a route. What the node does and how to
use it is in the [README](README.md), which npm and n8n show.

It moved here from `peal-social/peal-n8n` (archived) at 0.2.1; 0.3.0 is the
first release from this repository.

## Rules n8n sets

n8n verifies community nodes for its nodes panel and n8n Cloud only when
they follow its
[verification guidelines](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines).
Keep every one:

- MIT licence (`LICENSE.md`), the one package here that is not Apache-2.0:
  it is installed on its own, into n8n, as the root guide allows.
- English only: labels, descriptions, errors, README.
- No runtime dependencies: `dependencies` stays empty, `n8n-workflow` is a
  peer. Only `n8n-workflow` and Node's built-ins n8n allows (`node:crypto`)
  are imported under `nodes/` and `credentials/`; the tools (`effect` in
  the scripts, ESLint, TypeScript, Vitest, n8n's CLI and scanner) are
  devDependencies and never reach `dist/`. Every devDependency is a
  version from npm, never a workspace link or an address, as npm users
  read the manifest: what the run in n8n needs lives in
  `packages/peal-n8n-e2e`. The smoke install refuses a manifest that
  breaks this, and a package that ships `.map` or `.tsbuildinfo` files
  (`tsconfig.json` writes neither).
- No environment variables, no file system, no `setTimeout` or other
  restricted globals in `nodes/` and `credentials/`.
- Requests go through `httpRequestWithAuthentication` with the `pealApi`
  credential. The one plain `httpRequest` sends a file to the store's
  address Peal signed, and lives in a function that never reads
  credentials.
- Published from GitHub Actions with a provenance statement (the Release
  workflow, below), never from a machine. package.json's `repository`
  names this repository and this folder, as n8n checks against the
  provenance.
- `n8n-node lint` (ESLint with n8n's plugins) passes. `eslint.config.mjs`
  is the file `@n8n/node-cli` writes, byte for byte: strict mode
  (`n8n.strict` in package.json) checks it, so oxfmt and oxlint leave it
  alone (the root `oxfmt.config.ts`'s `generated`).
- `@n8n/scan-community-package`, which n8n runs before it lists a package,
  passes on the packed tarball.
- In every parameter object, `displayName` comes first (n8n's lint).
  Options are sorted by name.

## Tooling in the workspace

- Bun installs it with the workspace; `@n8n/node-cli` knows npm, yarn and
  pnpm only, and runs `tsc` and `eslint` through `npm exec` (it reads Bun's
  `npm_config_user_agent` as npm's), which finds this package's own
  binaries. The Nx targets call it from this folder:
  - `check`: `n8n-node lint`, which the root `bun run check` runs beside
    oxfmt and oxlint (Ultracite's core, anti-slop and Vitest presets,
    `oxlint.config.mts`);
  - `typecheck`: `tsc` on the nodes, then on the tests;
  - `test`: Vitest, on plain functions (request bodies, schedules, pages,
    signatures, parsers) and on the nodes' descriptions: every route an
    operation or a hook calls is checked against the contract's document
    (`test/nodes.test.ts`, `nodes/shared/routes.ts`), which is why the
    project names `peal-contract` as an implicit dependency;
  - `build`: `n8n-node build`, `tsc` to `dist/` and the icons;
  - the run in a real n8n is a project of its own,
    [`peal-n8n-e2e`](../peal-n8n-e2e/AGENTS.md), never in `bun run test`.
- TypeScript stays on 6 (this package's own `typescript`, as `peal-sdk`'s):
  n8n's lint runs typescript-eslint, which refuses TypeScript 7. Type-aware
  oxlint uses tsgolint's own compiler.
- The output is CommonJS, as n8n loads nodes with `require()`: package.json
  has no `"type": "module"`, and `tsconfig.json` stands alone (`node20`).
- Its own configs and scripts are `.mts`: n8n's lint reads
  every `.ts` file and refuses any import a node may not make, and `.mts`
  stays ESM without `"type": "module"`.
- n8n's packages (`@n8n/node-cli`, `n8n-workflow`) follow the line of
  n8n's own `latest` release (2.x), whose npm tags are `release-v2`: their
  `latest` tags are n8n's next major. The run in n8n's image is the same
  release's, pinned by digest. `n8n-node lint` runs this package's own
  ESLint, pinned to the version `@n8n/node-cli` is built against (9.29.0
  for 0.59.6): Dependabot leaves the majors of the three to be moved by
  hand, together.

## Code

- `nodes/shared/parse.ts` is the one boundary with untyped data: n8n's
  parameters and Peal's JSON answers. Its readers check each shape and
  return typed values; the rest of the code takes those. It alone relaxes
  the anti-slop rules about `typeof` and `unknown`, since a node may bring
  no schema library.
- `nodes/shared/post-body.ts` turns the Create and Schedule fields into
  Peal's bodies (`content.parts`, `targets`, `schedule`). `time.ts` reads
  n8n's dates: a time with an offset is an instant (`at`), one without is a
  time on the clock (`wallClock`), which Peal turns into an instant in the
  post's time zone. `signature.ts` checks webhook deliveries as Peal signs
  them (Standard Webhooks: `v1,<base64 HMAC-SHA256>` over
  `<webhook-id>.<webhook-timestamp>.<raw body>`, one signature per secret
  still signing after a rotation, any one of which may match, five minutes
  of tolerance).
- `PealTrigger/lifecycle.ts` creates, checks and deletes the trigger's
  endpoint through `EndpointHooks`, the few things it needs from n8n's hook
  functions, so `test/trigger.test.ts` plays Peal's webhook routes with
  recorded requests. Activating deletes every endpoint of the workspace
  sending to the node's address (`GET /webhooks`, every page, addresses
  compared through `new URL`), and not only the one kept in static data:
  an endpoint whose creation answer was lost would otherwise hold one of
  the workspace's ten for good. n8n calls create once it has given the
  workflow its address. Deactivating deletes only the endpoint kept in
  static data: n8n may call delete for a copied workflow whose address it
  refused, which shares the original's address.
  Checking says the endpoint is gone once Peal disabled it or its settings
  changed. An answer to create without an id and a secret is an error.
  The event types come from Peal (`GET /webhooks/event-types`), never a
  list kept here.
- `nodes/shared/routes.ts` lists the routes the hooks call; operations
  give theirs in their routing. Both are checked against the contract.
- Lists page with `nextCursor`. `paginateByCursor` reads every page when
  Return All is on; otherwise the Limit field's `rootProperty` splits one
  page into items. n8n applies an operation's own `postReceive` inside
  pagination too, which would hide the cursor, so it stays on the Limit
  field.
- Never name a competitor or another product in code, comments, docs,
  commits or pull requests. Tests use synthetic data only; a made-up
  secret says `synthetic`.

## Release

- Every change to what npm gets (`nodes/`, `credentials/`, `icons/`, the
  README, the licence, or a field of package.json other than
  `devDependencies`) ships as a new version: `scripts/ci-plan.ts` fails a
  pull request that makes one without a newer version in package.json and
  its `CHANGELOG.md` entry. A lockfile, devDependency, test or guide change
  needs none. A version that changes, for any reason, must be newer and
  have its entry, which the Release workflow reads for its notes.
- On a branch, `bun scripts/release.ts version peal-n8n
  <patch|minor|major>` (from the root) bumps package.json and starts the
  changelog's entry from the commits: rewrite it for n8n users. A removed
  or renamed operation, resource or field breaks saved workflows: a minor
  version before 1.0.0, a major after.
- Once it is on main, the Release workflow (`.github/workflows/release.yml`)
  tests, lints, builds and packs it, scans it as n8n does
  (`@n8n/scan-community-package`, on the sources, then on the unpacked
  tarball, which holds only `dist/`), installs it
  with only `n8n-workflow` and loads each node with `require()`
  (`scripts/smoke.mts`), then publishes it through npm's trusted
  publishing with provenance (`n8n-publish`, the only job holding npm's
  identity, which runs no code of the repository), and tags the GitHub
  release `peal-n8n-v<version>`, never the latest.

## The run in n8n

[`packages/peal-n8n-e2e`](../peal-n8n-e2e/AGENTS.md) runs the packed node
in a real n8n, against the server's local entry
(`bun nx run peal-n8n-e2e:e2e`).
