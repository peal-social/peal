---
name: Peal
description: Open-source marketing platform for teams and agents. Design system.
colors:
  canvas: "#ffffff"
  canvas-subtle: "#fafafa"
  surface-pill: "#f4f4f5"
  hairline: "#e6e8eb"
  rail: "#e4e4e7"
  ink: "#18181b"
  ink-muted: "#52525b"
  ink-faint: "#71717a"
  button-ink: "#27272a"
  button-ink-hover: "#3f3f46"
  code-surface: "#212124"
  accent-line: "#9a3412"
  signal-cobalt: "#415eee"
  signal-cobalt-deep: "#2840bd"
  agent-lavender: "#9278f5"
  telemetry-gold: "#ffca00"
  docs-dark-canvas: "#18181b"
  docs-dark-hairline: "#2e2e33"
typography:
  display:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "4rem"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-1.638px"
  closing:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "3.5rem"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-1.254px"
  headline:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-0.64px"
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: "-0.23px"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.5
  control:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.54
  code:
    fontFamily: "Roboto Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.54
rounded:
  thumb: "4px"
  control: "6px"
  frame: "8px"
  full: "9999px"
spacing:
  frame-inset: "8px"
  gutter: "32px"
  gutter-wide: "48px"
  section: "64px"
  hero: "160px"
components:
  button-primary:
    backgroundColor: "{colors.button-ink}"
    textColor: "{colors.canvas}"
    typography: "{typography.control}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 12px"
  button-secondary:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 12px"
---

# Design System: Peal

## Overview

Peal's public site is a white page ruled by hairlines. Two thin rails mark the edges of a 1280px column, and every section hangs between them. The product does the talking: light app windows and dark code blocks sit in soft gray frames, and the page around them stays black, white, and gray.

- One column, 1280px wide, with rails that run the whole height of the page.
- Left-aligned headings, one or two sentences beside them, then one picture of the product.
- Light, with two exceptions: the docs have a dark theme readers can switch on, and the enterprise page is always dark.
- Color comes from light beams in Peal's yellow, lavender, and blue, and from the product previews. Headings, buttons, and links are ink.

## Colors

Tokens live at the top of [`packages/site/src/styles/site.css`](packages/site/src/styles/site.css). Use them through Tailwind classes.

- **Page:** white for the home page and the docs, `#fafafa` for every other page. `BaseLayout` sets it with `surface`. Sections never paint their own background over the rails.
- **Ink:** `#18181b` for headings, `#52525b` for text, `#71717a` for the quietest labels. Nothing lighter carries text.
- **Lines:** `#e6e8eb` between sections and cells, `#e4e4e7` for the rails and the line between two sections.
- **Brand colors:** Signal Cobalt `#415eee`, Agent Lavender `#9278f5`, and Telemetry Gold `#ffca00` appear in the mark, in product previews, in the light beams, and in the announcement bar. They never fill a button.
- **Accent line:** `#9a3412`, for the one line above the home page's closing title.
- **Code:** `#212124` blocks on light pages. Code is the only dark surface.

## Typography

Inter for everything, Roboto Mono for code. Two weights: 400 for text, 500 for headings, labels, and controls.

| Role     | Size / line | Use                                          |
| -------- | ----------- | -------------------------------------------- |
| Display  | 64 / 73.6   | The home page title (48px on phones)         |
| Closing  | 56 / 61.6   | The home page's last title                   |
| Headline | 40 / 46     | Section titles and the other page titles     |
| Title    | 24 / 32     | The sentence beside a headline, plan names   |
| Body     | 16 / 24     | Text, card titles in 500                     |
| Label    | 14 / 21     | Eyebrows, table rows, checklists, the footer |
| Control  | 13 / 20     | Buttons and the navigation                   |

Only headings have letter spacing. Two short lines read better than one long one, so headings name their own line breaks on wide screens.

## Layout

- **Column:** `max-w-rail` (1280px) with a `px-gutter` margin of 32px on every screen, 48px on the pricing page from `1024px`.
- **Spine:** `spine.astro` separates two sections with 64px of space, a line above, a line below, and one line down the middle.
- **Headings:** `split-heading.astro` puts the title on the left and the supporting sentence on the right, with 64px above and below. They stack below `1024px`.
- **Frames:** a preview sits 8px inside its cell, with a 1px border and an 8px radius. Windows inside a frame may run off its right or bottom edge.
- **Lines:** they stop at the rails on the home page and run across the window on the other pages (`wide`).
- **Home page:** hero with five product tabs, the ten networks, a carousel of app screens, three cards about agents, one ad change from request to approval, three statements, the closing call.
- **Pricing page:** four plans and an Enterprise column without a price, four facts, the comparison by group, questions, the closing band.
- **Breakpoints:** `640px`, `768px`, `1024px`, `1280px`. Check a layout change at `390px`, `768px`, `1024px`, and `1440px`.
- **Touch:** controls give at least 40px to a finger. When the drawn control is smaller, add the `tap` utility.

## Elevation and shapes

- `shadow-button` and `shadow-button-primary` draw a control's edge with a 1px ring, so it keeps a whole-pixel size.
- `shadow-card` is for fields, menus, and small lifted cards. `shadow-window` is for a product window inside a frame.
- Radius: 6px for controls, 8px for frames and cards, 4px for thumbnails. Full rounding is for small tags and round icon buttons.

## Components

- **Light beams:** `light-beams.astro`, slanted light seen through ribbed glass, drawn with WebGL. It has four scenes: behind the home page hero, behind the ad approval window, along the bottom of the footer, and `night` for the enterprise page. It moves slowly, stops off screen, and is still for reduced motion. Text over it sits on a white panel. Don't add a scene to a page that already shows one next to it.
- **Announcement bar:** 48px, the beams' colors as one gradient, one line of ink text, and a close button.
- **Navigation:** 56px and sticky. On wide screens the bar leaves while the reader scrolls down and comes back when they scroll up. The docs keep theirs in place. The mark, then Product, Resources, Enterprise, Pricing, and Documentation, with GitHub, See demo, and Start for free on the right. Log in is in the phone menu and the footer. Menus open as one panel across the window, in titled columns. Below `1024px` a full-screen sheet lists the same links.
- **Buttons:** `button-link.astro`, primary or secondary, 32px high, 28px in the header. One primary button per view.
- **Text link:** `text-link.astro`, muted text with a small triangle.
- **Hero tabs:** five cells across the column. A 2px line shows how long until the next one. The rotation goes on after a click. It waits while the reader points at the panel, moves with the keyboard, or has it off screen, and there is none for reduced motion.
- **App window:** `showcase/app-frame.astro` draws Peal's app in light, with the labels, icons, and states the app really has. Show what a real workspace shows.
- **Code:** dark blocks in Roboto Mono. Samples use the published SDKs and are checked against the API.
- **Statements:** three panels, one open at a time. They state facts about Peal and never quote anyone.
- **Footer:** five columns whose headings share one gradient underline, a policies menu, Peal's name pressed into the page, and light beams along the bottom edge. "Cancel subscription" stays visible outside the menu, because French law asks for it.
- **Motion:** made with the `motion` library's plain JavaScript functions, through `play` in `lib/motion.ts`, which jumps to the last frame for reduced motion. Hover, focus, and press colors and the first paint of a text stay in CSS. Touch screens show hover styles too, so a tapped control answers. State changes take 150ms, menus and panels 200 to 350ms, with an ease-out or ease-in-out curve. What leaves goes before what arrives. Elements that enter fade in from a few pixels away. Move things with `opacity` and transforms, never loop a `clip-path`, never blur a large shape, and turn all of it off for reduced motion. The header's timings are in `lib/menu-motion.ts`, and the phone menu's in `lib/mobile-sheet.ts`.
- **Hero text:** the headline and the line under it come in a few words at a time, once, in under 1.5 seconds. Nothing else on the page waits for a script before it shows.
- **Post cover:** `zoom-cover.astro` opens the cover of a post larger over the page, in 300ms, 20px from the edges of the window. A click, the close button, or Escape puts it back.
- **Closing band:** `closing-band.astro`, a hatched strip with one title and one button, at the end of every page except the home page, the docs, and the legal pages.
- **Support chat:** a round button at the bottom right of every page. Any link with `data-support-chat` opens the same chat.
- **Analytics notice:** one question with `Decline` and `Accept` in the same style, because refusing must be as easy as accepting. "Analytics settings" in the footer brings it back.
- **Brand logos:** official marks from `@peal/ui/icons`, drawn with `brand-logo.astro` in one color. Never redraw a mark.
- **People and photos:** the Northstar Coffee team and photos in `public/images/northstar` are generated, and the people don't exist. Use them only as users inside product demos, never next to a quote, a review, or a customer story.

## Voice

- The headline is **Turn agents into marketers**. The line under it is **Open-source marketing platform for teams and agents to publish posts, run ads, and see what works.** Use both word for word.
- Write to one reader, as "you". Say what they can do, then how Peal helps. Short, plain sentences in sentence case.
- Use the words on the screen ("Rollback", "Live verified", "Remove links for X"). Keep code names such as `HumanSessionRequired` for docs and code samples.
- Check every claim in the code that does the work before you publish it. If a number can come from `@peal/ui/marketing`, import it. Example data is invented and uses Northstar Coffee.
- Name the thing in a heading. Skip slogans, "not this, but that", and three-part lists written for rhythm. End on the last fact.
- No customer quotes, logos, usage numbers, or rankings that don't exist.

## Don't

- Don't add other gradients, glows, textures, ASCII art, or illustrations. Use the light beams, or show the product.
- Don't use pill-shaped buttons, colored buttons, or dark sections on a light page.
- Don't put a drop shadow on a grid cell.
- Don't publish a testimonial that a real customer hasn't approved.

## Webapp (`packages/app`)

The sections above describe the public site. The app shares its brand colours, marks, and voice, and follows the rules below for everything else. Blue marks what is selected or in focus. It never fills a button in the app: actions are ink.

A screen shows what someone needs to decide or act on, and nothing else. Before adding a line of help, a count, a badge, or an option, ask what someone would do differently without it. If the answer is nothing, leave it out. State a fact once per screen.

### App foundations

Colours and shadows live in [`packages/ui/src/tokens/colors.css`](packages/ui/src/tokens/colors.css), and type, motion, and the Tailwind names in [`packages/app/src/styles/app.css`](packages/app/src/styles/app.css). Use them through Tailwind classes.

- **Typefaces:** Inter Variable with its optical-size axis, and Geist Mono for code, keys, tokens, and URLs only. `packages/app/src/main.ts` loads both from the bundle, so every machine renders the same faces. Numbers use Inter with `tabular-nums`.
- **Neutrals:** `ui-bg-*`, `ui-fg-*`, and `ui-border-*`, which change with the theme. The page is `ui-bg-subtle`, and what sits on it is `ui-bg-base`. Raw palette classes (`gray-*`, `zinc-*`) are for data such as logo colours.
- **Contrast:** text is at least 4.5:1 and large text 3:1 in both themes. `ui-fg-muted` is the lightest text colour allowed.
- **Where values differ from the system they come from:** blue and lavender are Peal's own, and a few text and pressed colours are darker or lighter to reach that contrast. Nothing else differs, so check the source before you change a token.
- **Focus:** every control shows a ring from the `shadow-borders-*` and `shadow-buttons-*-focus` tokens on `focus-visible`. A heading that only receives focus for screen readers shows none.

| Role                                    | Classes                                        |
| --------------------------------------- | ---------------------------------------------- |
| Page title (one h1), 18px               | `h1-core`                                      |
| Section, card, dialog title, 16px       | `h2-core`                                      |
| Row title, field label, button          | `txt-compact-small-plus`                       |
| Body                                    | `txt-compact-small`, `txt-small` when it wraps |
| Badge, axis, key, hint                  | `txt-compact-xsmall`                           |
| Figure, 24px, 18px where space is short | `txt-figure`, `h1-core tabular-nums`           |

Corners: `rounded-lg` for cards, tables, dialogs, and menus, `rounded-md` for buttons, fields, and tabs, `rounded-full` for dots, meters, and today's date. A surface has `shadow-elevation-card-rest`, which draws its hairline too. A card never holds another card; separate its parts with space or a hairline. Labels use sentence case, and no label sits above a heading in capitals.

**Motion** says where something came from, and is over in 250ms. The classes are `motion-backdrop`, `motion-dialog`, `motion-drawer-left`, `motion-drawer-right`, `motion-menu`, and `motion-toast`. Menus and drawers leave the way they came. A dialog leaves at once, because its form is emptied in the same step, and `pealScrim` fades the shade behind it. Hover and focus use `transition-fg`. All of it is off for people who asked for less motion.

### App components

- **Buttons:** `primary` is ink and there is one per view, in the page header. `secondary` is for row actions, `ghost` for the quieter one of a pair, and `danger` is solid red for something that can't be undone. The main action of a group is the last one on the right: `Cancel` then `Save`, `Request changes` then `Approve`. Sizes are `sm` (28px), `md` (32px), and `lg` (40px). A finger always gets 44px.
- **Checkboxes:** `pealCheckbox` beside its own label, or `pealCheckMark` inside a row that is itself the checkbox. Consent to terms comes right above the button it is for.
- **Page header:** the title on the left and the page's actions on the right. No line below the title. On a phone the actions wrap below the title when they don't fit.
- **Networks:** `pealPlatformIcon`, `pealPlatformLabel`, `pealPlatformAvatar`, and `pealAdNetworkLabel` show a network by its mark in the text colour, drawn with `pealBrandLogo`. Don't use initials or coloured dots. An icon without its name needs an accessible name.
- **Choices:** `pealTabs` when the choice swaps the content below it, `pealSegmented` for a setting with a few values, `pealSelect` for longer lists. Selected chips are blue-tinted, never filled.
- **Toolbar:** `pealToolbar` holds the tabs on the left, then the search field and one select per filter. No filter builder and no display options. Settings lists show their toolbar above 10 rows, and Publish shows its order select above 10 posts. An empty list has no toolbar.
- **Tables:** rows share one bordered `pealTable` with hairlines and a column header from `md` up. There is a footer only while more rows can be loaded. A row shows its name and what sets it apart from the others; everything else is on the page it opens or in its `⋯` menu. A row with more under it, such as an open log, sits in `pealTableRowGroupClass`, so the hairline comes after the whole of it. On a phone the row's name takes the full width.
- **Widgets:** Overview has `pealWidgetRow`s of three cells. A cell has a title, one figure, "View all", and up to five one-line rows. When it is empty, its text starts where the first row would. They sit side by side from `xl` and stack below it. Nothing is approved or revoked from a widget.
- **Settings:** `pealSettingsGroup` puts settings in one bordered box, one row each: what it is on the left, its control on the right. Help text is for what the title can't say. "Save changes" appears when there is something to save. What few people set sits in a closed disclosure.
- **Charts:** the metric tabs above the chart are its title. Gridlines are at round values with their labels in a left gutter, dates placed under their points, and red only for errors.
- **Status:** a badge for a state someone should notice. A healthy state is plain muted text, or nothing.
- **Dialogs:** `pealModal` opens near the top of the window. The footer has `Cancel` as a ghost button, then the action. Opening one closes the navigation drawer. One sentence of text, unless the law or a network asks for more.
- **Notifications:** one at a time, and a warning or an error isn't replaced by the next one. There is none for what the screen already shows, such as a new theme or a key in its own dialog. On a phone they sit under the top bar. When a part of the workspace doesn't load, one notification with "Try again" stays until it has loaded or someone closes it. Each failure shows once: while that notification is up the page has a muted "–" where the content would be, and once it is closed a muted line with the same button, never an empty state; an error about a form stays by the form and has no notification.
- **Pages outside the dashboard:** invitations, app consent, dead links, and load errors use `pealStandaloneCard`: the mark, a title, one sentence, and full-width `lg` buttons.
- **Sign-in:** the form on the left and, from `lg`, the light beams of the site on the right (`AuthLightBeams.ts`), with the headline and "Open-source marketing platform for teams and agents to publish posts, run ads, and see what works." under them. No ASCII artwork in the app.
- **Errors from other services:** say what happened to the person's request and what to do next. The service's own words go to the log: they can hold keys and ids.
- **Empty states:** `pealEmptyState` has an icon, says what is missing ("No posts yet"), and offers the one action that fills it. A filter with no results says "No matching posts" and offers to clear it.

Some text stays whatever the space: what a network requires us to show, consent and withdrawal wording, prices and what they include, and the full content of a post above its Approve button.

### App navigation

- **One flat list of 6 workspace items:** `Overview` · `Publish` (list, calendar, and queue views, and the composer) · `Media` · `Analytics` · `Ads` · `Settings`. A count shows only for ad changes waiting for approval.
- **Sidebar:** 220px wide, with 28px rows. The workspace menu and search (`⌘K`) are at the top. The docs, the AGPL source link, and Peal's mark are at the bottom. The workspace menu holds the workspaces, account settings, and log out. Below `lg` the sidebar is a drawer.
- **Top bar:** 52px, with the workspace and the page's name, and connection alerts on the right. On a phone it shows the workspace alone, because the page's title is right below.
- **Grouped settings navigation:**
  - **Workspace:** `General` · `Connections` · `Members` · `Billing` · `Security`.
  - **Developers:** `API Keys` · `OAuth` · `MCP` · `Webhooks` · `Logs`.
  - **Account (`/account/settings/*`):** `General` · `Security` · `Appearance` · `Notifications`.
- **Light, dark, and system themes:** Neutral surfaces driven by semantic CSS custom properties (`:root` + `.dark` in [`packages/ui/src/tokens/colors.css`](packages/ui/src/tokens/colors.css)), zero raw HTML injection, zero React dependencies.
