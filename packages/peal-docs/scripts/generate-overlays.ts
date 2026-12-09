// Writes or verifies `packages/peal-docs/overlays/generated/*.yaml`.
// Usage:
//   bun scripts/generate-overlays.ts --write
//   bun scripts/generate-overlays.ts --check
import path from "node:path";

import { docsPkgRoot, runGeneratedFileSync } from "./lib/cli-utils.ts";
import { generatedOverlays } from "./lib/overlays.ts";

const args = new Set(process.argv.slice(2));

runGeneratedFileSync(generatedOverlays(), {
  baseDir: path.join(docsPkgRoot, "overlays", "generated"),
  modeCheck: args.has("--check"),
  modeWrite: args.has("--write"),
  outOfDateMessage:
    "Generated OpenAPI overlays are out of date. Run `bun scripts/generate-overlays.ts --write`",
});
