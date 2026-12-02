---
title: "Varlock reads the stacks' settings from Proton Pass; the server keeps its own Config"
author: Maxime
date: 2026-12-02
branch: infra/varlock-proton-pass
cost: { minutes: 1, tokens: 1777 }
id: l-4949c97b
scope: repo
status: active
src: agent
touches:
  - packages/peal-stacks/telemetry/.env.schema
  - packages/peal-stacks/app/.env.schema
  - packages/peal-server/.env.schema
  - packages/peal-stacks/app/scripts/production.sh
---

## Decided

The owner chose (2026-12-02) to use Varlock with its Proton Pass plugin wherever a command reads settings from Proton Pass: the stacks' deploys and the server's local entry, opt-in. Varlock's Effect plugin generates a program's Config only where that Config is a handful of plain reads, as in the Telemetry stack. The two plugins combine in one schema: one fetches the values, the other generates code from the same items.

The server keeps its hand-written Effect Config. It has about 110 reads across about 50 files, each with its own Schema, default and docs, and a generated module would lose them for little gain.

## Tried and ruled out

- Replacing the server's Config with the generated module: offered, declined, for the reason above.
- Keeping `pass-cli run --env-file <file>.pass.env`: it gives a command every reference in the file and fails when any one of them is missing. Varlock's `--filter` gives each command only its own settings and removes the rest from its environment.
- Making Varlock the default for `peal-server:dev`: contributors without Proton would gain nothing, so it's a separate `dev:proton` target.

## Watch out

- `varlock run` passes a `__VARLOCK_ENV` blob of every resolved value to the child unless `--inject vars` is given. Alchemy starts image builds and other processes, so always pass it.
- The generated Effect file is not committed. `varlock codegen` writes it and resolves nothing, so CI needs no Proton.
- Varlock sends usage telemetry by default, including a hash of the repository's name. `.varlock/config.json` at the root turns it off.
- `forEnv()` throws when the environment flag is unset, so `@required=forEnv(...)` breaks a schema loaded without `ALCHEMY_STAGE`. Write `@required=or(eq($ALCHEMY_STAGE, sandbox), eq($ALCHEMY_STAGE, production))`.
- An app's client id is short, and redacting it would mask unrelated text that happens to match, so the app ids are `@public` and only their secrets are sensitive.
- With Effect 4, an empty string counts as missing in the generated Config, so an optional setting set to "" reads as none.

In the code:
- `ALCHEMY_STAGE` is the `@currentEnv` flag in the stacks' schemas, and Alchemy reads it too.
- App stack tags: the deploy runs `--filter '!#release,!#smoke'`, the release `#release`, the smoke test `#smoke,PEAL_S3_*`.
- Telemetry: `@generateEffectConfig(path=./src/Env.generated.ts, effectVersion=4, filter=#program)`. `nx run peal-stacks-telemetry:typegen` writes the file.
- The Servers stack resolves one setting from the App stack's files: `varlock run --path ../app/ --filter PEAL_ADMIN_SSH_PUBLIC_KEYS`.
