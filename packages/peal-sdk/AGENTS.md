# peal-sdk

The TypeScript SDK, generated from the public API's OpenAPI document by hey
api. What it is and how to use it is in the [README](README.md).

- Never edit `src/generated/` or `types/` by hand: change the contract
  (`packages/peal-contract`), then run `bun nx run peal-sdk:generate`, which
  writes the document first, then the client, its declarations and
  `src/generated/openapi.sha256`. Commit all of it with the contract's
  change: `test/generated.test.ts` and CI's plan fail while the digest and
  the document part.
- Only `src/index.ts` (`createPeal`), `scripts/generate.ts` and
  `openapi-ts.config.ts` are written by hand.
- The generator runs on TypeScript 6 (this package's own `typescript`):
  hey api calls the compiler's JavaScript API, which TypeScript 7 does not
  have (under 7 it fails on `ts.SyntaxKind`). Keep it on 6 until hey api
  runs on 7; Dependabot ignores TypeScript majors for that reason.
- The package depends on no other package of the workspace, and has no
  runtime dependency: the fetch client is generated into it. Its tests read
  the contract's document as a file.
- Its `tsconfig.json` stands alone (the DOM library, no
  `exactOptionalPropertyTypes`), because the generated client does not
  pass the workspace's options; the root lint and format checks skip the
  generated folders.
- Nothing builds a `dist/` yet: consumers in the workspace run `src/` and
  type-check against `types/`. Publishing it to npm needs that build first.
