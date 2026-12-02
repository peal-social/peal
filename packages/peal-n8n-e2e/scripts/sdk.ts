// The SDK the run drives n8n with. It comes from distilled's registry, pinned
// by commit like every distilled package, and the pinned commit does not
// serve it yet: until scripts/upstream-builds.ts adds it to package.json,
// the run skips, and lint and typecheck leave src/ out.
import { createRequire } from "node:module";

export const sdk = "@distilled.cloud/n8n";

/** Whether this package resolves the SDK. */
export const sdkInstalled = (): boolean => {
  try {
    createRequire(import.meta.url).resolve(sdk);

    return true;
  } catch {
    return false;
  }
};
