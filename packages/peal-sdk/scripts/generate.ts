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

type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

const isRecord = (value: unknown): value is Readonly<Record<string, Json>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Read before `parsed` is narrowed to its version below.
const paths = isRecord(parsed) && isRecord(parsed.paths) ? parsed.paths : {};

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

// The operations the server does not answer again from a kept answer
// (`x-peal-replay`), which the client does not send again by itself.
const methods = ["get", "put", "post", "patch", "delete"] as const;

const notReplayed = Object.entries(paths).flatMap(([template, item]) =>
  methods.flatMap((method) => {
    const operation = isRecord(item) ? item[method] : undefined;

    return isRecord(operation) && operation["x-peal-replay"] !== undefined
      ? [`${method.toUpperCase()} ${template}`]
      : [];
  })
);

writeFileSync(
  path.join(root, "src", "generated", "replay.ts"),
  [
    "// Written by scripts/generate.ts from the document's x-peal-replay: never edit it.",
    "",
    "/**",
    " * The operations, as `METHOD /path/{template}`, that the server runs again",
    " * rather than answer from the first answer when they are sent again under",
    " * the same idempotency key, or that keep nothing for the key.",
    " */",
    "export const notReplayed: ReadonlySet<string> = new Set([",
    ...notReplayed.map(
      (operation: string) => `  ${JSON.stringify(operation)},`
    ),
    "]);",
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
