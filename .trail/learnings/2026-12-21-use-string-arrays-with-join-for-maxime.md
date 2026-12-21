---
title: Use string arrays with join for indented code inside MDX CodeTabs
author: Maxime
date: 2026-12-21
branch: fix/site-bfcache-search-snippets-and-agent-md
id: l-34cc0ca0
scope: repo
status: active
src: agent
touches:
  - packages/site/src/components/docs/api-endpoint.astro
  - packages/site/src/components/docs/docs-sidebar.astro
  - packages/site/src/components/primitives/command-search.astro
  - packages/site/src/components/site-header.astro
  - packages/site/src/content/blog/human-approved-ads-change-sheets.mdx
  - packages/site/src/content/blog/introducing-peal-v2-control-plane.mdx
  - packages/site/src/content/blog/self-hosting-peal-in-two-containers.mdx
  - packages/site/src/content/changelog/v2-0-0-peal-v2-clean-slate-launch.mdx
  - packages/site/src/content/docs/platforms.mdx
  - packages/site/src/layouts/base-layout.astro
---

## Decided
- Use `code: ["line 1", "    line 2"].join("\n")` inside `<CodeTabs tabs={[...]}>` props in `.mdx` files rather than multiline backtick template literals.

## Tried and ruled out
- Multiline template literals inside `<CodeTabs tabs={[{ code: `...` }]}>` in `packages/site/src/content/blog/introducing-peal-v2-control-plane.mdx` and `packages/site/src/content/blog/human-approved-ads-change-sheets.mdx`: `bun run fmt` (`oxfmt`) strips leading whitespace on continuation lines inside MDX JSX array props, turning valid Python snippets into `IndentationError`.

## In the code
- `packages/site/src/content/blog/introducing-peal-v2-control-plane.mdx`
- `packages/site/src/content/blog/human-approved-ads-change-sheets.mdx`
- `packages/site/src/content/changelog/v2-0-0-peal-v2-clean-slate-launch.mdx`
- `packages/site/test/site.test.ts`
