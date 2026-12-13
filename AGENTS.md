# Peal

Open-source social media scheduling platform. Work from the repository root.

- Licences: `AGPL-3.0-only` (root `LICENSE.md` and `NOTICE`) for everything but the integration packages, which carry their own `LICENSE` and `NOTICE`: `peal-contract`, `peal-sdk`, `peal-skills` and `peal-domain/shared` are `Apache-2.0`, `peal-n8n` is MIT (`LICENSE.md`). A permissive package never depends on an `AGPL-3.0-only` one, and a new package is `AGPL-3.0-only` unless the owner says otherwise (`scripts/repo-invariants.test.ts`); README's "Licensing" says the same for readers.
- Stack: Effect 4, Alchemy (`@alchemy.run/*`), distilled (`@distilled.cloud/*`), Effect UI + Vite 8 (`peal-web` — see `packages/peal-web/AGENTS.md`). Agent skill & plugin changes follow `packages/peal-skills/AGENTS.md`. Read vendored sources in `.repos/vendor/` rather than guessing (start with `.repos/vendor/effect/LLMS.md`, `.repos/vendor/effect/ai-docs/src/`, `.repos/vendor/effect/packages/ui/devtools/README.md`, and `.repos/vendor/alchemy/AGENTS.md`, plus `.agents/skills/effect/SKILL.md` keeping Peal's existing module export style rather than self-reexporting namespaces); never edit `.repos/`.
- Verify changes with `bun run check`, `bun run typecheck`, `bun run test`, and `bun run build` (unified `oxlint.config.ts` and `oxfmt.config.ts` govern Effect, Effect UI, and non-Effect packages; curated Effect & Effect UI coding traits from `devinjameson/effect-traits@b85cebc` live in `.agents/traits/`). Never add inline lint suppressions.
- Tests: ban pure change-detectors (literal Tailwind strings outside `design-tokens.ts`, engine-specific `Intl`/ICU formatting, static re-export identity checks, full HTML/DOM snapshots); log test-failure fixes in `.github/test-failure-log.md`; never delete authorization, privacy, migration, or concurrency tests.
- Contract changes must regenerate the SDK (`bun nx run peal-sdk:generate`).
- Document every new env var (except `peal-blog`) in `environment-variables.mdx`.
- Mutate servers only through stack code (`plan` before `deploy`); SSH is read-only; never print or commit secrets; resizing servers or adding paid resources requires owner approval.
- Public repo: synthetic data only; never name competitors anywhere.
- Sign what you write on GitHub: read `.github/CONTRIBUTING.md`, then end every pull request body, review, and pull request or issue comment with the agent's note from its "AI-assisted contributions" section, filled in and otherwise unchanged. Maintainers' agents too.
