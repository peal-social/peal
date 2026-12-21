import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

import { REPO_ROOT } from "../src/lib/repo.ts";
import {
  parseRemoteTagCommit,
  parseSubtreeSplit,
  pinnedVersion,
  subtrees,
} from "../src/subtrees.ts";

const DependabotConfigSchema = Schema.Struct({
  registries: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        password: Schema.optional(Schema.String),
        "replaces-base": Schema.optional(Schema.Boolean),
        token: Schema.optional(Schema.String),
        type: Schema.String,
        url: Schema.String,
        username: Schema.optional(Schema.String),
      })
    )
  ),
  updates: Schema.Array(
    Schema.Struct({
      cooldown: Schema.optional(
        Schema.Struct({
          "default-days": Schema.optional(Schema.Number),
        })
      ),
      directories: Schema.optional(Schema.Array(Schema.String)),
      directory: Schema.optional(Schema.String),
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
      registries: Schema.optional(Schema.Array(Schema.String)),
    })
  ),
});

const PackageDepsSchema = Schema.Struct({
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  optionalDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String)
  ),
});

const decodeDependabotConfig = Schema.decodeUnknownSync(DependabotConfigSchema);

const decodePackageDeps = Schema.decodeUnknownSync(
  Schema.fromJsonString(PackageDepsSchema)
);

const workspaceManifestPaths = (root: string): string[] => {
  const dirs = [
    ".",
    ...readdirSync(path.join(root, "packages")).map((dir) =>
      path.join("packages", dir)
    ),
  ];

  return dirs.flatMap((dir) => {
    const filePath = path.join(root, dir, "package.json");

    return existsSync(filePath) ? [filePath] : [];
  });
};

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
    const root = REPO_ROOT;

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
    const root = REPO_ROOT;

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

  it("allowlists every external URL dependency host in Dependabot's root Bun update", async () => {
    const root = REPO_ROOT;

    const manifests = await Promise.all(
      workspaceManifestPaths(root).map(async (manifestPath) =>
        decodePackageDeps(await Bun.file(manifestPath).text())
      )
    );

    const externalHosts = new Set<string>();

    for (const manifest of manifests) {
      for (const section of [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.optionalDependencies,
      ]) {
        for (const spec of Object.values(section ?? {})) {
          if (spec.startsWith("https://") || spec.startsWith("http://")) {
            externalHosts.add(new URL(spec).host);
          }
        }
      }
    }

    const raw = await Bun.file(
      path.join(root, ".github/dependabot.yml")
    ).text();

    const config = decodeDependabotConfig(Bun.YAML.parse(raw));

    const rootBunUpdate = config.updates.find(
      (entry) => entry["package-ecosystem"] === "bun" && entry.directory === "/"
    );

    expect(rootBunUpdate).toBeDefined();

    const referencedRegistries = (rootBunUpdate?.registries ?? []).map(
      (name) => {
        const registry = config.registries?.[name];

        expect(
          registry,
          `Missing registries.${name} referenced by root bun update`
        ).toBeDefined();

        return registry;
      }
    );

    const allowedHosts = new Set(
      referencedRegistries.map((registry) =>
        registry === undefined ? "" : new URL(registry.url).host
      )
    );

    for (const host of externalHosts) {
      expect(
        allowedHosts.has(host),
        `Host ${host} is pinned in workspace package.json URLs and must be declared under registries in .github/dependabot.yml so Dependabot's proxy allowlists egress`
      ).toBe(true);
    }

    for (const [name, registry] of Object.entries(config.registries ?? {})) {
      if (registry.type === "npm-registry") {
        // GitHub's server-side Dependabot v2 validator rejects `type: npm-registry`
        // entries without `token` or `username` + `password`, even for public hosts.
        const hasAuth =
          (registry.token !== undefined && registry.token.trim().length > 0) ||
          (registry.username !== undefined &&
            registry.username.trim().length > 0 &&
            registry.password !== undefined &&
            registry.password.trim().length > 0);

        expect(
          hasAuth,
          `registries.${name} (type: npm-registry) must declare token or username+password to satisfy GitHub's Dependabot v2 schema`
        ).toBe(true);
      }
    }

    if (externalHosts.size > 0) {
      // Without an explicit replaces-base registry pointing at npmjs,
      // Dependabot's Bun RegistryFinder probes every configured npm-registry
      // for every dependency in bun.lock before falling back to npm.
      const hasNpmjsBase = referencedRegistries.some(
        (registry) =>
          registry !== undefined &&
          registry.type === "npm-registry" &&
          new URL(registry.url).host === "registry.npmjs.org" &&
          registry["replaces-base"] === true
      );

      expect(hasNpmjsBase).toBe(true);
    }
  });
});
