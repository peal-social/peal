import { createRequire } from "node:module";

import { defineConfig } from "oxlint";
import vitest from "ultracite/oxlint/vitest";

import root from "../../oxlint.config.ts";

// Oxlint lints each file with its nearest config alone, so this extends the
// root config and repeats the properties that extends doesn't carry over.
// n8n's own lint (`n8n-node lint`, the `check` target) runs beside it, on
// every `.ts` file, and refuses any import a node may not make: so the
// configs are `.mts`, which it leaves alone (packages/peal-n8n/AGENTS.md).
// The end-to-end run imports `@distilled.cloud/n8n`, which distilled's
// registry does not serve at the pinned commit yet: until it is installed,
// e2e/ is left out, as its typecheck is (scripts/typecheck-e2e.mts).
const sdkInstalled = (): boolean => {
  try {
    createRequire(import.meta.url).resolve("@distilled.cloud/n8n");

    return true;
  } catch {
    return false;
  }
};

export default defineConfig({
  env: root.env ?? {},
  extends: [root, vitest],
  // The file n8n's CLI writes, which its strict mode compares with its own.
  ignorePatterns: [
    ...(root.ignorePatterns ?? []),
    "eslint.config.mjs",
    ...(sdkInstalled() ? [] : ["e2e/**"]),
  ],
  overrides: [
    {
      // n8n loads each node and credential by its file name, and its own lint
      // requires the class to be named after it: `Peal.node.ts` holds `Peal`.
      files: ["**/*.node.ts", "**/*.credentials.ts"],
      rules: { "unicorn/filename-case": "off" },
    },
    {
      // n8n calls a node's hooks, load-option and webhook methods with its
      // execution context as `this`. It loads nodes with require(), unbundled.
      files: ["nodes/**"],
      rules: { "oxc/no-this-in-exported-function": "off" },
    },
    {
      // n8n types every request hook as returning a promise, whether or not
      // it awaits anything, and awaits the promise each one returns.
      files: ["nodes/Peal/hooks.ts"],
      rules: { "eslint/require-await": "off" },
    },
    {
      // The one boundary with untyped data, n8n's parameters and Peal's JSON.
      // n8n Cloud refuses runtime dependencies, so there is no schema library:
      // these readers check each shape and return typed values.
      files: ["nodes/shared/parse.ts"],
      rules: {
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unknown-returns": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
      },
    },
  ],
});
