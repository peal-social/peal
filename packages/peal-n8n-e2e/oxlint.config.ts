import { defineConfig } from "oxlint";

import root from "../../oxlint.config.ts";
import { sdkInstalled } from "./scripts/sdk.ts";

// Oxlint lints each file with its nearest config alone, so this extends the
// root config and repeats the properties that extends doesn't carry over.
// The run imports `@distilled.cloud/n8n`: until it is installed, src/ is
// left out, as its typecheck is (scripts/sdk.ts).
export default defineConfig({
  env: root.env ?? {},
  extends: [root],
  ignorePatterns: [
    ...(root.ignorePatterns ?? []),
    ...(sdkInstalled() ? [] : ["src/**"]),
  ],
});
