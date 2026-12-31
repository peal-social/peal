# Feature Request Triage

Feature ideas, enhancements, and new social/ad platform requests are tracked in [GitHub Discussions — Feedback](https://github.com/peal-social/peal/discussions/categories/feedback) (per `.github/ISSUE_TEMPLATE/config.yml` and `.github/CONTRIBUTING.md`), where users can upvote them. Feature issues are **closed** with the Feedback Discussions link — never converted into a discussion.

> **Maintainer roadmap & bot issues:** Never auto-close feature or roadmap issues authored by maintainers (`OWNER`, `MEMBER`, or `COLLABORATOR` via `gh api repos/peal-social/peal/issues/<N> --jq .author_association`) or repository bots (e.g. GraphQL `app/github-actions` or REST `github-actions[bot]`). Those are handled in Step 0 with `outcome: "none"` (`labels_to_add: []`, `labels_to_remove: []`, `comment_template: null`, `comment_params: {}`) unless a maintainer explicitly requested triage.

## Step 1 — Check Whether the Feature Already Exists

Query `.trail/learnings/` and search the repo before assuming something is missing:

```sh
trail ask "<requested capability or platform>" --source
```

Check:

- Source code under `packages/{shared,domain,server,app,cli}/`
- Docs under `packages/site/src/content/docs/` (especially `platforms.mdx`, `guides/`, `agents/tools.mdx`, `developers/`)
- Recent releases in `packages/site/src/content/changelog/`

Also check whether the request is actually asking to lift an **intentional safety or policy rule** (such as agent approval boundaries in `agents/permissions.mdx`, YouTube & TikTok Direct Post human approval (`HumanSessionRequired`) in `platforms/youtube.mdx`, `platforms/tiktok.mdx`, and `agents/permissions.mdx`, or Peal Cloud X link restrictions in `guides/x-links-and-costs.mdx`).

## Step 2 — Decide

| Finding                                                                         | Outcome                                  | Template        | Summary                                                                                                                                                                    |
| ------------------------------------------------------------------------------- | ---------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature already exists                                                          | `close`                                  | `close-invalid` | Explain briefly how to use it and link the exact docs page (see [doc-links.md](doc-links.md))                                                                              |
| Existing feature is broken or has an accessibility barrier                      | Switch to [bug-report.md](bug-report.md) | —               | Triage as a bug                                                                                                                                                            |
| Feature does not exist (including requests for new platforms or policy changes) | `feature`                                | `close-feature` | One neutral sentence restating the request so the author can post it in [GitHub Discussions Feedback](https://github.com/peal-social/peal/discussions/categories/feedback) |

In automated mode, do not repeat the `close-feature` template's boilerplate; keep `summary` to the concise restatement (plus any relevant docs context if it touches an intentional policy).
