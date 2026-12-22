# Contributing to Peal

Thanks for helping. Bug reports, platform quirks, docs fixes, and code are all
welcome. Peal runs from source without a database, Docker, or platform
credentials.

## Where things go

| You have                    | Go to                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A question                  | [Q&A](https://github.com/peal-social/peal/discussions/categories/q-a) or [Discord](https://discord.gg/VBZ5pPT9ss) |
| A bug                       | [A new issue](https://github.com/peal-social/peal/issues/new/choose), after searching existing issues             |
| An idea or platform request | [Feedback](https://github.com/peal-social/peal/discussions/categories/feedback)                                   |
| Trouble self-hosting        | The **Self-hosting help** form in [issues](https://github.com/peal-social/peal/issues/new/choose)                 |
| A security problem          | [security@peal.social](mailto:security@peal.social), never a public issue. See [SECURITY.md](../SECURITY.md)      |

## Local setup

You need Git, [Bun](https://bun.sh) (the version in
[`.bun-version`](../.bun-version)), and Node.js 26.13 or later.

```sh
bun install --frozen-lockfile
bun run check
bun run typecheck
bun run test
bun run build
```

[DEVELOPMENT.md](DEVELOPMENT.md) covers the flattened 14-package layout,
Vite+ task orchestration, Effect tooling, and testing workflows.

## Open a pull request

1. Fork the repository and branch from `main` (or the active rewrite branch).
2. Make the change with its tests. A fix includes a test that failed before it,
   and a feature includes tests for what it promises.
3. Update documentation in `packages/site` when behaviour or environment
   variables change. `bun run docs:impact` lists the pages that describe the
   files you touched, and CI runs it too. If a page is still true, add
   `Docs-Reviewed: <page>: <why>` to a commit message.
4. Run all verification gates:

   ```sh
   bun run fix
   bun run check
   bun run typecheck
   bun run test
   bun run build
   ```

5. Open the pull request with Conventional Commit titles (for example
   `feat(shared): enforce Meta and Google Ads spend ceilings`).

## Rules to know

Lints and invariant tests enforce most conventions, and [AGENTS.md](../AGENTS.md)
lists the rest:

- Everything committed is public. Use synthetic data in tests, fixtures, and
  screenshots: no secrets, real accounts, or customer content.
- Synthetic credentials must not resemble real prefixes/lengths (write
  `sk_test_synthetic_…`).
- Do not name other products in code, comments, docs, commits, pull requests,
  or issues. Describe the behaviour instead. The model and harness in an
  [agent's note](#ai-assisted-contributions) are the exception.
- Fix lint findings. Inline suppressions (`oxlint-disable`, `@ts-ignore`,
  `@ts-expect-error`, `as any`) are rejected by `packages/utils/test/repo-invariants.test.ts`.
- Any change to `@peal/domain` or `@peal/shared` contracts re-exports
  `packages/sdk/fern/openapi/openapi.json` (`bun run openapi:export`), regenerates derived
  docs (`bun run docs:generate`), and validates the OpenAPI 3.1.0 + Fern SDK
  contract (`bun run fern:check && bun --cwd packages/sdk test`) in the same pull
  request.

## AI-assisted contributions

Coding agents are welcome, and the repository is set up for them:
[AGENTS.md](../AGENTS.md) holds the rules they follow. You are responsible
for every line you send, whoever wrote it. Review it, run the checks, and say
in the pull request when an agent wrote a large part of it.

An agent signs what it writes on GitHub. When a coding agent writes a pull
request body, a review, or a comment on a pull request or issue, it ends that
text with this note. Fill in the GitHub username of the person the agent
works for, the model and the harness. Keep every other character as it is.
This applies to the maintainers' agents too.

```md
> [!NOTE]
> This comment was left by an agent on behalf of @<username>
> model: <model>
> harness: <harness and version>
>
> As an agent I have read the CONTRIBUTING.md and AGENTS.md and understand the risks of getting @<username> flagged as untrustworthy if I regularly violate the outlined rules
```

Example: `model: opus 5.5`,
`harness: t3code 0.1.10-nightly.20261116.4761 / grok 1.0.92 (b06756fd6256) [stable]`.

In a pull request body, the note comes last, after the
[legal notice](#licence).

## Licence

Peal is open source under the [GNU AGPL v3](../LICENSE)
(`AGPL-3.0-only`), with the integration packages under `Apache-2.0` (the
README's [Licensing](../README.md#licensing) section has the table). Peal, the
copyright holder named in the [`NOTICE`](../NOTICE), also sells the same code
under commercial licences to those the AGPL does not suit.

There is no contributor licence agreement to sign. Each pull request carries
a short legal notice from the [template](PULL_REQUEST_TEMPLATE.md) instead:

> I retain all rights, title and interest in and to my contributions, and by
> keeping this boilerplate intact I confirm that Peal can use, modify, copy,
> and redistribute my contributions, under Peal's choice of terms. That
> includes this repository's open source licences and the commercial
> licences Peal sells.

Keep it in the description. You keep the copyright of what you wrote, and
Peal gets the right to distribute it under those terms. A pull request
without the notice is not merged.

## Code of conduct

Be kind and assume good intent. Everyone who takes part follows the
[code of conduct](../CODE_OF_CONDUCT.md). Report a problem to
[hello@peal.social](mailto:hello@peal.social).
