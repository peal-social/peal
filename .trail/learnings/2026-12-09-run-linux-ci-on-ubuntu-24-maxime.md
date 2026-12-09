---
title: Run Linux CI on ubuntu-24.04-arm with SquashFS node_modules cache
author: Maxime
date: 2026-12-09
branch: t3/github-runners-boat-dev
id: l-b222a7a2
scope: repo
status: active
src: agent
touches:
  - ".github/actions/setup/action.yml"
  - ".github/workflows/ci.yml"
  - ".github/workflows/nx-cache.yml"
---

## Decided

- Run Linux CI and cache-seeding jobs on GitHub-hosted `ubuntu-24.04-arm` (free 4 vCPU / 16 GB Azure Cobalt 100 on public repos) instead of x64 `ubuntu-latest`, cutting cold `typecheck (web)` from 74s to 46s (-38%) and `lint (effect-web)` from 73s to 43s (-41%).
- Pack root `node_modules` (including `effect-tsgo` patches and the pinned `bun-canary` binary under `node_modules/.cache/bun-canary/`) into a single zstd SquashFS image (`~/.cache/nm-sqsh/nm.sqsh`, key `nm-sqsh-v2-...`) mounted via read-only SquashFS + writable OverlayFS, alongside a non-dereferenced `ws-nm.tar` built with `find packages -maxdepth 4 -type d -name node_modules -prune`. Cuts average `setup` time from 35s to 16s (-54%), removes the separate `bun-canary` cache restore, and drops total Linux runner-minutes from 48.6 to 37.7 (-22%).
- Shard `test-prove` from 3 to 5 shards so `Period.return.prove.test.ts` and `Ceiling.prove.test.ts` run isolated on dedicated 4-core runners.
- Overlap `n8nio/n8n` Docker image pull with `./.github/actions/setup` in `ci.yml`, and build `app-images.yml` natively in parallel on `ubuntu-latest` (`linux/amd64`) + `ubuntu-24.04-arm` (`linux/arm64`) merged with `docker buildx imagetools create` (no QEMU, keeping `no-cache: true` for `zizmor`'s `cache-poisoning` rule).
- Scope `playwright-cache` keys by `${{ runner.arch }}` and select arch-appropriate SHA-256-pinned downloads for Bun canary, `actionlint`, and `zizmor`. Retry cold `bun install` once on cache miss to survive transient `node-gyp` `nodejs.org:443` connect timeouts when many shards miss simultaneously.

## Tried and ruled out

- Restoring `~/.bun/install/cache` + `bun install --frozen-lockfile --prefer-offline`: took 38s total (20s cache restore + 18s install), slower than the old `nm-v2` tarball (35s).
- Cold `bun install --frozen-lockfile`: took 32s (x64) / 53s (ARM64) and adds npm registry dependency to every job.
- Packing workspace `node_modules` via shell globs (`packages/*/*/*/node_modules`): traverses symlinked workspace packages inside `packages/*/node_modules/<pkg>/node_modules`, causing `tar -xf` extraction failures (`Not a directory`). Always use `find packages -maxdepth 4 -type d -name node_modules -prune`.

## Watch out

- Never drop `${{ runner.arch }}` from binary cache keys (`nm-sqsh-v1`, `bun-canary`, `ci-tools`, `ffprobe`, `playwright`); mixing x64 and ARM64 binaries breaks jobs silently or at exec time.
