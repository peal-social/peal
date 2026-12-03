# The Account stack

`peal-stacks-account`: Peal's shared Cloudflare account resources (main zone settings/rulesets/records, `peal.link` with DNSSEC and rewrite, Access policies/OTP, Email Routing).

- **Stage guard:** Refuses any stage except `peal` (a second stage would re-adopt account resources).
- **Inputs & contract:** `src/Account.ts` takes public `src/Settings.ts` and `Config` secrets (`PEAL_OWNER_EMAIL`, `PEAL_UPTIME_IPV4`, `PEAL_UPTIME_IPV6` from Proton Pass `Account stack · peal` via `.env.peal`). Account ID comes from profile `peal`; main zone is looked up by name. `src/Stack.ts` (`Account.stage.peal`) is the typed contract read by `environment` — change both stacks together.
- **DNS records:** Always set `comment: ""` so pre-Alchemy records match without drift.
- **Secrets in output:** `alchemy plan --detailed` prints secret values in clear — filter output before saving or sharing.
- **Tests:** `src/Recording.ts` + `test/account-resources.ts` pin every resource (lookups return `lookup-<Type>-<name>-…`); update pins only with intended changes.
- **Same-plan adoption trap:** A dependent reading an output of a parent adopted in the same plan is planned as `create`, and some providers (e.g., Access applications) create duplicates on apply. During adoption, temporarily read the parent via `.lookup` by name (`Zone.lookup`, `Tunnel.lookup`, `Access.ServiceToken.lookup`, `Access.Policy.lookup`), deploy once so state records the parent, then switch back to its output (the engine refuses a lookup of a stack-managed resource).

## Deploying

```sh
cd packages/peal-stacks/account
ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy plan --profile peal
ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy deploy --profile peal
ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy drift --profile peal
```
