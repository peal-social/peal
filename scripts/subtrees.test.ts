import { describe, expect, it } from "bun:test";
import path from "node:path";

import {
  parseRemoteTagCommit,
  parseSubtreeSplit,
  pinnedVersion,
  subtrees,
} from "./subtrees.ts";

describe("subtrees", () => {
  it("extracts the split commit SHA from a git-subtree commit body", () => {
    const body = [
      "Squashed '.repos/alchemy/' content from commit 2de9f7785a",
      "",
      "git-subtree-dir: .repos/alchemy",
      "git-subtree-split: 2de9f7785a9089e270d93730e3172e7e50094e6c",
    ].join("\n");

    expect(parseSubtreeSplit(body)).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );
    expect(parseSubtreeSplit(body, ".repos/alchemy")).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );
    expect(parseSubtreeSplit(body, ".repos/effect")).toBeNull();
    expect(parseSubtreeSplit("")).toBeNull();
  });

  it("matches the split commit SHA for a specific prefix in a squash-merged commit", () => {
    const squashed = [
      "* Squashed '.repos/alchemy/' content from commit 2de9f7785a",
      "",
      "git-subtree-dir: .repos/alchemy",
      "git-subtree-split: 2de9f7785a9089e270d93730e3172e7e50094e6c",
      "",
      "* Squashed '.repos/effect/' content from commit b16fde22dd",
      "",
      "git-subtree-dir: .repos/effect",
      "git-subtree-split: b16fde22dd9ade441a56c0b05006b171cf3a31a8",
    ].join("\n");

    expect(parseSubtreeSplit(squashed, ".repos/alchemy")).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );
    expect(parseSubtreeSplit(squashed, ".repos/effect")).toBe(
      "b16fde22dd9ade441a56c0b05006b171cf3a31a8"
    );
  });

  it("prefers the peeled commit SHA for annotated tags and falls back to lightweight tags", () => {
    const annotated = [
      "eb9f78bf832180ffdd0642fd27fc321113d156bd\trefs/tags/v2.0.0-beta.88",
      "2de9f7785a9089e270d93730e3172e7e50094e6c\trefs/tags/v2.0.0-beta.88^{}",
    ].join("\n");

    expect(parseRemoteTagCommit(annotated, "v2.0.0-beta.88")).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );

    const lightweight =
      "b16fde22dd9ade441a56c0b05006b171cf3a31a8\trefs/tags/effect@4.2.0\n";

    expect(parseRemoteTagCommit(lightweight, "effect@4.2.0")).toBe(
      "b16fde22dd9ade441a56c0b05006b171cf3a31a8"
    );

    expect(parseRemoteTagCommit("", "v0.0.0")).toBeNull();
  });

  it("finds pinned versions for every configured subtree in this workspace", async () => {
    const root = path.join(import.meta.dir, "..");

    const versions = await Promise.all(
      subtrees.map(
        async (subtree) => await pinnedVersion(root, subtree.packageName)
      )
    );

    for (const version of versions) {
      expect(version).not.toBeNull();
    }
  });
});
