<!--
  Thanks for contributing to Peal! Please read the contributing guide first:
  https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md

  The title follows Conventional Commits, as what the change does:
  "fix(publishing): keep a post's time zone when it moves on the calendar".
-->

## Summary

<!-- What does this change, and why? Give reviewers the context they need. -->

## Related issues

<!-- "Closes #123" closes the issue when this merges. "Refs #123" only links it. -->

Closes #

## Type of change

- [ ] Bug fix (a change that fixes an issue without breaking anything)
- [ ] New feature (a change that adds functionality without breaking anything)
- [ ] Breaking change (the API, an SDK, a setting or stored data no longer behaves as before)
- [ ] Platform integration (a social platform's publishing, connection, analytics, or Meta/Google Ads)
- [ ] Documentation
- [ ] Refactor, tests, tooling or dependencies

## How it was tested

<!--
  The tests you added or changed, and what you checked by hand: the steps,
  the platform and account type, the browser. Say what you could not test.
-->

## Screenshots

<!-- For a change on screen: before and after screenshots (desktop and 390px mobile). Delete if not applicable. -->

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

<!--

  Peal employees and maintainers whose contributions are already assigned to Peal can delete or ignore the following.

-->

### Contributor License

- [ ] I confirm the contributor license grant below

I retain copyright ownership of my contribution. By checking the box above, I grant Peal (the copyright holder named in `NOTICE`) and its successors and assigns the rights below:

1. Copyright (French Intellectual Property Code, Art. L131-3): for the full statutory term of copyright (including renewals and extensions), an irrevocable, worldwide, non-exclusive, royalty-free, sublicensable license to use, run, reproduce, copy, modify, adapt, translate, distribute, sell, rent, publicly display, publicly perform, communicate and make available to the public, sublicense, and relicense my contribution, in source or object form, alone or as part of Peal, for any commercial or non-commercial purpose, including distribution under this repository's open-source licenses (`AGPL-3.0-only` and `Apache-2.0`) or any other open-source license Peal chooses, under Peal's commercial licenses, and the use and operation of Peal's hosted services.
2. Patents: for the full statutory term of any applicable patent, an irrevocable, worldwide, non-exclusive, royalty-free, sublicensable patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer my contribution and this project, including later versions that contain it, covering any patent claims I own or can license that are necessarily infringed by the contribution alone or in combination with this project.
3. Moral rights (French Intellectual Property Code, Art. L121-7): to the fullest extent permitted by French law, including Article L121-7, I agree not to assert moral rights against the modification, adaptation, or integration of my contribution into Peal.
4. Authority (French Intellectual Property Code, Art. L113-9): this contribution is my original work (or I am authorized to submit it for the rights holder), and I have the legal authority to grant these rights, including any employer clearance required by law (such as Article L113-9). Any third-party material is identified in this pull request with its source and license, and stays under that license.

<!--
  A coding agent that writes this description ends it here with the agent's note:
  https://github.com/peal-social/peal/blob/main/.github/CONTRIBUTING.md#ai-assisted-contributions
-->
