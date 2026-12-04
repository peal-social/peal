# peal-sdk

Generated TypeScript SDK (`@peal-social/sdk`). Never edit `src/generated/*` or `types/*`; regenerate with `bun nx run peal-sdk:generate`. Digest drift (`test/generated.test.ts`), zero runtime dependencies, published manifest, and TypeScript 6 pin (`scripts/repo-invariants.test.ts`) are enforced by tests.

## Judgment

- Keep `devDependencies.typescript` pinned to `6.x` until `@hey-api/openapi-ts` supports TypeScript 7 (it uses TS JS APIs removed in TS 7).
- Keep `tsconfig.json` standalone (DOM lib, no `exactOptionalPropertyTypes`) so generated code matches consumer environments.
- Breaking caller changes require a major version bump (legacy `peal-sdk` is deprecated).
