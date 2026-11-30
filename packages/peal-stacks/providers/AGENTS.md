# Providers

`peal-stacks-providers`: Alchemy providers of Peal's own, for the outside
services that have an Effect SDK in `@distilled.cloud` and no package in
Alchemy. Each service is a folder laid out as Alchemy lays out a provider
package (`src/<Service>/<Resource>.ts`, the resource's contract and its
provider in one file, documented in JSDoc; `Providers.ts` with the
`ProviderCollection` and `providers()`; `AuthProvider.ts`, `Credentials.ts`
and `Contributions.ts` where a profile holds the key):

| Service | Resources | SDK |
| --- | --- | --- |
| `Grafana` | `DataSource` | `@distilled.cloud/grafana` |
| `PostHog` | `ProjectSettings` | `@distilled.cloud/posthog` |
| `Resend` | `Domain`, `ApiKey` | `@distilled.cloud/resend` |

One package rather than one per service, as Alchemy has: Alchemy's
providers are published, one install each, while these are private, small,
deploy-time only, and share their tests' engine; each service keeps its own
`providers()` and contributions, so a folder can become a package of its
own unchanged.

## Rules

- Every call goes through the service's SDK, and a resource handles only
  the SDK's typed errors (`catchTag`). Where the SDK lacks an operation,
  the resource does without it and says so in its JSDoc; it never calls the
  API by hand.
- A reconciler observes, ensures, then syncs only what drifted, and works
  from no state (adoption), from state, and after a cut-short run; delete is
  idempotent. Ownership is a marker where the API has nowhere else to keep
  one (a Grafana data source's `jsonData.alchemyOwner`), or `Unowned` for
  anything found by name without state (a Resend domain).
- Grafana's resources take the instance in their props
  (`GrafanaConnection`): the Grafana is the stack's own, its address and
  password outputs of the same deploy. PostHog's and Resend's take their
  key from the Alchemy profile that deploys (`alchemy profile edit --add
  PostHog`, `--add Resend`) or from `POSTHOG_API_KEY` / `RESEND_API_KEY`
  in CI.
- PostHog and Resend are Peal's real accounts: tests never reach them.
  `test/Engine.ts` runs Alchemy's plan and apply, with an in-memory state,
  against the providers and a fake of the service's API on a local port
  (`test/FakeApi.ts`). `test/Grafana.live.test.ts` runs a real Grafana
  container (`PEAL_LIVE_GRAFANA=1`, through the machine's heavy-work lock).
