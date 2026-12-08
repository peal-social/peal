// Generates the SDK from the public API's OpenAPI document with hey api
// (`openapi-ts.config.ts`), writes the document's API version beside it
// (`src/generated/version.ts`, which every call sends as `peal-version`),
// then records the document's SHA-256 beside the output, so the tests, and
// CI's plan, see when the document changed and the SDK was not generated
// again.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { $ } from "bun";

const root = path.join(import.meta.dirname, "..");
const document = path.join(root, "..", "peal-contract", "out", "openapi.json");

await $`bunx --bun openapi-ts`.cwd(root);

// openapi-ts empties src/generated, so the version is written after it on
// every run, and before the declarations so types/ has it.
const parsed: unknown = JSON.parse(readFileSync(document, "utf-8"));

const hasApiVersion = (
  value: unknown
): value is { readonly info: { readonly version: string } } =>
  typeof value === "object" &&
  value !== null &&
  "info" in value &&
  typeof value.info === "object" &&
  value.info !== null &&
  "version" in value.info &&
  typeof value.info.version === "string";

if (!hasApiVersion(parsed)) {
  throw new Error(`${document} has no info.version`);
}

writeFileSync(
  path.join(root, "src", "generated", "version.ts"),
  [
    "// Written by scripts/generate.ts from the document's info.version: never edit it.",
    "",
    "/** The API version this SDK was generated for, sent with every call as `peal-version`. */",
    `export const apiVersion = ${JSON.stringify(parsed.info.version)};`,
    "",
  ].join("\n")
);

// The declarations clients type-check against, whatever their own settings.
await $`rm -rf types`.cwd(root);

await $`bunx tsc -p tsconfig.types.json`.cwd(root);

const digest = createHash("sha256")
  .update(readFileSync(document))
  .digest("hex");

writeFileSync(
  path.join(root, "src", "generated", "openapi.sha256"),
  `${digest}\n`
);

console.log(
  `Generated src/generated from ${path.relative(root, document)} (${digest.slice(0, 12)})`
);
