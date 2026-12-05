import { describe, expect, it } from "bun:test";
import path from "node:path";

import { Schema } from "effect";

import {
  parseRemoteTagCommit,
  parseSubtreeSplit,
  pinnedVersion,
  subtrees,
} from "./subtrees.ts";

const DependabotConfigSchema = Schema.Struct({
  updates: Schema.Array(
    Schema.Struct({
      cooldown: Schema.optional(
        Schema.Struct({
          "default-days": Schema.optional(Schema.Number),
        })
      ),
      directories: Schema.optional(Schema.Array(Schema.String)),
      ignore: Schema.optional(
        Schema.Array(
          Schema.Struct({
            "dependency-name": Schema.String,
            "update-types": Schema.optional(Schema.Array(Schema.String)),
            versions: Schema.optional(Schema.Array(Schema.String)),
          })
        )
      ),
      "open-pull-requests-limit": Schema.optional(Schema.Number),
      "package-ecosystem": Schema.String,
    })
  ),
});

const decodeDependabotConfig = Schema.decodeUnknownSync(DependabotConfigSchema);

describe("subtrees", () => {
  it("extracts the split commit SHA from a git-subtree commit body", () => {
    const body = [
      "Squashed '.repos/vendor/alchemy/' content from commit 2de9f7785a",
      "",
      "git-subtree-dir: .repos/vendor/alchemy",
      "git-subtree-split: 2de9f7785a9089e270d93730e3172e7e50094e6c",
    ].join("\n");

    expect(parseSubtreeSplit(body)).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );
    expect(parseSubtreeSplit(body, ".repos/vendor/alchemy")).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );
    expect(parseSubtreeSplit(body, ".repos/vendor/effect")).toBeNull();
    expect(parseSubtreeSplit("")).toBeNull();
  });

  it("matches the split commit SHA for a specific prefix in a squash-merged commit", () => {
    const squashed = [
      "* Squashed '.repos/vendor/alchemy/' content from commit 2de9f7785a",
      "",
      "git-subtree-dir: .repos/vendor/alchemy",
      "git-subtree-split: 2de9f7785a9089e270d93730e3172e7e50094e6c",
      "",
      "* Squashed '.repos/vendor/effect/' content from commit b16fde22dd",
      "",
      "git-subtree-dir: .repos/vendor/effect",
      "git-subtree-split: b16fde22dd9ade441a56c0b05006b171cf3a31a8",
    ].join("\n");

    expect(parseSubtreeSplit(squashed, ".repos/vendor/alchemy")).toBe(
      "2de9f7785a9089e270d93730e3172e7e50094e6c"
    );
    expect(parseSubtreeSplit(squashed, ".repos/vendor/effect")).toBe(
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

  it("places every subtree under a path ignored by GitHub's dependency graph", () => {
    // GitHub's dependency graph skips manifest files under directories matching
    // `(^|/)vendors?/` so Dependabot does not emit security alerts for them.
    const githubVendoredDir = /(?:^|\/)vendors?\//u;

    for (const subtree of subtrees) {
      expect(`${subtree.prefix}/package.json`).toMatch(githubVendoredDir);
    }
  });

  it("ignores nested .repos directories in Dependabot for every vendored ecosystem", async () => {
    const root = path.join(import.meta.dir, "..");

    const raw = await Bun.file(
      path.join(root, ".github/dependabot.yml")
    ).text();

    const config = decodeDependabotConfig(Bun.YAML.parse(raw));

    const reposEntries = config.updates.filter(
      (entry) =>
        entry.directories?.some((dir) => dir.startsWith("/.repos")) === true
    );

    const expectedEcosystems = [
      "npm",
      "bun",
      "cargo",
      "gomod",
      "pip",
      "uv",
      "gradle",
      "deno",
    ];

    expect(
      reposEntries.map((entry) => entry["package-ecosystem"]).toSorted()
    ).toEqual(expectedEcosystems.toSorted());

    for (const entry of reposEntries) {
      // Dependabot matches `directories` globs with Ruby `File::FNM_PATHNAME`,
      // where `/.repos/**` only matches one level deep and misses nested
      // manifests such as `/.repos/vendor/distilled/benches/schema-lab`.
      expect(entry.directories).toEqual(["/.repos/**/*"]);
      expect(entry["open-pull-requests-limit"]).toBe(0);
      expect(entry.cooldown?.["default-days"]).toBeGreaterThanOrEqual(3);
      expect(entry.ignore).toContainEqual({ "dependency-name": "*" });
    }
  });
});
