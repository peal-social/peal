# peal-ui

The design system, shipped as sources that apps compile (the web app, the
site, the blog, and the docs for what they import). DESIGN.md, at the
repository's root, is what it looks like; read it before changing a
component.

## Components, recipes and tokens

- Design tokens live in `src/styles/tokens.css` (and `globals.css`), light only
  (no `dark:` class). `nx run peal-ui:test` compares its colour tables and
  radius with `DESIGN.md`.
- Framework-agnostic visual recipes live in `src/recipes/*` (`cva` variants and
  Tailwind class strings, zero React and zero Effect UI imports). Both
  renderers consume them so the Astro marketing/blog sites and the Effect UI
  web app never drift:
  - `src/components/*`: React/Astro components (shadcn/ui's look on ui-sdk's
    behaviour) for `peal-site` and `peal-blog`.
  - `src/effect/*`: Effect UI components (`effect/ui/html` and `effect/ui/kit`,
    plus `icon`, `peal-mark` and `brand-mark`) for `peal-web`.
- ui-sdk renders a control's native input, the one a form submits, beside
  the control (a checkbox's and a switch's after it, a select's after its
  parts), absolutely positioned and visually hidden. The component wraps
  them in a `relative` box of its own (`checkbox-control`,
  `switch-control`, `select-control`), or the input is laid out against a
  distant ancestor and stretches the page below a scrolling panel's fold.
  A checkbox's and a switch's box is the `peer` a label reads
  (`peer-has-disabled`). A select's is a `span` styled `block`, valid
  wherever a select sits, and `Select`'s `className` styles it: in a flex
  row the box, not the trigger, is the row's item, so a width that reads
  the row (`w-full sm:w-48`, `flex-1`) goes on `Select` and the trigger
  takes `w-full`; a fixed width (`w-44`) may stay on the trigger. A new
  component with such an input does the same, and joins
  `test/hidden-inputs.test.ts`.
- Tests run under vitest on Node without a DOM: keep logic in pure
  functions and the DOM glue thin.

## The site's consent and measurement

The site, the docs and the blog ask and measure through one module, the
same on all three:

- `src/lib/site/consent` is the consent notice (`<peal-consent>`, a custom
  element in its light DOM, built with `document.createElement`, styled
  by `src/styles/consent.css` in plain CSS on the tokens, since the docs
  do not compile peal-ui's classes), its answer and its pixel cookie
  (`cookie-art.ts`, pure frames on a 2D canvas). `start.ts` is the one
  script each layout loads up front: without a `<peal-consent>` on the
  page it does nothing.
- One answer cookie, `peal.consent` (`1.<a|r>.<day>`, 183 days, on the
  parent domain when configured), is the one source of truth: the
  notice writes it (`cookies.ts`, through `js-cookie`) and dispatches
  `peal:consent` (`ConsentAnswered`); measurement brings PostHog's own
  consent in line with it on every load.
- `src/lib/site/measurement` is the measurement: settings read at build or
  start (`settings.ts`, off unless a key and a host are both set), the
  SDK's options (cookieless before an answer and after a refusal, one
  cookie once allowed), Peal's own events (`events.ts`, enums and counts
  only) and web vitals (`web-vitals.ts`). Only `measurement/sdk.ts`
  imports `posthog-js` (its slim, no-external build), behind a dynamic
  import; a test reads `src/` for it. `posthog-js` moves with the web
  app's and the `@posthog/*` packages the root `overrides` pin.
- Every event goes through `sanitize.ts`'s allowlist of event names and
  property keys: ids, enums, numbers and booleans, the page's address
  without its query, the referrer's domain alone and three campaign
  labels, recomputed from the page; never a text someone typed, a title,
  a person's properties or an address. A test refuses the server's
  `refusedKeyWords`. Event names are persisted for whoever queries
  PostHog: add, never rename.
- Budgets, gzip: the up-front script and what it imports statically
  2 kB, the notice (code, art and styles) 10 kB, the measurement chunk
  70 kB. The end-to-end run measures them on the site's build.
- `package.json`'s `sideEffects` lists `consent/start.ts` and
  `consent/element.ts`, which run for their effect: without them the
  bundlers drop the import.

## The support chat

- `src/lib/support` is the support chat (DESIGN.md, "Support chat"), the
  same on the app, the site, the docs and the blog: `<peal-support>`
  (`launcher.ts`, in its light DOM, styled by `src/styles/support.css`),
  its pixel bubble for the site and the blog (`launcher-art.ts`, pure
  frames on a 2D canvas) or lucide's message-circle for the app and the
  docs (`data-art`), its
  settings (`settings.ts`: a Crisp website's id, off when unset) and the
  glue to Crisp (`crisp.ts`). Crisp's script loads only once the launcher
  is pressed (or `[data-support-open]` is clicked), or for a browser whose
  cookie names a conversation; nothing else on a page reaches Crisp.
  `start.ts` is what the site's, the docs' and the blog's layouts load:
  without a `<peal-support>` it does nothing. The app makes the element
  itself (`SupportLauncher`) and forgets the conversation at sign-out
  (`forgetConversation`: Crisp's `session:reset` where it is loaded, then
  its cookie expired in every case, as the app loads a new page at once).
- Only the app names a person (`data-source="app"`): the site, the docs
  and the blog set no email. The app sets the account's email with the
  server's signature (`GET /api/me`'s `supportChat.emailSignature`, an
  HMAC-SHA256 under `PEAL_CRISP_IDENTITY_SECRET`, `identityCommandsOf`:
  `["set", "user:email", [email, signature]]`), or the email alone where
  the server holds no secret. With the secret set and identity
  verification on in Crisp's settings, a chat's verified mark is what
  support trusts; an unverified email, which anyone can set from a page's
  console, proves nothing.
- Crisp's window takes Peal's colours and Geist through `support.css`,
  over the variables Crisp sets on `.crisp-client` and the attributes its
  markup carries (`[data-chat-status]`, `[data-maximized]`), never its
  hashed class names: check them on a Crisp upgrade, in a browser.
- The launcher's script imports neither Effect nor peal-contract (gzip:
  under 4 kB, its styles included). `conversationCookieSeconds` is the
  registry's `supportCookie`, which a test compares.
- `sideEffects` lists `support/launcher.ts` and `support/start.ts`.

## The pixel glow and the emails' art

- `src/lib/pixel-glow.ts` is the pixel glow's geometry (DESIGN.md, "Pixel
  glow"), pure: `components/pixel-glow.tsx` draws it on a canvas, and
  `scripts/email-art` draws the emails' header, foot and mark from it, the
  app's `icon.svg` and `tokens.css` into `packages/peal-emails/src/assets/`.
  It writes there by path: an import between the two packages would make
  every change of the design system one of the server's.
- After a change to any of them, run `bun nx run peal-ui:email-art` and
  commit the files. `test/email-art.test.ts` compares the committed bytes
  with fresh ones, which is why the script writes GIF, PNG and deflate
  itself: what `node:zlib` or an image library writes changes with the
  processor or the version. It allows `header.gif` 200 kB, each PNG 4 kB.
