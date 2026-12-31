# Prior Reviews and Earlier PRs

Steps 2 and 3: checking for earlier open PRs on the same issue, and diffing
against prior reviews on re-review runs.

## Step 2 — Check for an Earlier Open PR Resolving the Same Issue

When the PR body references one or more issues (`Closes #M`, `Fixes #M`,
`Refs #M`, or `#M`), check whether an **earlier** open PR already addresses the
same issue:

1. Extract every linked/referenced issue number `M` from the PR body.
2. Search open PRs in `peal-social/peal` whose body references `#M`:
   ```bash
   gh pr list --repo peal-social/peal --state open --search "#<M> in:body" --json number,title,author,url
   ```
   (In provided-data mode, use the earlier-PR list supplied in the prompt
   context.)
3. Keep only open PRs that:
   - are **not** the PR under review,
   - actually reference issue `#M` (not an unrelated substring), and
   - have a **lower PR number** than the PR under review (opened earlier).

If one or more earlier open PRs exist, add a one-time informational **Heads up**
line to `summary` naming the earliest PR and shared issue:

> _"Heads up: PR #N already references issue #M and was opened earlier; if #N
> merges first, this PR may be superseded as a duplicate."_

Rules:

- **Informational only:** never add a blocking point or withhold
  `initial-approval` solely because an earlier PR exists. Maintainer
  `@maximebrmd` decides which PR to merge.
- **Flag only once:** scan existing PR comments first. If a prior review
  already posted the same heads-up for `#N` / `#M`, do not repeat it unless a
  different earlier PR appeared.
- If no issue is linked or no earlier open PR exists, skip Step 2.

## Step 3 — Review Prior Comments and Earlier Reviews

Inspect existing PR comments, reviews, and inline review comments fetched in
Step 1 (`gh api repos/peal-social/peal/pulls/<pr>/comments --paginate` — inline
diff threads are not returned by `gh pr view --json comments,reviews`). Locate
the latest review by this reviewer (or prior review comment thread) and check
**each** previous blocking point against the PR's **current code** (head SHA),
never trusting the author's "Fixed!" reply alone.

Classify each prior blocking point:

- **Fixed:** the current diff genuinely resolves the underlying issue (and adds
  the required test/export/doc if requested).
- **Partial:** the author addressed part of the finding, but a gap remains
  (state briefly what is still missing).
- **Not fixed:** the issue is still present unchanged in the current head.
- **Dropped:** the prior finding is out of scope, superseded by changed
  requirements, or turned out to be a false positive on closer inspection.

Report these under `**Previous review**` in `summary` (see
[output.md](output.md)):

- **All prior points resolved:** report `- Previous blockers: all **Fixed**`
  and include only newly introduced findings (if any) in `blocking_points`.
- **Some remain unresolved:** carry each **Partial** or **Not fixed** point
  into `blocking_points` with a concise reminder — do not re-paste the entire
  original essay.
- **A prior blocker is dropped:** drop it and note why briefly. Dropping a
  blocker counts as a state change (not a no-op).
- **First review (no prior reviews):** skip Step 3.
- **Nothing changed since the last review:** no new commits affecting findings,
  no resolved/dropped blockers, and no new concerns — emit a no-op decision
  (`review_template: null`, empty label arrays) and stop. Exception: if the PR
  carries `requires-license-grant` and the author edited the PR body to check
  the Contributor License Grant box, re-evaluate from Step 5 (never emit a
  no-op).

## Common Mistakes

- [ ] Marking a prior blocker **Fixed** because the author replied "Done", without inspecting the current PR head file
- [ ] Blocking a PR solely because an earlier open PR targets the same issue
- [ ] Flagging a _later_ PR (higher PR number) as the earlier duplicate
- [ ] Repeating the earlier-PR heads-up on every re-review
- [ ] Re-explaining carried-forward blockers in full instead of referencing them concisely
- [ ] Emitting a no-op when the author checked the Contributor License Grant box in the PR description
