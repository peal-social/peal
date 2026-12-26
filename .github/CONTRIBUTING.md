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
[contributor licence grant](#licence).

## Licence

Peal is open source under the [GNU AGPL v3](../LICENSE)
(`AGPL-3.0-only`), with the integration packages under `Apache-2.0` (the
README's [Licensing](../README.md#licensing) section has the table). Peal, the
copyright holder named in the [`NOTICE`](../NOTICE), also offers the same code
under commercial licences and hosted services.

There is no separate contributor licence agreement to sign. Instead, the
[pull request template](PULL_REQUEST_TEMPLATE.md) includes a short contributor
licence grant with an opt-in checkbox:

> - [ ] I confirm the contributor license grant below
>
> I retain copyright ownership of my contribution. By checking the box above, I
> grant Peal (the copyright holder named in `NOTICE`) and its successors and
> assigns the rights below:
>
> 1. Copyright (French Intellectual Property Code, Art. L131-3): for the full
>    statutory term of copyright (including renewals and extensions), an
>    irrevocable, worldwide, non-exclusive, royalty-free, sublicensable license
>    to use, run, reproduce, copy, modify, adapt, translate, distribute, sell,
>    rent, publicly display, publicly perform, communicate and make available
>    to the public, sublicense, and relicense my contribution, in source or
>    object form, alone or as part of Peal, for any commercial or
>    non-commercial purpose, including distribution under this repository's
>    open-source licenses (`AGPL-3.0-only` and `Apache-2.0`) or any other
>    open-source license Peal chooses, under Peal's commercial licenses, and
>    the use and operation of Peal's hosted services.
> 2. Patents: for the full statutory term of any applicable patent, an
>    irrevocable, worldwide, non-exclusive, royalty-free, sublicensable patent
>    license to make, have made, use, offer to sell, sell, import, and
>    otherwise transfer my contribution and this project, including later
>    versions that contain it, covering any patent claims I own or can license
>    that are necessarily infringed by the contribution alone or in combination
>    with this project.
> 3. Moral rights (French Intellectual Property Code, Art. L121-7): to the
>    fullest extent permitted by French law, including Article L121-7, I agree
>    not to assert moral rights against the modification, adaptation, or
>    integration of my contribution into Peal.
> 4. Authority (French Intellectual Property Code, Art. L113-9): this
>    contribution is my original work (or I am authorized to submit it for the
>    rights holder), and I have the legal authority to grant these rights,
>    including any employer clearance required by law (such as Article L113-9).
>    Any third-party material is identified in this pull request with its
>    source and license, and stays under that license.

Check the box (`- [x]`) and keep the grant intact in the pull request
description. You keep ownership of what you wrote; Peal gets the copyright and
patent rights needed to ship and operate it under both open-source and
commercial terms. A pull request without the checked confirmation is not
merged. Automated dependency updates and contributions already assigned to Peal
are exempt.

## Code of conduct

Be kind and assume good intent. Everyone who takes part follows the
[code of conduct](../CODE_OF_CONDUCT.md). Report a problem to
[hello@peal.social](mailto:hello@peal.social).
