# Output: Result File and PR Body

## Automated / plan-driven runs (`update-result.json`)

When running from a plan file where a downstream step validates, commits, and opens the PR, write both `update-result.json` and `pr-body.md` at the repository root (absolute path; never inside a subdirectory you `cd`'d into). Do not print them to stdout, and do not commit, push, or run `gh pr create`.

Write `update-result.json` as soon as you read the group — initially with `"status": "failed"`, every package `"skipped"` with reason `"not attempted"`, and `verify` fields `false` — and update it after each step so a valid result exists even if the run stops early. Never delete it (`git restore` keeps untracked files; `rm` / `git clean` remove them).

**Format after every write:** Because `bun run check` runs `fmt:check` across untracked root files too, run the formatter on whichever of `update-result.json` and `pr-body.md` exist immediately after each write (before running `bun run check` or `bun run verify`):

```bash
bun fmt --no-script --config=oxfmt.config.ts update-result.json pr-body.md
```

(Pass only `update-result.json` before `pr-body.md` exists.)

```json
{
  "status": "proposed" | "failed" | "no-change",
  "pr_title": "chore(deps): <short description>" | null,
  "summary": "<neutral summary for maintainers, max 1000 chars>",
  "risk": "low" | "medium" | "high",
  "packages": [
    {
      "name": "<package>",
      "from": "<exact version before>",
      "to": "<planned target>",
      "outcome": "updated" | "dropped" | "blocked" | "skipped",
      "reason": "<why dropped, blocked, or skipped, max 300 chars; empty when updated>"
    }
  ],
  "verify": {
    "check": true | false,
    "typecheck": true | false,
    "unit": true | false,
    "build": true | false,
    "extra": {
      "prove": true | false | null,
      "tear": true | false | null,
      "tear_browser": true | false | null,
      "postgres": true | false | null,
      "fern": true | false | null,
      "site": true | false | null
    },
    "commands": ["<exact command run>"]
  },
  "sources": [
    {
      "package": "<package>",
      "title": "<short link text, e.g. Release notes v4.2.2>",
      "url": "<https URL of release note, changelog, or migration guide read>"
    }
  ]
}
```

### Field rules

- Include one `packages` entry per package in the group, including `dropped`, `blocked`, and `skipped` ones.
- Outcome semantics:
  - `updated`: bumped, migrated (if needed), and passed every required verification gate.
  - `dropped`: attempted and verified, but failed after the retry cap or exceeded diff limits ([verifying.md](verifying.md)).
  - `blocked`: external blocker outside `peal-social/peal` (e.g., `@effect/tsgo` missing support, younger than 3-day cooldown, denied transitive license — see [research.md](research.md)).
  - `skipped`: never attempted due to a denied command or broken environment. When nothing could be attempted, mark every package `skipped` and set `status` to `"failed"`.
- `verify.extra`: `null` means the gate is not applicable to the updated packages or was not run (explain any not-run gate in `summary`).
- `status`:
  - `"proposed"`: at least one package is `updated`, and `verify.check`, `verify.typecheck`, `verify.unit`, and `verify.build` are all `true` (plus every applicable `extra` gate).
  - `"failed"`: nothing could be shipped; `pr_title` is `null`, no `pr-body.md` is written, and the working tree is clean except for `update-result.json`.
  - `"no-change"`: targets were already installed (for example, a revision pass with nothing to change).
- `pr_title`: Conventional Commit format, single line, under 80 characters:
  - `chore(deps): update <group> dependencies`
  - `chore(deps): update <pkg> to <version>`
  - `ci: update github actions` (for `github-actions` updates, matching `.github/dependabot.yml`)
- `risk`:
  - `low`: lockfile-only or dev-only patch/minor bump with zero source code changes.
  - `medium`: source code, patch (`packages/server/patches/`), or root `overrides` changed.
  - `high`: major bump of runtime server/app/CLI dependencies (`@peal/server`, `@peal/app`, `@peal-social/cli`), auth/DB/crypto changes (`better-auth`, `drizzle-orm`, `age-encryption`, `postgres`), or test edits.
- `sources`: up to 4 URLs per updated package (exact release tag, changelog anchor, or migration guide on the package's own GitHub repo, npm page, or official homepage).

## PR Body (`pr-body.md`)

Match `.github/PULL_REQUEST_TEMPLATE.md` (`@peal-social/cli` and `@peal-social/skills` publish from `v*` tags via `.github/workflows/release.yml`, so keep the structure and checklist aligned with Peal's template):

```md
## Summary

<!-- What packages moved, why (weekly group / security / manual upgrade), and how (exact pins, lockfile refresh, patch updates, codemods/code edits). -->

| Package  | From     | To     | Surface / Scope                             | Notes                                              |
| -------- | -------- | ------ | ------------------------------------------- | -------------------------------------------------- |
| `<name>` | `<from>` | `<to>` | `lockfile` / `exact pin` (`packages/<dir>`) | <breaking changes affecting Peal, or "none found"> |

### Breaking changes, patches, and call sites

<!-- Majors / lockstep groups only: each breaking change affecting Peal with `file:line`, plus any `packages/server/patches/` or `OVERRIDE_JUSTIFICATIONS` changes. Omit when none. -->

### Dropped or blocked

<!-- Packages reverted and marked dropped/blocked with exact reasons. Omit when none. -->

## Related issues

<!-- "Closes #123" closes the issue when this merges. "Refs #123" only links it. Omit when none. -->

## Type of change

- [x] Refactor, tests, tooling or dependencies

## How it was tested

<!-- Exact commands run (`bun run build`, `bun run verify`, targeted rings, `bun run site:smoke`, `actionlint && zizmor --offline .github/`) and results. Explicitly note any skipped rings (e.g., `test:postgres` without `PEAL_TEST_POSTGRES_URL`) or confirmed pre-existing failures. -->

## Screenshots

<!-- For app/site changes: before and after screenshots (desktop and 390px mobile). Delete if not applicable. -->

| Before | After |
| ------ | ----- |
|        |       |

## Checklist

- [ ] I read the [contributing guide](https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md) and the `AGENTS.md` of the code I changed
- [ ] `bun run check`, `bun run typecheck`, `bun run test`, `bun run build`, `bun run docs:check`, and `bun run docs:impact` pass locally
- [ ] I added or updated tests that prove the fix works or the feature does what it says
- [ ] For contract changes, I ran `bun run openapi:export`, `bun run fern:check`, and `bun --cwd packages/sdk test`
- [ ] For web/site changes, I verified live with both `@effect/ui-devtools` MCP and `chrome-devtools-cli` (desktop + 390px mobile)
- [ ] No secrets, real accounts, personal data, or other products' names in the code, tests, or screenshots

### Contributor License

- [ ] I confirm the contributor license grant below

I retain copyright ownership of my contribution. By checking the box above, I grant Peal (the copyright holder named in `NOTICE`) and its successors and assigns the rights below:

1. Copyright (French Intellectual Property Code, Art. L131-3): for the full statutory term of copyright (including renewals and extensions), an irrevocable, worldwide, non-exclusive, royalty-free, sublicensable license to use, run, reproduce, copy, modify, adapt, translate, distribute, sell, rent, publicly display, publicly perform, communicate and make available to the public, sublicense, and relicense my contribution, in source or object form, alone or as part of Peal, for any commercial or non-commercial purpose, including distribution under this repository's open-source licenses (`AGPL-3.0-only` and `Apache-2.0`) or any other open-source license Peal chooses, under Peal's commercial licenses, and the use and operation of Peal's hosted services.
2. Patents: for the full statutory term of any applicable patent, an irrevocable, worldwide, non-exclusive, royalty-free, sublicensable patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer my contribution and this project, including later versions that contain it, covering any patent claims I own or can license that are necessarily infringed by the contribution alone or in combination with this project.
3. Moral rights (French Intellectual Property Code, Art. L121-7): to the fullest extent permitted by French law, including Article L121-7, I agree not to assert moral rights against the modification, adaptation, or integration of my contribution into Peal.
4. Authority (French Intellectual Property Code, Art. L113-9): this contribution is my original work (or I am authorized to submit it for the rights holder), and I have the legal authority to grant these rights, including any employer clearance required by law (such as Article L113-9). Any third-party material is identified in this pull request with its source and license, and stays under that license.
```

### PR body rules

- Leave checklist items unchecked by default in templates; tick a checklist item ONLY when you actually ran and verified it.
- **Contributor License grant:** Leave out the `### Contributor License` section ONLY for automated dependency updates or contributions already assigned to Peal (Peal employees and maintainers). Never tick `- [ ] I confirm the contributor license grant below` for an external contributor without their explicit confirmation.
- Keep everything public-safe: synthetic data only, no secrets, no other products' names.
- Summarize what affects Peal rather than pasting raw upstream release notes.
- **Agent signature (required on GitHub):** Whenever an agent writes a pull request body, review, or comment on GitHub, the agent's `> [!NOTE]` signature from `.github/CONTRIBUTING.md` ("AI-assisted contributions") ALWAYS comes last — after `### Contributor License` when present — filling in only `<username>`, `<model>`, and `<harness and version>` and keeping every other character unchanged:

```md
> [!NOTE]
> This comment was left by an agent on behalf of @<username>
> model: <model>
> harness: <harness and version>
>
> As an agent I have read the CONTRIBUTING.md and AGENTS.md and understand the risks of getting @<username> flagged as untrustworthy if I regularly violate the outlined rules
```
