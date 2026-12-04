# peal-emails

React Email templates. Token parity (`test/theme.test.ts`), HTML size caps, `lang`, decorative `alt=""`, Outlook fallback (`peal-still`), sample/preview exhaustiveness (`test/samples.test.ts`), no `@react-email/*`, no `dangerouslySetInnerHTML`, and no `process.env` are enforced by tests.

## Mail-client judgment

- Import components from `react-email` only; keep eager `react-dom/server` import in `src/render.tsx` and a single `<style>` block (`enhancements.ts`).
- Put cell padding on `tdClassName` / inline styles, override React Email defaults explicitly, and keep one string child per paragraph so React emits no comment nodes (`<!-- -->`) that break mail clients.
- Hand-craft the plain-text part with the primary action URL first.
- Never remove published asset filenames (`test/assets.test.ts`), and keep welcome copy free of prices or Cloud-only claims.
- Keep `react-email` and `@react-email/ui` versions updated together.
