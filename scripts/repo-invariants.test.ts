// Executable enforcement of Peal V2 repository-wide invariants:
// flattened 12-package governance, dual-licensing boundaries, exact version pins,
// zero inline lint suppressions, zero React/retired UI packages, HTML safety,
// no root `.env.example`, Varlock hygiene, sibling CLAUDE.md shims, and markdown links.
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

const repoRoot = path.join(import.meta.dirname, "..");

const PackageManifestSchema = Schema.Struct({
  bugs: Schema.optional(
    Schema.Union([
      Schema.String,
      Schema.Struct({ url: Schema.optional(Schema.String) }),
    ])
  ),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  homepage: Schema.optional(Schema.String),
  license: Schema.optional(Schema.String),
  name: Schema.String,
  peerDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String)
  ),
  repository: Schema.optional(
    Schema.Struct({
      directory: Schema.optional(Schema.String),
      url: Schema.optional(Schema.String),
    })
  ),
  sideEffects: Schema.optional(
    Schema.Union([Schema.Boolean, Schema.Array(Schema.String)])
  ),
  type: Schema.optional(Schema.String),
});

type PackageManifest = typeof PackageManifestSchema.Type;

const VarlockConfigSchema = Schema.Struct({
  telemetryDisabled: Schema.optional(Schema.Boolean),
});

const decodeJson =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (filePath: string): A =>
    Schema.decodeUnknownSync(Schema.fromJsonString(schema))(
      readFileSync(filePath, "utf-8")
    );

const walkFiles = (
  dir: string,
  extensions: readonly string[],
  skipDirs: ReadonlySet<string> = new Set([
    ".astro",
    ".cache",
    ".git",
    ".local",
    ".repos",
    ".trail",
    ".vite",
    ".vp",
    "dist",
    "node_modules",
    "out",
  ])
): string[] => {
  if (!existsSync(dir)) {
    return [];
  }

  const out: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) {
      continue;
    }

    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      out.push(...walkFiles(full, extensions, skipDirs));
    } else if (
      entry.isFile() &&
      extensions.some((ext) => entry.name.endsWith(ext))
    ) {
      out.push(full);
    }
  }

  return out;
};

const workspaceManifestPaths = (): string[] =>
  readdirSync(path.join(repoRoot, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const rel = path.join("packages", entry.name, "package.json");

      return existsSync(path.join(repoRoot, rel)) ? [rel] : [];
    })
    .toSorted();

const readManifest = (relPath: string): PackageManifest =>
  decodeJson(PackageManifestSchema)(path.join(repoRoot, relPath));

const allDepsOf = (pkg: PackageManifest): string[] => [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
];

const expectedPackages = [
  "packages/app",
  "packages/cli",
  "packages/domain",
  "packages/e2e",
  "packages/emails",
  "packages/sdk",
  "packages/server",
  "packages/shared",
  "packages/site",
  "packages/skills",
  "packages/stacks",
  "packages/ui",
] as const;

// Apache-2.0 integration packages: contract/schemas, generated SDK, and agent skill.
// Every other package is AGPL-3.0-only under the root LICENSE.
const permissiveLicenses = new Map([
  ["packages/sdk", "Apache-2.0"],
  ["packages/shared", "Apache-2.0"],
  ["packages/skills", "Apache-2.0"],
]);

const firstLine = (relPath: string): string =>
  readFileSync(path.join(repoRoot, relPath), "utf-8")
    .trimStart()
    .split("\n")[0]
    ?.trim() ?? "";

describe("workspace manifest governance", () => {
  const manifests = workspaceManifestPaths().map((relPath) => ({
    dir: path.dirname(relPath),
    pkg: readManifest(relPath),
    relPath,
  }));

  it("maintains the exact flattened 12-package monorepo layout", () => {
    expect(manifests.map(({ dir }) => dir)).toStrictEqual([
      ...expectedPackages,
    ]);
  });

  it.each(manifests)(
    "$relPath declares exact SPDX license, repository.directory, homepage, and bugs",
    ({ dir, pkg }) => {
      const expectedLicense = permissiveLicenses.get(dir) ?? "AGPL-3.0-only";

      expect(pkg.license).toBe(expectedLicense);
      expect(pkg.repository?.directory).toBe(dir);
      expect(pkg.homepage).toBeTruthy();
      expect(pkg.bugs).toBeTruthy();
    }
  );

  it("pins every dependency and devDependency across the workspace without ^ or ~", () => {
    const unpinned: string[] = [];

    for (const relPath of ["package.json", ...workspaceManifestPaths()]) {
      const pkg = readManifest(relPath);

      for (const field of ["dependencies", "devDependencies"] as const) {
        for (const [dep, version] of Object.entries(pkg[field] ?? {})) {
          if (version.startsWith("^") || version.startsWith("~")) {
            unpinned.push(`${relPath} ${field}.${dep}=${version}`);
          }
        }
      }
    }

    expect(unpinned).toStrictEqual([]);
  });

  it("licenses the root manifest and LICENSE under AGPL-3.0-only", () => {
    expect(readManifest("package.json").license).toBe("AGPL-3.0-only");
    expect(firstLine("LICENSE")).toBe("GNU AFFERO GENERAL PUBLIC LICENSE");
  });

  it("carries standalone Apache-2.0 LICENSE and NOTICE files in every Apache-2.0 package", () => {
    for (const dir of ["packages/shared", "packages/sdk", "packages/skills"]) {
      expect(firstLine(path.join(dir, "LICENSE")), dir).toBe("Apache License");
      expect(existsSync(path.join(repoRoot, dir, "NOTICE")), dir).toBe(true);
    }

    expect(firstLine("packages/skills/skills/peal/LICENSE")).toBe(
      "Apache License"
    );
  });

  it("keeps permissive Apache-2.0 packages from depending on AGPL-3.0-only packages", () => {
    const licenseOf = new Map(
      manifests.map(({ pkg }) => [pkg.name, pkg.license])
    );

    for (const { dir, pkg, relPath } of manifests) {
      if (permissiveLicenses.has(dir)) {
        const copyleft = [
          ...allDepsOf(pkg),
          ...Object.keys(pkg.peerDependencies ?? {}),
        ].filter((dep) => licenseOf.get(dep) === "AGPL-3.0-only");

        expect(
          copyleft,
          `${relPath} must not depend on AGPL-3.0-only packages`
        ).toStrictEqual([]);
      }
    }
  });
});

describe("workspace dependency graph boundaries", () => {
  it("keeps @peal/shared depending only on effect at runtime", () => {
    const pkg = readManifest("packages/shared/package.json");

    expect(Object.keys(pkg.dependencies ?? {}).toSorted()).toStrictEqual([
      "effect",
    ]);
  });

  it("keeps @peal-social/sdk free of runtime dependencies and pinned to TypeScript 6", () => {
    const pkg = readManifest("packages/sdk/package.json");

    expect(Object.keys(pkg.dependencies ?? {})).toStrictEqual([]);
    expect(pkg.devDependencies?.["typescript"]).toMatch(/^6\./u);
  });

  it("keeps @peal/app decoupled from @peal/server and lockstepped on posthog-js with @peal/ui", () => {
    const app = readManifest("packages/app/package.json");
    const ui = readManifest("packages/ui/package.json");

    expect(allDepsOf(app)).not.toContain("@peal/server");
    expect(ui.dependencies?.["posthog-js"]).toBe(
      app.dependencies?.["posthog-js"]
    );
  });

  it("keeps @peal/stacks decoupled from @peal/domain", () => {
    const stacks = readManifest("packages/stacks/package.json");

    expect(allDepsOf(stacks)).not.toContain("@peal/domain");
  });
});

describe("code quality, UI, and HTML safety invariants", () => {
  it("bans React and retired UI packages workspace-wide", () => {
    const bannedPackages = new Set([
      "@astrojs/react",
      "@shadcn/lint",
      "@types/react",
      "@types/react-dom",
      "@ui-sdk/core",
      "@ui-sdk/react",
      "class-variance-authority",
      "cn",
      "frimousse",
      "js-cookie",
      "lucide-react",
      "react",
      "react-day-picker",
      "react-dom",
      "react-is",
      "recharts",
      "shadcn",
      "tw-animate-css",
    ]);

    const hits: string[] = [];

    for (const rel of ["package.json", ...workspaceManifestPaths()]) {
      const manifest = readManifest(rel);

      for (const bucket of [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.peerDependencies,
      ]) {
        for (const name of Object.keys(bucket ?? {})) {
          if (bannedPackages.has(name)) {
            hits.push(`${rel}: ${name}`);
          }
        }
      }
    }

    expect(hits).toStrictEqual([]);
  });

  it("forbids inline lint or type suppressions across packages and scripts", () => {
    const suppressionPattern =
      /oxlint-disable|eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|\bas\s+any\b/u;

    const violations: string[] = [];

    const sourceFiles = [
      ...walkFiles(path.join(repoRoot, "packages"), [".ts", ".tsx", ".astro"]),
      ...walkFiles(path.join(repoRoot, "scripts"), [".ts"]),
    ].filter(
      (file) =>
        path.relative(repoRoot, file) !== "scripts/repo-invariants.test.ts"
    );

    for (const file of sourceFiles) {
      const content = readFileSync(file, "utf-8");

      if (suppressionPattern.test(content)) {
        violations.push(path.relative(repoRoot, file));
      }
    }

    expect(violations).toStrictEqual([]);
  });

  it("bans raw HTML injection and keeps emails free of @react-email and process.env", () => {
    const htmlViolations: string[] = [];

    for (const pkg of [
      "packages/app/src",
      "packages/ui/src",
      "packages/site/src",
    ]) {
      for (const file of walkFiles(path.join(repoRoot, pkg), [
        ".ts",
        ".tsx",
        ".astro",
      ])) {
        if (
          /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML)\b/u.test(
            readFileSync(file, "utf-8")
          )
        ) {
          htmlViolations.push(path.relative(repoRoot, file));
        }
      }
    }

    expect(htmlViolations).toStrictEqual([]);

    const emailViolations: string[] = [];

    for (const file of walkFiles(path.join(repoRoot, "packages/emails/src"), [
      ".ts",
      ".tsx",
    ])) {
      const content = readFileSync(file, "utf-8");

      if (
        content.includes("dangerouslySetInnerHTML") ||
        content.includes("@react-email/") ||
        content.includes("process.env")
      ) {
        emailViolations.push(path.relative(repoRoot, file));
      }
    }

    expect(emailViolations).toStrictEqual([]);
  });

  it("keeps root free of .env.example and keeps packages free of .repos imports", () => {
    expect(existsSync(path.join(repoRoot, ".env.example"))).toBe(false);

    const repoImports: string[] = [];

    for (const file of walkFiles(path.join(repoRoot, "packages"), [
      ".ts",
      ".tsx",
      ".astro",
    ])) {
      if (/from\s+["'][^"']*\.repos\//u.test(readFileSync(file, "utf-8"))) {
        repoImports.push(path.relative(repoRoot, file));
      }
    }

    expect(repoImports).toStrictEqual([]);
  });
});

describe("Varlock and agent guide invariants", () => {
  it("disables Varlock telemetry and forbids forEnv() in .env.schema files", () => {
    const config = decodeJson(VarlockConfigSchema)(
      path.join(repoRoot, ".varlock/config.json")
    );

    expect(config.telemetryDisabled).toBe(true);

    const schemas = walkFiles(path.join(repoRoot, "packages/stacks"), [
      ".env.schema",
    ]);

    for (const schema of schemas) {
      expect(
        readFileSync(schema, "utf-8"),
        `${path.relative(repoRoot, schema)} must not use forEnv()`
      ).not.toContain("forEnv(");
    }
  });

  it("keeps a sibling CLAUDE.md containing @AGENTS.md beside every AGENTS.md", () => {
    const agentsFiles = walkFiles(repoRoot, ["AGENTS.md"]).filter(
      (file) => path.basename(file) === "AGENTS.md"
    );

    for (const file of agentsFiles) {
      const sibling = path.join(path.dirname(file), "CLAUDE.md");

      expect(
        existsSync(sibling),
        `Missing sibling CLAUDE.md for ${path.relative(repoRoot, file)}`
      ).toBe(true);
      expect(readFileSync(sibling, "utf-8").trim()).toBe("@AGENTS.md");
    }
  });

  it("has no broken relative markdown links in repository guides and READMEs", () => {
    const markdownFiles = walkFiles(repoRoot, [".md"]).filter((file) => {
      const rel = path.relative(repoRoot, file);

      return !rel.startsWith("packages/site/src/content/");
    });

    const broken: string[] = [];

    for (const file of markdownFiles) {
      const content = readFileSync(file, "utf-8").replaceAll(
        /```[\s\S]*?```/gu,
        ""
      );

      for (const match of content.matchAll(
        /\[[^\]]*\]\((?<target>[^)#\s]+)(?:#[^)\s]*)?\)/gu
      )) {
        const target = match.groups?.["target"] ?? "";

        if (
          target === "" ||
          /^(?:https?:|mailto:)/iu.test(target) ||
          target.startsWith("/")
        ) {
          continue;
        }

        const resolved = path.resolve(path.dirname(file), target);

        if (!existsSync(resolved)) {
          broken.push(`${path.relative(repoRoot, file)} -> ${target}`);
        }
      }
    }

    expect(broken).toStrictEqual([]);
  });
});
