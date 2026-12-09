# Peal Stacks

Infrastructure-as-code stacks built with Alchemy (`@alchemy.run/*`) and Effect 4.

## Layout

Every package under `packages/peal-stacks/` lives at a uniform 2-level depth grouped by lifecycle and state backend:

- `global/` — singleton org stacks (`--stage peal`, `Cloudflare.state()`): `account`, `github`, `uptime`, `workspace`.
- `stages/` — per-environment cloud stacks (`--stage sandbox|production`, `Cloudflare.state()`): `servers`, `environment`, `telemetry`, `sites`, `app`.
- `tooling/` — non-cloud Docker stacks (`.alchemy/` local state): `dev`, `app-images`, `cli-image`.
- `lib/` — shared libraries (no `alchemy.run.ts`): `providers`, `topology`.

## Rules

- **Plan before deploy.** Never mutate live infrastructure without reviewing `alchemy plan` first. Use `sh packages/peal-stacks/scripts/stack.sh <group/stack> <stage> plan` for a single stack, or `bun scripts/stacks-plan.ts` across all live stack-stages on structural refactors.
- **State identity.** `Cloudflare.state()` keys state by `(stackName, stage, fqn)`. Never rename a live stack's `Alchemy.Stack(...)` name or a resource's logical ID unless intentionally migrating state.
- **Protected resources.** Data-bearing and traffic-routing resources use `RemovalPolicy.protect()`. Follow the documented two-deploy unprotect flow (`retiredHostnames`) or three-step retain → drop → adopt flow (`RemovalPolicy.retain()` → `AdoptPolicy.adopt()`) before moving or replacing a protected resource.
- **Secrets from Proton Pass.** Never print, log, or commit secrets. A stack lists Alchemy's Proton Pass provider (`@alchemy.run/proton-pass`) in its `secrets`, which reads them through `pass-cli` into the stack's config and nowhere else: `global/account` loads the fields of its stage's item (`ProtonPass.Item`), and every other stack names its `pass://` references by variable in its `src/Secrets.ts` (`ProtonPass.SecretReferences`), beside its plain settings. List it after `Alchemy.Secrets.DotEnv()`, so a file left on a machine never wins over the vault, and before `Alchemy.Secrets.ProcessEnv()`. A command that is not alchemy's (the App stack's release, smoke test and deploy marker) gets its own references in its environment alone, through `pass-cli run`. Run `pass-cli login` first; a stage with no references (a developer's own) needs neither.
- **Server mutations.** Mutate servers only through stack code. SSH is read-only. Resizing servers or adding paid resources requires owner approval.
- **Verification.** Verify changes with `bun run check`, `bun run typecheck`, `bun run test`, and `bun run build`. Never add inline lint suppressions.
