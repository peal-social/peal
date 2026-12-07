# Peal

Open-source social media scheduling platform (Apache-2.0; `peal-n8n` is MIT). Work from the repository root.

- Stack: Effect 4, Alchemy (`@alchemy.run/*`), distilled (`@distilled.cloud/*`), Effect UI + Vite 8 (`peal-web` — see `packages/peal-web/AGENTS.md`). Agent skill & plugin changes follow `packages/peal-skills/AGENTS.md`. Read vendored sources in `.repos/vendor/` rather than guessing; never edit `.repos/`.
- Verify changes with `bun run check`, `bun run typecheck`, `bun run test`, and `bun run build` (`oxlint.effect.config.ts` governs Effect packages including `peal-web`, `peal-server`, and `peal-stacks`). Never add inline lint suppressions.
- Tests: ban pure change-detectors (literal Tailwind strings outside `design-tokens.ts`, engine-specific `Intl`/ICU formatting, static re-export identity checks, full HTML/DOM snapshots); log test-failure fixes in `.github/test-failure-log.md`; never delete authorization, privacy, migration, or concurrency tests.
- Contract changes must regenerate the SDK (`bun nx run peal-sdk:generate`).
- Document every new env var (except `peal-blog`) in `environment-variables.mdx`.
- Mutate servers only through stack code (`plan` before `deploy`); SSH is read-only; never print or commit secrets; resizing servers or adding paid resources requires owner approval.
- Public repo: synthetic data only; never name competitors anywhere.
