---
title: Wire runner-used Deferred slot fills into fills rather than clients
author: Maxime
date: 2026-12-06
branch: fix/runner-fill-media-files
id: l-969a47b4
scope: repo
status: active
src: agent
touches:
  - packages/peal-server/src/PealLive.ts
  - packages/peal-server/src/Docker/Peal.ts
  - packages/peal-server/src/Platforms/MediaFiles.ts
---

## Decided
- Any Deferred/port fill that hosted models or adapters await during execution must live in `fills` (or the model's own host layer included in `models`), never only in `clients`.
- `fills` is merged into both `models` and `clients`, so moving `fillMediaFiles` into `fills` wires `MediaClientSlot` in Docker runners and API processes alike.

## Watch out
- In-memory tests and `bun run dev` build `models` and `clients` together, which hides fills mistakenly placed only in `clients`.
- Docker splits `RunnerProcess` (`RunnerHost.models` + `RunnerHost.jobs`, no `clients`) from `ApiHost` (`ApiHost.clients`), so any Deferred slot filled only in `clients` deadlocks silently on `Deferred.await` in production runners (as happened on every media publish when `fillMediaFiles` lived in `clients`).

## In the code
- `packages/peal-server/src/PealLive.ts` (`fills`, `clients`, `models`): `fillMediaFiles.pipe(Layer.provide(Layer.mergeAll(mediaClient, shared)))` lives in `fills`.
- `packages/peal-server/src/Docker/Peal.ts` (`RunnerProcess`): builds only `RunnerHost.models` and `RunnerHost.jobs`.
- `packages/peal-server/src/Platforms/MediaFiles.ts` (`MediaFilesSlot`, `MediaClientSlot`, `fillMediaFiles`): `MediaFiles.deliver` awaits `MediaClientSlot`.
- `packages/peal-server/test/RunnerMediaFiles.test.ts`: regression test building `models` + `jobs` without `clients`.
