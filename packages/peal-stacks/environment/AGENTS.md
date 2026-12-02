# The Environment stack

One environment of Peal at Cloudflare, as an Alchemy stack with two
stages, `sandbox` and `production`: its tunnel, the host names that point
to it and its routes, its Access applications, the uptime server's service
token on the sandbox, its buckets in R2's EU jurisdiction with their
lifecycle, CORS and lock rules, a key per bucket, and the docs assistant's
Turnstile widget in production. It replaced the Pulumi project's
`environment` program (deleted on 2026-12-02).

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
- `sshTunnel` gives SSH a tunnel of its own (`SshTunnel`,
  `peal-<environment>-ssh`, remotely managed, one route to the host's
  sshd behind the `ssh` application) and its connector: `none` (a server
  reached on port 22), `standby` (made, the SSH name still on the main
  tunnel) or `serving` (the SSH name on it, left out of the main tunnel's
  routes). Production moves from `standby` to `serving` once its
  connector is healthy (`app/CUTOVER.md`, "SSH"). The sandbox went
  through both on 2026-12-01 and is `serving`. Its main tunnel routes the
  SSH name to 404 (the App stack's connector cannot reach the host's
  sshd), so its `standby` deploy reached the engine through the SSH name
  pointed at the address in the operator's SSH configuration; production's
  reaches it through its host's old connector.
- SSH's connector (`src/SshConnector.ts`, in `alchemy.run.ts` beside the
  program, as its tests record Cloudflare alone): cloudflared in a plain
  Docker container on the server's own network (`networkMode: host`, so
  the route's `ssh://127.0.0.1:22` is the host's sshd), `restart:
  always`, read-only, no capability, run from `sshTunnelToken`. This
  stack holds the token, so it runs it, over SSH to the server's engine
  (`ssh://ops@ssh.<domain>`, a Docker context of its own,
  `peal-<environment>-ssh-connector`): a plan and a deploy of a stage
  with the tunnel need that SSH, and `ops` in the `docker` group (the
  Servers stack's configuration). Never the App stack, whose deploy rides
  it. Its name carries a digest of its image and command: a new
  cloudflared release starts the new connector beside the old one, both
  on the tunnel at once, and Alchemy removes the old one last. That
  removal can cut the deploy's own SSH session when it rode the old
  connector: the deploy then ends on an error, and the next one, through
  the new connector, removes what is left and changes nothing else. Its
  image is the App stack's connector's release, pinned by the same digest
  (`test/SshConnector.test.ts`).
- The tunnels, their host names and the buckets are
  `RemovalPolicy.protect()`. R2 refuses to delete a bucket that holds
  objects anyway. Alchemy refuses a plan that deletes a protected
  resource, so a host name leaves in two changes: the first moves it to
  `retiredHostnames` (its record declared once more, unprotected, with no
  route or Access application behind it), the second, after that one is
  deployed to both stages, takes it out, and its deploy deletes the record.
  Grafana's names left that way (#631, then the change that emptied it).
- A bucket key is an account token: its id is the access key id, the
  SHA-256 of its value the secret access key. Cloudflare shows a token's
  value once, at its creation: a key made before this stack cannot be
  adopted, only made again.
- `cliHost` (production's `cli`) gives the command line's install host a
  Worker on its custom domain (`src/CliHost.ts`): `/install.sh` and
  `/install.ps1` redirect to the latest GitHub release's copy, `/` to the
  script for curl, Wget and PowerShell and to the docs for a browser. It
  holds no script, so what runs is always a released file; its module is
  tested as it is uploaded (`test/CliHost.test.ts`). Its zone's dynamic
  redirects belong to the Account stack, hence a Worker rather than a
  redirect rule.
- Tests never reach Cloudflare: they record the program with the Account
  stack's `Recording.ts`, and `test/sandbox-resources.ts` and
  `test/production-resources.ts` pin every resource each stage makes.
  Change a pin only with a change that stage is meant to take.

## Deploying

Both stages were adopted from Pulumi on 2026-11-30: Alchemy's state owns
their resources. Pulumi's state bucket still lists them until the owner
deletes it; nothing may ever apply it again.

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
  of the same names, which only the old release used. The App stack's
  stages use the new ones; the old tokens are deleted in the dashboard by
  hand, the owner's act.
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
