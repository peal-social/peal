# Alchemy's AI packages, built here

`alchemy.run-ai.tgz` is `@alchemy.run/ai` and `alchemy.run-pi.tgz` is `@alchemy.run/pi` (the Pi harness), built from [Alchemy's sources](https://github.com/alchemy-run/alchemy). Alchemy's preview registry (pkg.alchemy.run) serves its other packages but not these two yet, and they are not on npm, so Peal builds them from the same commit as the Alchemy packages it installs.

Built from commit `0cd4236547bc6bd3e53e5a9285ed7a3107769f1a` of `alchemy-run/alchemy`. `manifest.json` names it too, with each tarball's sha256.

They are built and packed the way Alchemy's CI publishes a build: its `pnpm install`, each package's `build:package`, and its own `pkg pack` code, which links each dependency on another Alchemy package to the tarball pkg.alchemy.run serves for that commit. A package of the workspace depends on one by path (`"@alchemy.run/ai": "file:../../vendor/alchemy-ai/alchemy.run-ai.tgz"`, as `packages/peal-ai` does). `@alchemy.run/pi` names `@alchemy.run/ai` by its version, which no registry serves: the first package to install it also adds `"@alchemy.run/ai": "file:./vendor/alchemy-ai/alchemy.run-ai.tgz"` to the root `package.json`'s `overrides`.

Rebuild them, from a clone or from GitHub, at a commit (the one the workspace pins by default):

```sh
bun scripts/alchemy-ai-tarballs.ts --commit <sha> --source .local/alchemy
```

The daily update (`scripts/upstream-builds.ts`) rebuilds them whenever Alchemy's pins move. They go away once pkg.alchemy.run serves `@alchemy.run/ai` and `@alchemy.run/pi`: pin them then like the other Alchemy packages, and delete this folder and the script.

Alchemy is licensed under the Apache License 2.0 (`LICENSE`), Copyright 2026 Functionless Corp., with the notices in `NOTICE` and `THIRD_PARTY_LICENSES.md`. Each tarball carries the licence too.
