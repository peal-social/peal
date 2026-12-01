# peal-contract

The public HTTP API over the domain models, and the plain value modules the
site, the docs and peal-ui read. What it holds is in the
[README](README.md); the layout and dependency rule in
[`packages/peal-domain/README.md`](../peal-domain/README.md).

- It depends on `peal-domain-shared` and `effect` only, never on a model.
  Where the API promises what a model also says (a page size, a range of
  days, a retention period), the contract declares its own value, and the
  server's `test/Contract.test.ts` pairs the two: add the pair with the
  value.
- Platform options and time zones stay loose here (an open record, a
  string); the server decodes them with the model's own schemas and answers
  `InvalidRequest` with the path.
- Names are the models' words, prefixed where a model's own word would be
  ambiguous outside it (`SocialAccountNotFound`, `MediaNotFound`,
  `ConnectLinkNotFound`). Each error is a class in `Errors.ts`'s style with
  its status; an endpoint declares every rejection it may answer, as the
  server answers an undeclared one with a 500.
- Every endpoint is under `/api/v1`, takes `Peal-Workspace`, and a
  changing one `Idempotency-Key`; `test/OpenApi.test.ts` lints the
  document for these and fails while `out/openapi.json` is stale.
- A change to the API is a change to its document and the SDK in the same
  change: `bun nx run peal-sdk:generate` (which runs
  `peal-contract:generate` first). Mark a retired endpoint with
  `Deprecation.ts` before removing it; once there are users, breaking an
  endpoint needs a new version day (`Version.ts`).
- The value modules (`rate-card`, `data-processing`, `platform` and the
  others) keep their kebab-case file names and plain TypeScript: the site,
  the docs and peal-ui import them by path. A change to the rate card or
  the data-processing registry also changes the pages that show them (the
  root guide's "Docs and marketing site").
