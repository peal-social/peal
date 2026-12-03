# Stacks

Peal's infrastructure and local-service stacks, one Nx project per folder (`peal-stacks-<name>`). Read the sub-guide of any stack you touch:

| Folder        | Nx project                | Stages                                      | State              | Notes / Guide                                                                           |
| ------------- | ------------------------- | ------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------- |
| `account`     | `peal-stacks-account`     | `peal`                                      | Cloudflare         | Deploy first — [`account/AGENTS.md`](account/AGENTS.md)                                 |
| `environment` | `peal-stacks-environment` | `sandbox`, `production`                     | Cloudflare         | After `account` — [`environment/AGENTS.md`](environment/AGENTS.md)                      |
| `servers`     | `peal-stacks-servers`     | `sandbox`, `production`                     | Cloudflare         | After `environment` (SSH tunnel) — [`servers/AGENTS.md`](servers/AGENTS.md)             |
| `telemetry`   | `peal-stacks-telemetry`   | `sandbox`, `production`                     | Cloudflare         | Before `app` — [`telemetry/AGENTS.md`](telemetry/AGENTS.md)                             |
| `app`         | `peal-stacks-app`         | local, `sandbox`, `production`, `self-host` | local / Cloudflare | After `environment`, `servers`, `telemetry` — [`app/AGENTS.md`](app/AGENTS.md)          |
| `uptime`      | `peal-stacks-uptime`      | `peal`                                      | Cloudflare         | After `servers:sandbox`, `environment:sandbox` — [`uptime/AGENTS.md`](uptime/AGENTS.md) |
| `github`      | `peal-stacks-github`      | `peal`                                      | Cloudflare         | Org repo/tap/vars (notes below)                                                         |
| `cli-image`   | `peal-stacks-cli-image`   | `release`                                   | local              | GHCR multi-arch CLI image (notes below)                                                 |
| `dev`         | `peal-stacks-dev`         | `local`                                     | local              | Local dev services (notes below)                                                        |
| `providers`   | `peal-stacks-providers`   | —                                           | —                  | Custom PostHog/Resend providers — [`providers/AGENTS.md`](providers/AGENTS.md)          |

## Shared rules

- **Layout:** A new stack or tool gets its own folder and Nx project (`peal-stacks-<name>`), never a subfolder of another project.
- **Providers:** Use `alchemy` and `@alchemy.run/*` first; use `@distilled.cloud/*` only where no `@alchemy.run/*` package exists (enforced by `oxlint.effect.config.ts`).
- **Profile & state:** Cloud/server stacks use Alchemy profile `peal` and `Cloudflare.state()` (`alchemy-state-store` Worker). Connect Cloudflare via `alchemy profile edit --profile peal --add Cloudflare` in your own terminal with Account API Token Provisioning enabled — OAuth is interactive only and fails in coding-agent sessions.
- **Secrets & Varlock:** Never print, commit, or write secrets to files; never use `pass-cli run`. Stacks reading Proton Pass use Varlock and its Proton Pass plugin (`pass-cli login` first; `.varlock/config.json` disables Varlock telemetry):
  - `.env.schema` declares each setting (sensitive by default); `.env.<stage>` holds plain values or `protonPass("pass://Peal/<item>/<field>")`; `ALCHEMY_STAGE` selects the stage for both Varlock and Alchemy.
  - Run commands with `varlock run --inject vars --` (prevents `__VARLOCK_ENV` from leaking to child processes) and `--filter` by tag when a command only needs a subset. Inspect resolved values redacted with `ALCHEMY_STAGE=<stage> bunx varlock load --agent`.
  - Programs reading settings via Effect `Config` generate them with Varlock's Effect plugin (`@generateEffectConfig`).
- **Safety & testing:** Always `plan` before `deploy` (and `drift` where supported). Guard stateful or traffic-serving resources with `RemovalPolicy.protect()`, and rename logical IDs with `Alchemy.renamedFrom` (never by hand). Tests run against recording providers or local fakes with in-memory state — never live APIs.

## Compact stack notes

### `cli-image` (`peal-stacks-cli-image`)

- Builds `ghcr.io/peal-social/peal-cli` (`linux/amd64`, `linux/arm64`) from release executables verified against `SHA256SUMS` with no `RUN` steps (no emulation). Multi-arch builds require Docker's containerd image store.
- Uses `localState()` per release run (nothing to destroy). Omitting `GITHUB_ACTOR`/`GITHUB_TOKEN` runs a local dry-run without pushing.
- GHCR package visibility (public) and repository link are manual — GitHub's API cannot set them.

### `dev` (`peal-stacks-dev`)

- `bun nx run peal-stacks-dev:up` / `:down` manages Postgres (`15432`), SeaweedFS (`18333`/`18888`), Mailpit (`11025`/`18025`), and stripe-mock (`12111`) on `127.0.0.1` with synthetic credentials (`.alchemy/` state).
- Uses fixed `peal-dev-*` container/volume names (one stack per machine). `down` retains volumes (`RemovalPolicy.retain`); wipe data with `docker volume rm peal-dev-postgres peal-dev-seaweedfs peal-dev-mailpit`.
- Keep Postgres `max_connections=400` (concurrent test runs) and Mailpit `MP_SMTP_DISABLE_RDNS` (otherwise SMTP greetings stall ~10s).
- Never use `type: image` mounts (Docker drops them across daemon restarts). Bump pinned `devImages` digests in `src/Settings.ts` by hand — `app` imports them for local stages.

### `github` (`peal-stacks-github`)

- Stage `peal` only (refuses others). Manages `peal-social/homebrew-tap` (`HomebrewTap`, protected with `RemovalPolicy.protect()`), its `main` ruleset, main repo variable `CLI_NPM`, and `release` environment.
- Pass `GITHUB_TOKEN="$(gh auth token)"` to `alchemy plan|deploy|drift --stage peal --profile peal`. Never add GitHub to the Alchemy profile (`gh-cli` copies the token into the profile file).
- Flip `CLI_NPM` (`cliNpm` in `src/Settings.ts`) to `off` before a release if `@peal-social/cli`'s npm trusted publisher is ever removed.
