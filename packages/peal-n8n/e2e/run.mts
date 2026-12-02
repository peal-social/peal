// `bun nx run peal-n8n:e2e`: the node in a real n8n, against the server's
// local entry (`n8n.mts`). It needs `@distilled.cloud/n8n`, which comes
// from distilled's registry pinned by commit like every distilled package:
// until the pinned commit serves it, the run says so and skips.
import { createRequire } from "node:module";

const sdk = "@distilled.cloud/n8n";

const installed = (): boolean => {
  try {
    createRequire(import.meta.url).resolve(sdk);

    return true;
  } catch {
    return false;
  }
};

if (installed()) {
  await import("./n8n.mts");
} else {
  process.stdout.write(
    `Skipped: ${sdk} is not installed. distilled's registry does not serve it at the commit the workspace pins yet; scripts/upstream-builds.ts adds it once it does.\n`
  );
}
