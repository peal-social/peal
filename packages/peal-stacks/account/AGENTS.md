# The Account stack

What Peal's whole Cloudflare account shares, as an Alchemy stack with one
stage, `peal`: the main zone's settings, rulesets and records, the
short-link zone with DNSSEC and its rewrite, Access's policies and the
one-time PIN, and Email Routing. It replaced the Pulumi project's
`account` program (deleted on 2026-12-02), resource for resource, with the
same names and settings at Cloudflare.

- `alchemy.run.ts` is the stack; `src/Account.ts` its program, a function
  of the settings (`src/Settings.ts`, public) and the secrets (read with
  `Config`: `PEAL_OWNER_EMAIL`, `PEAL_UPTIME_IPV4`, `PEAL_UPTIME_IPV6`),
  so the tests pass synthetic ones. The account id comes from the Alchemy
  profile that deploys, the main zone is looked up by name: neither id is
  written anywhere.
- `src/Stack.ts` is the typed handle the Environment stack reads the
  outputs through (`yield* Account.stage.peal`). An output it reads is
  part of the contract: change both stacks together.
- The stack refuses any stage but `peal`: another stage would adopt the
  account's resources a second time.
- What holds data or routes traffic is `RemovalPolicy.protect()`: a plan
  that would delete or replace it fails before anything is applied. A
  resource's logical id is what the state knows it by; rename one with
  `Alchemy.renamedFrom`, never by hand.
- A DNS record is written with `comment: ""`, as the records made before
  Alchemy have none.
- Tests never reach Cloudflare: `src/Recording.ts` plans and applies a
  program with Alchemy's engine against recording providers and a state in
  memory, and `test/account-resources.ts` pins every resource by type,
  logical id, props and removal policy. Change the pin only with a change
  the account is meant to take. A lookup there answers ids named after the
  type and the name it was asked for (`lookup-Zone-peal.link-zone-id`).

## Deploying

The stage `peal` was adopted from Pulumi on 2026-11-30: Alchemy's state
owns these resources. Pulumi's state bucket still lists them until the
owner deletes it; nothing may ever apply it again.

- **Profile.** Deploys sign in through the Alchemy profile `peal`:
  Cloudflare by OAuth, on the Peal account alone, with Account API Token
  Provisioning turned on at the consent page (the Environment stack mints
  the bucket keys with it). Connect it with
  `alchemy profile edit --profile peal --add Cloudflare` in a terminal of
  your own: OAuth is interactive only, and Alchemy refuses its prompts
  when it detects a coding agent's session. `alchemy profile show
  --profile peal` says whether it is connected; it refreshes by itself.
- **State.** `Cloudflare.state()`: the account's `alchemy-state-store`
  Worker, with its token and key in the account's Secrets Store,
  bootstrapped once (`alchemy state bootstrap --profile peal`). The state
  holds the secrets below in clear, encrypted at rest by the store.
- **Secrets.** `PEAL_OWNER_EMAIL`, `PEAL_UPTIME_IPV4` and
  `PEAL_UPTIME_IPV6` live in the owner's Proton Pass vault (item `Account
  stack · peal`), and reach a deploy through Varlock: `.env.schema`
  declares them and `.env.peal` holds their references, which its Proton
  Pass plugin resolves through the operator's `pass-cli` (`pass-cli login`
  first) into alchemy's environment alone: never a file in the
  repository. `varlock run` refuses to start when one does not resolve. `plan --detailed` prints them: filter its output
  before keeping it.
- **Commands**, from this folder, each through `ALCHEMY_STAGE=peal bunx
  varlock run --inject vars --` and with `--profile peal`: `alchemy plan`,
  then `alchemy deploy` once the plan holds what you meant, then `alchemy
  drift`, which exits 0 when Cloudflare matches the state:

  ```sh
  cd packages/peal-stacks/account
  ALCHEMY_STAGE=peal bunx varlock run --inject vars -- alchemy plan --profile peal
  ```

### Adopting what exists

A plan can adopt a resource only when its props are known as the plan is
made. A resource that reads the output of another adopted in the same
plan is planned as a creation instead, and some providers then create a
second one at the apply (an Access application does). Read the plan: any
`create` but the expected ones is a dependency like that, or a name or
value the code gets wrong.

The adoption of 2026-11-30 met it (peal.link's zone and what hangs off
it; in the Environment stack, the tunnel and its records, the uptime
token, its policy and the sandbox's application). For that one deploy,
the dependents read their parent through a lookup by name
(`Zone.Zone.lookup`, `Tunnel.Tunnel.lookup`, `Access.ServiceToken.lookup`,
`Access.Policy.lookup`), whose id the plan knows, while the parent stayed
declared; once the state held the parents, the code went back to their
outputs, as here. Do the same in a future adoption: the engine refuses a
lookup of a resource its stack manages, so a lookup cannot stay.
