# Voice, Style & Locale Parity

Peal's docs talk to a reader trying to finish a job: what to do, what Peal
accepts, and what comes back. Cut everything that slows that down.

## Sentence rules

- **Second person, present tense, active verbs.** Write "Send an
  `Idempotency-Key` header on every write." Never "Users may wish to supply…",
  never "We recommend that you…", and never future tense ("This will return…")
  when present tense ("This returns…") is true.
- **Never talk about the page itself.** Cut every meta-sentence:
  - Bad: "This page introduces webhooks and explains how to verify them."
  - Good: "Peal sends a signed HTTPS `POST` when a workspace event occurs."
  - Bad: "In this guide, we will walk through creating a queue."
  - Good: "Create a queue to post on a weekly schedule without picking dates."
- **Plain, concrete words.** Prefer everyday technical verbs over jargon or
  internal architecture narration:

| Avoid                                            | Use instead                                 |
| ------------------------------------------------ | ------------------------------------------- |
| mint, provision                                  | create                                      |
| leverage, utilize                                | use                                         |
| scoped to                                        | limited to / works only in                  |
| seamlessly, effortlessly, powerful, blazing-fast | (delete)                                    |
| the engine reconciles / the aggregate decides    | Peal checks / Peal stores / the API returns |
| in order to                                      | to                                          |

- **Zero marketing fluff, zero superlatives, zero competitor names.** Never
  claim "best-in-class", "industry-leading", or "modern". Never name any other
  commercial or open-source competitor product or company anywhere in committed
  files (`AGENTS.md`).
- **Keep numbers only when they affect behavior.** Keep limits that break a
  request (`15 seconds`, `8 MiB`, `23 hours`, `30 days`). Cut vanity counts
  unless sourced from a template variable (`{{platform-*}}`, `{{pricing-*}}`,
  `{{retention-*}}`).

## Structure & prose budget

- **Budget final prose at ~1/3 of a first draft.** After drafting, delete every
  sentence that restates the heading, repeats the code block, or explains an
  obvious UI button.
- **Short paragraphs (1–3 sentences) and scannable lead-ins.** Put the code or
  command right after a single lead-in sentence.
- **Prose for explanations; tables only for mappings.** Use a table to map a
  header to its meaning, a status to a recovery action, or a platform to its
  limits. Never put multi-sentence essays inside table cells.
- **Bold a term once**, where you first define it. Use backticks for API
  fields, HTTP headers, status codes, error codes, env vars, CLI commands, and
  file paths.
- **Use `<Callout>` sparingly.** Reserve `warning` for irreversible actions
  (publishing publicly, deleting live posts, rotating secrets, ad spend) and
  `info` for subtle contract invariants (e.g. `unconfirmed` targets). Never
  stack consecutive callouts.

## Code snippets & synthetic data

Every snippet in `packages/peal-docs/docs/` is checked by
`packages/peal-docs/scripts/samples.test.ts` (TypeScript SDK exports, `curl`
`/api/v1/*` paths, `peal` CLI commands/flags, and MCP tool names).

- **Complete and copy-pasteable.** Include `import` statements on standalone
  TypeScript examples. Never put `...` elisions or `// TODO` placeholders in
  runnable snippets.
- **Synthetic data only (`AGENTS.md`).**
  - Domains & URLs: `https://example.com`, `https://app.example.com`,
    `https://peal.example.com`.
  - Names & workspaces: `Spring Studio`, `acme`, `Example Studio`.
  - Synthetic UUIDv7s: `0190f3a0-0000-7000-8000-00000000a001` (consistent
    readable suffixes: `a001` workspace, `c001` social account, `b001` media,
    `d001` post, `e001` webhook).
  - Credentials: always read from environment variables (`process.env.PEAL_API_KEY`,
    `$PEAL_API_KEY`) and never commit strings shaped like live keys.
- **Exact error branching.** Always show branching on `error.code` (HTTP/SDK)
  or `_tag` (CLI), never parsing `error.message` (whose wording may change).
- **Package-manager neutrality.** When showing package installs, keep examples
  clean (`npm install @peal-social/sdk` or multi-manager tabs where helpful)
  without assuming a single runtime unless the command genuinely requires Bun.

## English-only & environment variables (`AGENTS.md`)

Peal documentation under `packages/peal-docs/docs/` is English-only.

1. **Pin anchor IDs on referenced headings.** Write `## Create a queue [#create]`
   for headings targeted by cross-links or OpenAPI `docsLink()` pointers.
2. **Environment variables rule (`AGENTS.md`).** Every new environment variable
   (outside `peal-blog`) must be documented in
   `docs/peal-api/self-hosting/environment-variables.mdx` in the same change.
