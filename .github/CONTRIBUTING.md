# Contributing to Peal

Thanks for helping. Bug reports, platform quirks, docs fixes and code are all
welcome. Peal runs from source without a database, Docker or platform
credentials.

## Where things go

| You have                      | Go to                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A question                    | [Q&A](https://github.com/peal-social/peal/discussions/categories/q-a) or [Discord](https://discord.gg/VBZ5pPT9ss) |
| A bug                         | [A new issue](https://github.com/peal-social/peal/issues/new/choose), after a search for an existing one          |
| An idea or a platform request | [Feedback](https://github.com/peal-social/peal/discussions/categories/feedback), where others can upvote it       |
| Trouble self-hosting          | The **Self-hosting help** form in [issues](https://github.com/peal-social/peal/issues/new/choose)                 |
| A security problem            | [security@peal.social](mailto:security@peal.social), never a public issue. See [SECURITY.md](../SECURITY.md)      |

## What to work on

- A small fix (a typo, a broken link, a clear bug with its test) can go
  straight to a pull request.
- Issues labelled
  [`good first issue`](https://github.com/peal-social/peal/labels/good%20first%20issue)
  and [`help wanted`](https://github.com/peal-social/peal/labels/help%20wanted)
  are ready to pick up. Comment on the issue first, so nobody else starts the
  same one.
- A larger change (a new platform, a new API operation, a change to the data
  model or to how posts are published) starts with an issue. We agree on the
  shape there before you spend time on the code.

The [roadmap](https://github.com/orgs/peal-social/projects/1) shows what is
planned and what is in progress.

## Run Peal locally

You need Git, [Bun](https://bun.sh) (the version in
[`.bun-version`](../.bun-version)) and Node.js 26.13 or later.

```sh
bun install --frozen-lockfile

# Terminal 1: the server, on http://localhost:8787
PUBLIC_URL=http://localhost:3001 bun nx run peal-server:dev

# Terminal 2: the web app, on http://localhost:3001
bun nx run peal-web:dev
```

Open <http://localhost:3001> and sign up with any email address. The server
keeps everything in memory and replaces the social platforms with fakes, so
you can connect an account and publish a post without any real credentials.
Nothing is kept when it stops.

[DEVELOPMENT.md](DEVELOPMENT.md) covers the rest: what each package is, the
Postgres and S3 development stack, migrations, generated files, the
end-to-end tests, and the docs and marketing site.

## Open a pull request

1. Fork the repository and branch from `main`.
2. Make the change, with its tests. A fix has a test that failed before it,
   and a feature has tests for what it promises.
3. Update the docs in `packages/peal-docs/docs/` when behaviour changes.
4. Run the checks CI runs:

   ```sh
   bun run fix         # formats, and applies the lint fixes it can
   bun run check
   bun run typecheck
   bun run test        # the database and billing suites need Docker, and are skipped without it
   bun run build
   ```

5. Open the pull request against `main` and fill in the template: what
   changes and why, the issue it closes (`Closes #123`), and screenshots for
   a change on screen, in English and in French when the text changed.

Titles follow [Conventional Commits](https://www.conventionalcommits.org) and
say what the change does in plain words, such as
`fix: keep a post's time zone when it moves on the calendar`. Pull requests
are squash-merged, so the title becomes the commit on `main` and a line in
the public release notes.

A maintainer reviews every pull request. Keep each one to a single change:
a small pull request is easier to review and to merge.

## Rules to know

Lints and tests enforce most of the conventions, and [AGENTS.md](../AGENTS.md)
lists the others. These are the ones first-time contributors run into:

- Everything committed is public. Use synthetic data in tests, fixtures and
  screenshots: no secrets, real accounts or customer content.
- Synthetic credentials must not look real. Write `sk_test_synthetic_…`, not
  a prefix followed by as many characters as a real key has. GitHub's push
  protection refuses the branch for one such value, even after you remove it.
- Do not name other products, in code, comments, docs, commits, pull requests
  or issues. Describe the behaviour instead. The model and harness in an
  [agent's note](#ai-assisted-contributions) are the exception.
- Fix lint findings. Inline suppressions are not accepted.
- A change to `packages/peal-contract` regenerates the OpenAPI document and
  the SDK in the same pull request (`bun nx run peal-sdk:generate` does
  both).
- A new environment variable is added to the docs'
  [environment variables](../packages/peal-docs/docs/peal-api/self-hosting/environment-variables.mdx)
  page.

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

Peal is open source under the [GNU AGPL v3](../LICENSE.md)
(`AGPL-3.0-only`), with a few packages under Apache 2.0 or MIT (the README's
[Licensing](../README.md#licensing) section has the table). Peal, the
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

Be kind and assume good intent. Everyone who takes part, in the repository,
the discussions or Discord, follows the
[code of conduct](../CODE_OF_CONDUCT.md). Report a problem to
[hello@peal.social](mailto:hello@peal.social).
