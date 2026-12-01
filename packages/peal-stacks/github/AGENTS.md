# The GitHub stack

What Peal's GitHub organisation (`peal-social`) holds besides the main
repository's code, as an Alchemy stack on `@alchemy.run/github` with one
stage, `peal`:

- the Homebrew tap, `peal-social/homebrew-tap` (`HomebrewTap`), which
  holds the Scoop bucket too: public, its settings and topics; issues and
  pull requests go to the main repository;
- its rule `main: keep its history` (`HomebrewTapMain`): `main` is never
  force-pushed or deleted, and nothing asks for a pull request, because
  the tap's Update workflow pushes each release's formula and manifest
  with the repository's own token;
- the main repository's variable `CLI_NPM` (`CliNpm`), read by the release
  workflow's `cli-npm-build`, a job without an environment: `on` publishes
  the command line to npm (`packages/peal-cli/AGENTS.md`);
- the main repository's `release` environment (`Release`), where the
  release workflow's publishing jobs wait for the owner's approval, and
  which only `main` may deploy to.

What no provider holds stays a one-time step by hand, written here: npm's
packages, their trusted publishers and publishing access (Alchemy has no
npm provider, and npm asks for the owner's security key on each), and the
GHCR package's visibility (GitHub's API cannot change it).

The provider manages no file of a repository. The tap's files (formula,
manifest, scripts, workflows, README, licence) live in the tap itself, and
its Update workflow writes the formula and the manifest from each release.

- `alchemy.run.ts` is the stack; `src/Organisation.ts` its program, a
  function of the settings (`src/Settings.ts`, public: nothing here is
  secret). The stack refuses any stage but `peal`.
- The tap is `RemovalPolicy.protect()`: a plan that would delete or
  replace it fails before anything is applied. Its history is the
  release's record for Homebrew and Scoop users.
- Tests never reach GitHub: `test/Recording.ts` plans and applies the
  program with Alchemy's engine against recording providers, and
  `test/Organisation.test.ts` pins what it makes.

## Deploying

- **Credentials.** GitHub from the operator's `gh` session, handed to
  the run in `GITHUB_TOKEN` (`GITHUB_TOKEN="$(gh auth token)" bunx alchemy
  …`), which Alchemy's GitHub auth provider reads before any profile and
  never stores. Do not add GitHub to the Alchemy profile: its `gh-cli`
  method copies the token into the profile's file at the first run. The
  session needs `repo` and an owner's or admin's role in the organisation
  (rulesets). The state is in Cloudflare's encrypted store
  (`Cloudflare.state()`), as the other stacks', reached through the
  profile `peal`'s Cloudflare sign-in.
- **Commands**, from this folder, each with `--profile peal` and the
  token as above: `bunx alchemy plan --stage peal`, then `bunx alchemy
  deploy --stage peal` once the plan holds what you meant, then `bunx
  alchemy drift --stage peal`.
- `CLI_NPM` is `on` (`cliNpm` in the settings) since 2026-12-02:
  `@peal-social/cli` exists on npm with its trusted publisher
  (`release.yml`, environment `release`). Turn it `off` before a release
  if that ever stops being true, or the release's npm job fails.
