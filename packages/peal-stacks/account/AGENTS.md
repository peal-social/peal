# The Account stack

What Peal's whole Cloudflare account shares, as an Alchemy stack with one
stage, `peal`: the main zone's settings, rulesets and records, the
short-link zone with DNSSEC and its rewrite, Access's policies and the
one-time PIN, and Email Routing. It replaces the Pulumi project's
`account` program, resource for resource, with the same names and settings
at Cloudflare.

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
  the account is meant to take.
