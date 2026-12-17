# `@peal-social/cli`

Official Node.js / Bun CLI for **Peal** — open-source social media scheduling across 8 networks and safety-first Meta/Google Ads control plane.

Every command, flag, `--json` payload, and read view is generated directly from `@peal/domain` via `@alchemy.run/domain/Cli`.

## Install

```sh
npm install -g @peal-social/cli
```

## Quickstart

```sh
export PEAL_API_KEY="peal_sk_..."
# Optional: override the API origin for self-hosted deployments (defaults to https://api.peal.social)
export PEAL_API_URL="https://api.peal.social"
# Optional: target a specific workspace when using a user token
export PEAL_WORKSPACE_ID="ws_..."

peal --help
peal workspace-connections get --key ws_...
peal workspace-posts get --key ws_...
peal workspace-ads get --key ws_...
```

## Documentation & License

- Docs & API reference: <https://peal.social/docs/sdk-and-api>
- License: `AGPL-3.0-only` (see [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE))
