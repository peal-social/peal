# peal-cli

The `peal` command over the domain models' member Apis. How it signs in and
what it prints are in
[`packages/peal-domain/README.md`](../peal-domain/README.md) ("The command
line").

- What a person or a script gets at a terminal is a list per model in
  `src/Peal.ts` (`<model>Commands`), typed against the model's Api; its
  comment says what is left out and why. What draws or seals a secret (an
  endpoint's secret, a provider's key) or needs a platform's sign-in in a
  browser stays with its HTTP route or the web app, never a command.
- Only member Apis. Never a staff or internal Api, and never the agent's
  (the web app's only). A person's own notifications are theirs:
  `notifications` acts as the signed-in person. The legal model's
  connections are read in person only (in one's own browser session),
  so `legal` is not a command: a key or a sign-in from a terminal is
  refused there.
- `out/help.txt` is generated (`bun nx run peal-cli:generate`): its test
  fails while it is stale, so a list's change regenerates it.
- Tokens from `peal login` are saved per server, mode 600, under
  `$PEAL_CONFIG_DIR`, `$XDG_CONFIG_HOME/peal` or `~/.config/peal`. Never
  print a token or a key, in output or an error.
- The tests that run the command against the whole server are the server's
  (`packages/peal-server/test/Cli.test.ts`).
- `bun nx run peal-cli:build` compiles this machine's executable to
  `dist/peal` (`scripts/build.ts`, which removes the `.bun-build` copy of
  Bun that compiling leaves); `--target <os>-<arch>` builds a release's
  (`targets` in the script). `peal --version` prints package.json's
  version (`src/Version.ts`).
- Released on its own, with its own version and `CHANGELOG.md`,
  independent of the app's, as executables on the GitHub release
  `peal-cli-v<version>`, the repository's latest, which the docs' install
  links follow. On a branch, `bun scripts/release.ts version peal-cli
  <patch|minor|major>` (from the root) bumps package.json and starts the
  changelog's entry: rewrite it for the command's users, then open the
  pull request. Once it is on main, the Release workflow
  (`.github/workflows/release.yml`) builds every executable, checks the
  native ones' `--version`, and publishes them with `SHA256SUMS` and a
  provenance attestation. A renamed or removed command or flag is a major
  version once 1.0.0 is out.
- Every other channel reads from that release, never from a branch:
  - `install/install.sh` (POSIX sh, shellcheck-clean) and
    `install/install.ps1` (PowerShell 7 and Windows PowerShell 5.1) are
    released beside the executables, in `SHA256SUMS` and the attestation;
    `cli.peal.social` (a Worker of the Environment stack, `CliHost.ts`)
    redirects to the latest release's. They check the checksum always and
    the attestation when `gh` is signed in, never use `sudo`, and never
    edit a shell profile. `install/install-test.sh` and
    `install/install-test.ps1` run them against a fixture release (CI's
    `installers` job on Linux, macOS and Windows) or, with
    `PEAL_INSTALL_TEST_RELEASE=1`, against the real one (the Release
    workflow's `cli-installers`). A change to them ships with the next
    release.
  - The container image `ghcr.io/peal-social/peal-cli` is the CLI image
    stack's (`packages/peal-stacks/cli-image`, on Alchemy): built from the
    release's own Linux executables, with no `RUN`, pushed by the Release
    workflow's `cli-image` and attested. No Dockerfile lives here.
  - npm: one package, `@peal-social/cli` (npm refuses the bare name
    `peal`, as too close to other packages'), the command line on Node.js:
    `scripts/npm.ts` bundles `src/node.ts` (the same command as
    `src/bin.ts`, on `@effect/platform-node`) with Bun into the package's
    `bin/peal.js`, Effect and the Apis inside, no dependency, for Node.js
    22.19 and later (`@effect/platform-node`'s floor). No JavaScript is
    written by hand, and nothing here may use Bun's own APIs outside
    `src/bin.ts`. `test/npm.test.ts` packs it, installs the tarball and runs
    `peal` on Node; `scripts/npm-smoke.sh` does the same in the Release
    workflow, on Node.js 22.19, before `cli-npm-publish` publishes it, once
    the repository variable `CLI_NPM` (the GitHub stack's) is `on`. The
    executables stay for the install scripts, Homebrew, Scoop and the
    image. The five `@peal-social/peal-<os>-<arch>` packages of an earlier
    design are deprecated on npm.
  - Homebrew and Scoop live in `peal-social/homebrew-tap`, which writes
    its formula and manifest from `SHA256SUMS` and tests them; the Release
    workflow starts its `update.yml` with a GitHub App's token limited to
    that repository's workflows.
