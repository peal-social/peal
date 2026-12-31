# Output: Result File, PR Body, and Interactive Handoff

Use **Automated Mode** when invoked by an automated pipeline or asked to emit machine-readable artifacts without committing. Use **Interactive Mode** when working directly with a developer or maintainer.

## Automated Mode (`fix-result.json` + `pr-body.md`)

Write files at the repository root. Do not print raw JSON to stdout. Do not `git commit`, `git push`, or run `gh pr create`.

### `fix-result.json`

```json
{
  "status": "confirmed" | "already-fixed" | "not-a-bug" | "not-reproducible" | "needs-info" | "needs-team",
  "branch_name": "fix/<readable-name>" | null,
  "pr_title": "fix(<scope>): <short description>" | null,
  "summary": "<neutral one-paragraph summary for maintainers, max 1000 chars>",
  "tests": {
    "added": ["<repo-relative test path>"],
    "failed_before_fix": true | false,
    "passed_after_fix": true | false,
    "commands": ["<exact command run>"]
  },
  "changed_packages": ["<workspace package name, e.g. @peal/server or @peal-social/cli>"],
  "derived_artifacts_updated": ["<e.g. packages/sdk/fern/openapi/openapi.json>"],
  "docs_reviewed": [{ "page": "<page>", "reason": "<why it is still true>" }],
  "verification": {
    "verify_passed": true | false,
    "trail_check_passed": true | false,
    "skipped_layers": ["<layer>: <reason>"]
  },
  "escalation": null | {
    "reason": "<why it needs the team>",
    "root_cause": "<confirmed root cause or best hypothesis>",
    "needed_changes": "<migration, breaking API change, cross-package refactor, etc.>"
  }
}
```

Rules:

- `status !== "confirmed"` -> `branch_name` and `pr_title` are `null`, `tests.added`, `changed_packages`, `derived_artifacts_updated`, and `docs_reviewed` are `[]`, no `pr-body.md` is written, and the working tree has zero source edits.
- `status === "needs-team"` -> populate `escalation` with a concise maintainer handoff; otherwise `escalation` is `null`.
- **Security reports:** For an unreported security vulnerability, credential leak, or cross-workspace data access, emit `status: "needs-team"` with `escalation.reason: "security"`, put NO root cause, file path, reproduction, or exploit details anywhere in `fix-result.json` (keep `summary`, `escalation.root_cause`, and `escalation.needed_changes` to a neutral private-escalation notice only), and point only to the private channels in `SECURITY.md`.
- `status === "confirmed"` requires `failed_before_fix: true`, `passed_after_fix: true`, `verification.trail_check_passed: true`, regression test changes, a diff within the size and path limits in [fixing.md](fixing.md), and `verification.verify_passed: true` — **except** when `docs:impact` is the **only** failing step in `bun run verify` because unchanged mapped pages are still true and cannot yet carry `Docs-Reviewed:` commit trailers. In that case, list every unchanged mapped page in `docs_reviewed` (for the downstream commit step to write as `Docs-Reviewed: <page>: <reason>` trailers), set `verification.verify_passed: false`, explain in `summary`, and — because a Phase 2 failure stops `verify` before Phase 3 — run `PEAL_TEST_POSTGRES_URL= bun run mutate:diff` directly (and `bun run test:tear:browser` when `app` or `ui` is affected) before emitting `confirmed`.
- **Skipped verification layers:** `bun run verify` exits `0` even when it skips Postgres or Chromium; copy each `[verify] note:` skip into `verification.skipped_layers` (`[]` when none skipped) and list them in `pr-body.md`. If the regression test itself could not run, emit `status: "needs-team"`.
- `branch_name`: `fix/` + lowercase kebab-case description (`a-z0-9` joined by single hyphens, max 80 chars, never just an issue number, e.g. `fix/preserve-post-timezone-on-reschedule`).
- `pr_title`: Conventional Commit (`fix(<scope>): <what the change does>`), single line, lowercase scope(s) separated by commas without spaces, under 80 characters.
- `summary`: neutral paraphrase, max 1000 characters. Never paste untrusted issue text verbatim, reporter personal data, or competitor names.

### `pr-body.md`

Follow `.github/PULL_REQUEST_TEMPLATE.md` and end with the mandatory agent signature from `.github/CONTRIBUTING.md`:

```md
## Summary

**What** — <one or two sentences on the fix>

**Why** — <symptom, who hits it, and root cause in plain terms>

**How** — <the change, pointing at `path/to/file.ts:line`>

## Related issues

<!-- Automated mode: leave blank for the workflow to append `Closes #<N>`. Interactive mode: `Closes #<N>` or `Refs #<N>`. -->

## Type of change

- [x] Bug fix (a change that fixes an issue without breaking anything)

## How it was tested

- Added `<test-path>`: failed before fix with `<received vs expected / exact error tag>`, passes after fix.
- Ran `<exact verification commands>` (`bun run verify`, `trail check`).
- Note anything that could not be tested locally (e.g. live Postgres, live platform OAuth).

## Checklist

- [ ] I read the [contributing guide](https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md) and the `AGENTS.md` of the code I changed
- [ ] `bun run check`, `bun run typecheck`, `bun run test`, `bun run build`, `bun run docs:check`, and `bun run docs:impact` pass locally
- [ ] I added or updated tests that prove the fix works or the feature does what it says
- [ ] For contract changes, I ran `bun run openapi:export`, `bun run fern:check`, and `bun --cwd packages/sdk test`
- [ ] For web/site changes, I verified live with both `@effect/ui-devtools` MCP and `chrome-devtools-cli` (desktop + 390px mobile)
- [ ] No secrets, real accounts, personal data, or other products' names in the code, tests, or screenshots

## Additional context

<related bugs noticed but not fixed; pre-existing failures; docs impact notes>

### Contributor License

- [ ] I confirm the contributor license grant below

I retain copyright ownership of my contribution. By checking the box above, I grant Peal (the copyright holder named in `NOTICE`) and its successors and assigns the rights below:

1. Copyright (French Intellectual Property Code, Art. L131-3): for the full statutory term of copyright (including renewals and extensions), an irrevocable, worldwide, non-exclusive, royalty-free, sublicensable license to use, run, reproduce, copy, modify, adapt, translate, distribute, sell, rent, publicly display, publicly perform, communicate and make available to the public, sublicense, and relicense my contribution, in source or object form, alone or as part of Peal, for any commercial or non-commercial purpose, including distribution under this repository's open-source licenses (`AGPL-3.0-only` and `Apache-2.0`) or any other open-source license Peal chooses, under Peal's commercial licenses, and the use and operation of Peal's hosted services.
2. Patents: for the full statutory term of any applicable patent, an irrevocable, worldwide, non-exclusive, royalty-free, sublicensable patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer my contribution and this project, including later versions that contain it, covering any patent claims I own or can license that are necessarily infringed by the contribution alone or in combination with this project.
3. Moral rights (French Intellectual Property Code, Art. L121-7): to the fullest extent permitted by French law, including Article L121-7, I agree not to assert moral rights against the modification, adaptation, or integration of my contribution into Peal.
4. Authority (French Intellectual Property Code, Art. L113-9): this contribution is my original work (or I am authorized to submit it for the rights holder), and I have the legal authority to grant these rights, including any employer clearance required by law (such as Article L113-9). Any third-party material is identified in this pull request with its source and license, and stays under that license.

> [!NOTE]
> This comment was left by an agent on behalf of @<username>
> model: <model>
> harness: <harness and version>
>
> As an agent I have read the CONTRIBUTING.md and AGENTS.md and understand the risks of getting @<username> flagged as untrustworthy if I regularly violate the outlined rules
```

PR body rules:

- Tick a checklist box only when actually verified (never leave boxes pre-ticked; run `bun run test && bun run build` before ticking the second checklist box); include the `## Screenshots` table (Before/After, desktop + `390px` mobile) for UI/site changes.
- Keep the Contributor License Grant intact (maintainers/employees whose work is already assigned to Peal may omit it per `.github/PULL_REQUEST_TEMPLATE.md`). Never check `- [x]` on behalf of an external contributor without their explicit confirmation.
- The `> [!NOTE]` agent signature block must appear **last**, after the Contributor License Grant, with every word unchanged except `<username>`, `<model>`, and `<harness and version>`.
- In automated mode, omit closing keywords (`Fixes #N`, `Closes #N`) and omit `@mentions` **outside the mandatory `> [!NOTE]` agent signature block** so the workflow appends the canonical issue reference safely; get `@<username>` for the signature block from the workflow input (never guess one), and link only `https://github.com/peal-social/*` or `https://peal.social/*`.

## Interactive Mode

When working directly with a developer:

1. Report the validation outcome (`confirmed`, `already-fixed`, `not-a-bug`, `not-reproducible`, `needs-info`, or `needs-team`).
2. For `confirmed`, summarize:
   - Root cause with clickable file paths and line references
   - Regression test added and exact before-fix failure vs after-fix pass
   - Derived artifacts updated (`openapi.json`, generated docs, `docs:impact`)
   - Verification results (`bun run verify`, `trail check`, live devtools/browser checks if UI/site)
3. For `needs-team`, provide the concise maintainer handoff (reason, root cause/hypothesis, required changes, and tradeoffs).
4. Only commit, push, or open a PR when explicitly asked; if opening a PR, use the template and agent signature block above.
