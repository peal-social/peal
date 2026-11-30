// Generates the SDK from the public API's OpenAPI document with hey api
// (`openapi-ts.config.ts`), then records the document's SHA-256 beside the
// output, so the tests, and CI's plan, see when the document changed and the
// SDK was not generated again.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { $ } from "bun";

const root = path.join(import.meta.dirname, "..");
const document = path.join(root, "..", "peal-contract", "out", "openapi.json");

await $`bunx --bun openapi-ts`.cwd(root);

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
