# peal-docs

Blume documentation site (EN in `docs/`, FR in `docs/fr/`). Strict validation, French typography, EN/FR file parity, `theme.css` variable-only palette, code-sample accuracy, redirects, and OpenAPI `externalDocs` links are enforced by `bun nx run peal-docs:test`.

## Authoring judgment

- Read [`WRITING.md`](WRITING.md) before writing or editing docs. Keep one task per page and a concise one-sentence description.
- **`<CodeGroup>` tab order:** Always put `TypeScript` first, then `curl`, then `CLI`, then `MCP` (`ts TypeScript`, `bash curl`, `sh CLI`, `json MCP (<tool>)`).
- Keep prices and platform limits sourced from `pricing-variables.ts` and `platform-variables.ts` (never hardcode figures).
- Put redirects only in `redirects.ts`, never inline in `blume.config.ts`.
- Do not run `blume dev` and `blume build` concurrently (they share output state).
