---
title: "Parallelize CI jobs, Node Vitest proofs, sparse checkouts, and BuildKit cache"
author: Maxime
date: 2026-12-18
branch: t3/51687e06
id: l-c21cc303
scope: repo
status: active
replaces: l-b222a7a2
src: agent
touches:
  - ".github/workflows/app-images.yml"
  - ".github/workflows/ci.yml"
  - ".github/workflows/fern-sdks.yml"
  - ".github/workflows/pr-artifacts.yml"
  - ".github/workflows/release.yml"
  - ".github/workflows/subtrees.yml"
  - Dockerfile
  - bun.lock
  - package.json
  - packages/app/package.json
---

## Decided
- Run Linux CI jobs on GitHub-hosted `ubuntu-24.04-arm` (4 vCPU / 16 GB) using cone-mode `sparse-checkout` + `filter: blob:none` to exclude `.repos/` (40,871 vendored files / 987 MB) and `.trail/` (14 MB), dropping every job's checkout from 9-16s to ~1s.
- Pin `actions/setup-node` to `node-version: 26` (matching the pre-cached Node 26.15.0 in `/opt/hostedtoolcache`) instead of stale patch `26.14.0`, turning an 8s download into an instant toolcache hit.
- Split the 10 `@alchemy.run/domain/Prove` Z3 SMT proofs out of `packages/domain/test/Phase{1,2}.prove.test.ts` into 10 files under `packages/domain/prove/*.prove.test.ts` executed by `vitest run --dir prove` under Node.js (V8 WASM is 1.35x-2.4x faster than Bun's JSC WASM on Z3) with full multi-core process parallelism and Vite+ `node_modules/.vite/task-cache` caching (`bun run test:prove`). Keeps `packages/domain/test` at ~350ms so `bun run test:unit` no longer blocks downstream workspace tests.
- Split `.github/workflows/ci.yml` into parallel `workflows`, `verify`, `unit-and-tear`, `prove`, `postgres-persistence`, and `docker-build` jobs, and fold automatic PR artifact publishing into `ci.yml`'s `pr-artifacts` job reading `needs.*` outcomes directly (eliminating `.github/workflows/pr-artifacts.yml`'s 166s duplicate CI run on PRs).
- Use `postgres:18-alpine` with `POSTGRES_INITDB_ARGS: --nosync`, `--tmpfs /var/lib/postgresql`, and `--health-interval=1s` for `postgres-persistence`, plus `--filter @peal/e2e --ignore-scripts`.
- Structure root `Dockerfile` on a single `oven/bun:1.4.5-slim` base with manifest-only `deps` (`bun install --frozen-lockfile --ignore-scripts`) feeding parallel `app-builder` (Vite-only build, no `tsrs`) and `prod-deps` (reusing `/root/.bun/install/cache` on the same overlayfs, no cross-stage cache COPY), plus GHCR BuildKit registry caching (`buildcache-arm64`/`buildcache-amd64`) in `app-images.yml` and read-only `--cache-from` in `ci.yml` `docker-build`.
- Order `tsrs --noEmit --fast -p tsconfig.json` before `vite build`/`bun build`/`astro build` in `packages/{app,cli,site}/package.json` so `bun run build` gets a 100% `vp` cache hit on `tsrs` right after `bun run typecheck`.

## Tried and ruled out
- Marking `Authorization.ts`'s `hasScopeForCredential` as `opaque` in `Prove.report`: triggered CEGAR counterexample-refinement loops in `Check.solve` when concrete actor scope checks disagreed with free uninterpreted booleans, hanging proofs instead of speeding them up.
- Running `packages/domain/prove/*.prove.test.ts` via `vp test`: `vite-plus@1.9.0` bundles its own `vitest@5.1.2` separately from `@effect/vitest`'s peer `"vitest"`, failing with `Cannot read properties of undefined (reading 'config')`; pinning `"vitest": "5.1.2"` in `packages/domain` `devDependencies` and invoking `vitest run --dir prove` works cleanly under Node 26.
- Using BuildKit `--mount=type=cache,target=/root/.bun/install/cache` with `--no-frozen-lockfile` inside `Dockerfile`: cross-mount `EXDEV` broke Bun hardlinks and `--no-frozen-lockfile` triggered full npm resolution (57s); inheriting `/root/.bun/install/cache` from `FROM deps AS prod-deps` on the same overlayfs kept `--frozen-lockfile` fast and preserved the exact ~577 MB image size.
- Using `bun install --frozen-lockfile --filter @peal/server --production` directly for Docker `prod-deps`: Bun's workspace install still populated non-server transitive packages (`1.3G`); restricting root `workspaces` to the 4 server runtime packages inside `prod-deps` keeps the final image at ~577 MB.

## Watch out
- Always keep `actions/cache/save` gated on `github.ref == 'refs/heads/main'` and `no-cache: true` on `oven-sh/setup-bun` to satisfy `zizmor`'s `cache-poisoning` rule.
- In `ci.yml` `docker-build`, keep `docker/login-action` and `--cache-from type=registry,...` gated on same-repo runs (`github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository`) and run `docker buildx create --use` so external fork PRs never fail with GHCR 401 and BuildKit supports registry cache import.

In the code:
- `.github/workflows/ci.yml`, `.github/workflows/pr-artifacts.yml`, `.github/workflows/app-images.yml`, `.github/workflows/fern-sdks.yml`, `.github/workflows/release.yml`, `.github/workflows/subtrees.yml`
- `Dockerfile`, `package.json`, `packages/domain/package.json`, `packages/domain/tsconfig.json`, `packages/domain/prove/*.prove.test.ts`
- `packages/{app,cli,site}/package.json`, `scripts/local-pre-push.ts`
