# peal-site

Astro marketing & legal site. Rate-card pricing parity (`test/pricing.test.ts`), privacy retention parity (`test/privacy-retention.test.ts`), legal EN/FR & mediator checks (`test/legal-page.test.ts`), changelog parity (`test/changelog-entries.test.ts`), agent-skills mirror (`test/agent-skills.test.ts`), and no `dark:` are enforced by tests.

## Judgment

- Keep `.astro` files thin (TypeScript 7 limitation); move non-trivial logic into `.ts` modules using `kebab-case` filenames.
- Never import `.astro` files from `packages/peal-ui/src/lib/site/`.
- Use `draft: true` on legal pages only when the owner asks to hold a document back; never guess missing legal terms — omit and state clearly.
- Keep `public/.well-known/security.txt` `Expires:` current.
