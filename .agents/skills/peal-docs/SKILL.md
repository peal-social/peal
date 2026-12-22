---
name: peal-docs
description: Keep Peal's documentation true to the source code. Use in this repository whenever you change behaviour, a label, a limit, a permission, an endpoint, an event, an environment variable or a default in packages/{app,server,domain,shared,sdk,cli}; whenever `bun run docs:impact` or the "Docs match the code" check fails; and whenever you write or edit a page in packages/site/src/content/docs.
---

# Keep the docs true

People and their agents act on these pages. A page that was right last week and wrong today is worse than no page. Update it in the same pull request as the code.

## After changing code

1. Run `bun run docs:generate`. It rewrites every generated part: limits, plans, MCP tools, webhook events, environment variables and API counts. If it stops with "Add X to …", a new thing needs its one-sentence description there.
2. Run `bun run docs:impact`. It lists the pages whose text describes the files you changed.
3. Read each listed page in full, next to your diff, and look for:
   - sentences the change makes false, including "not yet", "can't" and "doesn't" notes about a gap you just closed
   - steps, button names, limits, times, defaults and error codes that moved
   - something new a reader would want to know, on this page or on another one
4. Fix the page. If it's still true, say why in a commit message:

   ```
   Docs-Reviewed: guides/ads, platforms/meta-ads: internal refactor, same results on screen
   ```

   Write one only after reading the page. The reason appears in the pull request, so "n/a" or "no docs needed" isn't one.

5. The map only knows the files pages declare. For a new feature or a renamed thing, also search the docs for the old name: `grep -rn "old name" packages/site/src/content/docs packages/skills`.

## Where facts come from

Check each claim in the code that does the work. A schema that accepts an option doesn't prove that anything uses it: follow it to the adapter, worker or view. Site copy, changelogs and code comments aren't evidence.

If the code and the intended behaviour disagree, document what the code does and tell the person you work for.

A fact that is a list or a number in code belongs in a generated region (`{/* generated:name */}`, filled by `packages/utils/src/generate-docs.ts`), so nobody has to remember it.

## Adding or editing a page

- Put it in `packages/site/src/lib/docs-nav.ts`, the only place that sets order and grouping. Give it header art in `packages/site/src/lib/docs-art.json`.
- Frontmatter has `title`, `description` and `sources`: the source files the hand-written text describes, as globs from the repo root. List the few files whose change would make the page wrong. A file that changes every week for other reasons makes people stop reading the warnings. Use `[]` when there are none.
- Write for someone doing a task. Say what to do, then what happens. Use the words on the screen, short sentences and "you". No sales language and no internal names. Run the `humanizer` skill on new text if you have it.
- Don't touch `llms.txt` or the `.md` versions. They are built from the same pages.
- Code samples are checked against the OpenAPI file and the SDK, so use real fields and the synthetic Northstar data.
- If a screen changed, retake its screenshot in light and dark from the `/demo` workspace. They're in `packages/site/public/docs/screenshots`.

## Before you push

```sh
bun run docs:check && bun run docs:impact
bun run --cwd packages/site build && bun run --cwd packages/site test && bun run site:check
```
