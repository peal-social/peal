// A workspace's pages read their membership by the address's first
// segment, as the access model's `Members` view is keyed: the workspace's
// id. An address a page writes from the workspace's slug opens "Page not
// found" (a new workspace's setup step did, the end-to-end run found), so
// no page or component writes one.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "@effect/vitest";

const src = fileURLToPath(new URL("../../src", import.meta.url));

const sourcesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name))
    .map((entry) => `${entry.parentPath}/${entry.name}`);

// `workspacePath(membership.slug…)`, `setupChannelsPath(workspace.slug)`.
const fromSlug =
  /\b(?:workspacePath|setupChannelsPath)\(\s*\w+(?:\.value)?\.slug\b/u;

describe("the addresses pages write for a workspace", () => {
  it("hold its id, never its slug", () => {
    const sources = [
      ...sourcesIn(`${src}/app`),
      ...sourcesIn(`${src}/components`),
    ];

    expect(sources.length).toBeGreaterThan(50);

    const offending = sources.filter((file) =>
      fromSlug.test(readFileSync(file, "utf-8"))
    );

    expect(offending).toStrictEqual([]);
  });
});
