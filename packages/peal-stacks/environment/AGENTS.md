# The Environment stack

One environment of Peal at Cloudflare, as an Alchemy stack with two
stages, `sandbox` and `production`: its tunnel, the host names that point
to it and its routes, its Access applications, the uptime server's service
token on the sandbox, its buckets in R2's EU jurisdiction with their
lifecycle, CORS and lock rules, a key per bucket, and the docs assistant's
Turnstile widget in production. It replaces the Pulumi project's
`environment` program.

- The stages differ by their settings alone (`src/Settings.ts`): add a
  setting rather than a branch on the stage's name. The stack refuses any
  other stage.
- It reads the Account stack's `peal` stage through its typed handle, so
  the Account stack deploys first.
- `src/Routes.ts` is the one list of the paths Access treats apart and of
  the tunnel's routes: an Access application's paths and the tunnel's
  patterns come from the same entries, and `ingressRules` builds the
  tunnel's configuration (`Cloudflare.Tunnel.Configuration`) with the
  audience tags of the applications declared beside it. A path added for
  an outside service goes there, with a case in `test/Routes.test.ts`.
- `tunnelIngress` says where the connector reads its routes: `local` while
  the server's connector still runs from the Ansible project's file, then
  `remote`, once it runs from the token alone. The tunnel itself is
  declared remotely managed from the start, so switching never replaces
  it.
- The tunnel, its host names and the buckets are
  `RemovalPolicy.protect()`. R2 refuses to delete a bucket that holds
  objects anyway.
- A bucket key is an account token: its id is the access key id, the
  SHA-256 of its value the secret access key. Cloudflare shows a token's
  value once, at its creation: a key made before this stack cannot be
  adopted, only made again.
- Tests never reach Cloudflare: they record the program with the Account
  stack's `Recording.ts`, and `test/sandbox-resources.ts` and
  `test/production-resources.ts` pin every resource each stage makes.
  Change a pin only with a change that stage is meant to take.

## Deploying

Both stages were adopted from Pulumi on 2026-11-30: Alchemy's state owns
their resources now, and Pulumi's `sandbox` and `production` stacks still
list them (left in place, never `up` again).

- **Profile and state** are the Account stack's (its guide,
  "Deploying"): the Alchemy profile `peal` and the account's
  `alchemy-state-store`. This stack reads no secret of its own; it reads
  the Account stack's `peal` stage from the state.
- **Commands**, from this folder, each with `--profile peal`:
  `bunx alchemy plan --stage sandbox` (or `production`), then
  `bunx alchemy deploy --stage …`, then `bunx alchemy drift --stage …`.
  An adoption plan that shows dependents as creations: the Account
  stack's guide, "Adopting what exists".
- **Outputs.** `deploy` prints the stack's outputs, the tunnel's token
  and the bucket keys among them, some in clear: send its output to a file
  you keep out of the repository, or cut those lines. Read them back with
  `bunx alchemy state read Environment/<stage>/output --profile peal`.
- **Bucket keys.** The adoption minted new keys, the account tokens named
  `peal-<environment>-<bucket>-key` issued on 2026-11-30, beside Pulumi's
  of the same names, which the servers still use. The servers move to the
  new ones through the Ansible project's vault; the old tokens are deleted
  in the dashboard only after that.
- **Drift on the tunnel.** `drift` reports `Tunnel` as an update, and
  exits 2, until the tunnel is migrated to remote configuration: the code
  declares `configSrc: "cloudflare"`, its target, and Cloudflare still
  says `local`. The reconcile writes no configuration while `tunnelIngress`
  is `local` (it has no routes to write), so the connector is untouched.
  Read the rest of the report: any other resource it names is real drift.
  Do not repair the tunnel's: the repair cannot change `configSrc`. The
  sandbox's tunnel has been remote-managed since 2026-11-30, and its
  `drift` is clean.
- **Rotating a tunnel's secret.** The `Tunnel` resource's `tunnelSecret`
  replaces the tunnel (a new id, so new DNS targets), which protection
  refuses: rotate it in place at Cloudflare instead
  (`cf tunnels edit <id> --tunnel-secret "$(openssl rand -base64 32)"`),
  then run a **plain** `alchemy deploy --stage <stage> --force` with no
  `--include`. The tunnel's reconcile reads the new token from
  Cloudflare, but the stack's output, which the App stack reads, is
  written only by a deploy of the whole stack: a `--force --include
  Tunnel` refreshes the resource and leaves the output's old token, and
  the connector then fails with "Invalid tunnel secret" (2026-11-30).
  Compare the digests of `cf tunnels token get <id>` and of the
  output's `tunnelToken` (`alchemy state read …/output --reveal`, piped
  to a hash, never printed) before deploying the App stack.
