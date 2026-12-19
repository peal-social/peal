import path from "node:path";

/** Absolute path to the Peal monorepo root (`packages/utils/src/lib` -> 4 levels up). */
export const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
