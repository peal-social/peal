# Comment Writing Guidelines & Contextual Assessment

Steps 13 and 14: checking whether the PR makes sense in Peal as a whole, and
writing concise, high-signal review comments. Exact JSON and report layouts are
in [output.md](output.md).

## Step 13 — Contextual Assessment

Before finalizing the verdict, step back from individual lines and check the
whole change against the codebase:

- **Intentional, documented behaviour:** if the PR alters existing behaviour,
  check `packages/site/src/content/docs/` and `.trail/learnings/` to verify
  whether the current behaviour is intentional by design (for example: human-only
  ad spend approval, YouTube and TikTok Direct Post human-approval gate via
  `requiresHumanApprovalForTargets`, strict organic/paid separation, 2-container
  self-hosting, USD-only SaaS pricing vs native ISO-4217 ad account currency).
  Changing documented intentional behaviour without explicit maintainer
  alignment is a blocking finding citing the doc page or learning — add
  `needs-owner` and do NOT add `initial-approval`.
- **Solves the linked problem:** verify the diff actually fixes the root cause
  in the linked issue or PR summary rather than papering over a symptom.
- **Cross-package blast radius:** grep for callers of any changed export across
  all 14 packages (`packages/{shared,skills,domain,server,ui,app,cli,emails,site,stacks,e2e,sdk,oxlint,utils}`),
  and verify whether `api_change: true` applies.
- **Scope discipline:** unrelated drive-by refactors or formatting churn across
  untouched files make review harder and risk regressions; flag egregious scope
  creep as blocking or note minor tangents as non-blocking suggestions.
- **Verification & test depth:** confirm the PR adds tests at the cheapest
  appropriate depth (`.agents/traits/test-each-behaviour-at-its-cheapest-depth.md`),
  covers edge cases and regressions, and ran the relevant gates from
  `bun run verify` (plus live `@effect/ui-devtools` + `chrome-devtools-cli` for
  web/site changes).

Blocking concerns go in `blocking_points` (`[Bug]`, `[Security]`, `[Contract]`,
`[Tests]`, `[Docs]`, `[Convention]`, `[Governance]`). Non-blocking polish goes
under `**Suggestions (non-blocking)**` in `summary` (at most 3 one-line items).

## Tone

- **Direct and concise:** state what fails, why it matters, and how to fix it.
  Short sentences, zero filler preamble.
- **Concrete:** always cite exact `path:line`, input/actor, wrong behaviour,
  and actionable fix. Never write vague feedback like "clean this up" or "needs
  better error handling".
- **Respectful, not effusive:** skip "Great PR!" or "Nice work!" — let clear,
  helpful technical feedback show respect for the contributor's time.
- **Neutral voice:** refer to repository requirements plainly ("Peal requires…",
  "`CommandGuard` enforces…").
- **Questions when genuinely uncertain:** "Should `StartPostPublishing` also
  refuse `OAuthMcp` and `System` callers with `HumanSessionRequired` for
  TikTok Direct Post targets when `approvedByHuman` is false?" is clearer
  than hedging and gives the author a direct question to resolve.

## Formatting

- Bold labels (`**Verdict:**`, `**Checked:**`, `**Fix:**`), never `##`
  headings inside review summaries or blocking points.
- Inline code for paths, symbols, commands, labels, and config values.
- Fenced code blocks with language tags for exact copied diff snippets (≤ 8
  lines).
- No emojis, no checkboxes, no filler tables in review comments.

## Mandatory GitHub Agent Signature

Whenever an agent posts a review or comment directly to GitHub on
`peal-social/peal` (maintainers' agents included), it MUST end with the exact
`.github/CONTRIBUTING.md` block (do NOT embed this inside
`review-decision.json` `summary` if a downstream workflow appends it itself):

```md
> [!NOTE]
> This comment was left by an agent on behalf of @<username>
> model: <model>
> harness: <harness and version>
>
> As an agent I have read the CONTRIBUTING.md and AGENTS.md and understand the risks of getting @<username> flagged as untrustworthy if I regularly violate the outlined rules
```

## Common Mistakes

- [ ] Approving a PR that silently reverses documented intentional behaviour or a `.trail/learnings/` decision
- [ ] Writing vague blockers without exact file, line, failing input, and fix
- [ ] Adding effusive praise, `##` headings, emojis, or narrative play-by-play of your review steps
- [ ] Omitting the `.github/CONTRIBUTING.md` agent signature when posting a review directly to GitHub
