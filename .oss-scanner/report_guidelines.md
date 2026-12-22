# How we would like reports written

## Layout and length

Keep each report concise (ideally one to two pages) with these sections in order:

1. **Summary** — one short paragraph stating the bug, the affected package/component, and the concrete security impact.
2. **Affected code** — exact repository-relative file paths, symbol names, and line numbers.
3. **Preconditions and attacker position** — what access, role, token, or configuration the attacker starts with (for example: unauthenticated visitor, workspace `viewer`, OAuth 2.1 MCP client, or untrusted webhook/media URL).
4. **Root cause** — concise technical trace from the untrusted input to the faulty check or sink.
5. **Reproduction** — minimal, deterministic offline reproducer (prefer a standalone `bun:test` snippet or `curl`/HTTP request against the server router) using synthetic data only.
6. **Suggested fix** — brief explanation of the remediation (plus the proposed patch when available).

## What every report should state

- The public entry point (HTTP route, Domain command, MCP tool, worker, CLI command, or browser route) that reaches the faulty code.
- Whether the issue reproduces under default production configuration (`NODE_ENV=production`) or requires a specific environment variable or feature flag.
- One distinct root cause per report; if the same missing check affects several sibling endpoints or adapters, group them into one report and list every affected call site.

## Style

- Use clear, direct Markdown with fenced code blocks for snippets and paths.
- Use synthetic placeholder identifiers and credentials in all examples (for example `ws_test_1`, `sk_test_synthetic_token`, `https://example.invalid`).
- Prefix the report title with the affected package or subsystem in brackets, for example `[server/auth] ...` or `[domain/ads] ...`.
