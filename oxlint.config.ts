import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";

import { alchemyPackages, generated, parked } from "./oxfmt.config.ts";

export default defineConfig({
  env: core.env ?? {},
  extends: [core, antiSlop],
  // The packages written to Alchemy's conventions, and the parked ones (see
  // oxfmt.config.ts).
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    ...generated,
    ...alchemyPackages,
    ...parked,
  ],
  // Rules that read types, through tsgolint: floating promises, unsafe `any` and the like.
  options: { typeAware: true },
  overrides: [
    {
      // `scripts/test-preload.ts` implements Chai's untyped `assert` runtime
      // bridge for `@effect/vitest` under `bun test`, where assertions inspect
      // arbitrary test values with runtime `typeof`/property checks.
      files: ["scripts/test-preload.ts"],
      rules: {
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
        "typescript/strict-boolean-expressions": "off",
      },
    },
  ],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["**/.repos/**", ".repos/**"],
            message:
              "Vendored repositories under .repos/ are read-only reference material; import from package dependencies.",
          },
        ],
      },
    ],
    // Oxlint reports any call to a function named `…Error`, so it flags the
    // `Schema.TaggedError<Self>()(…)` factory that every error is declared
    // with. unicorn/new-for-builtins still requires `new Error()`.
    "unicorn/throw-new-error": "off",
  },
});
