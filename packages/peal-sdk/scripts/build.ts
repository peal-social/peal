// Builds the package npm gets, in dist/: the SDK compiled to JavaScript
// (ES modules) with its declarations (tsconfig.build.json, on this
// package's TypeScript 6), the published package.json (scripts/manifest.ts),
// and the README, the changelog, the licence and its notice. The release
// workflow packs and publishes dist/ as it is.
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { $ } from "bun";

import {
  createPeal,
  defaultBaseUrl,
  MediaWaitError,
  waitForMedia,
} from "../src/index.ts";
import { publishedManifest } from "./manifest.ts";

// The client sends to Peal Cloud by default: a stub fetch records where.
const sentTo: string[] = [];

const recordingFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  sentTo.push(new Request(input, init).url);

  return await Promise.resolve(Response.json({}));
};

// Bun's `typeof fetch` adds `preconnect`: the global one is attached.
const fetch: typeof globalThis.fetch = Object.assign(recordingFetch, {
  preconnect: globalThis.fetch.preconnect,
});

await createPeal({ apiKey: "peal_synthetic_build", fetch }).workspace.get();

const exportedSurface = [
  sentTo.length === 1 && sentTo[0]?.startsWith(defaultBaseUrl) === true,
  new MediaWaitError("synthetic", {
    code: "timeout",
    mediaId: "m-1",
  }) instanceof Error,
  waitForMedia.length >= 0,
];

if (!exportedSurface.every(Boolean)) {
  throw new Error("SDK exported surface check failed");
}

const root = path.join(import.meta.dirname, "..");
const dist = path.join(root, "dist");

rmSync(dist, { force: true, recursive: true });

await $`bunx tsc -p tsconfig.build.json`.cwd(root);

writeFileSync(
  path.join(dist, "package.json"),
  `${JSON.stringify(
    publishedManifest(readFileSync(path.join(root, "package.json"), "utf-8")),
    undefined,
    2
  )}\n`
);

for (const file of ["README.md", "CHANGELOG.md", "LICENSE", "NOTICE"]) {
  copyFileSync(path.join(root, file), path.join(dist, file));
}

console.log(`Built ${path.relative(root, dist)}`);
