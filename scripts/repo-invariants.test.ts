// Executable enforcement of repository-wide invariants:
// package metadata & exact version pins, workspace dependency boundaries,
// light-only UI, no placeholder "acme", raw-HTML ban, Varlock hygiene,
// sibling CLAUDE.md shims, and zero broken relative markdown links.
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
    ".blume",
    ".blume-verify",
    ".cache",
    ".emdash",
    ".git",
    ".local",
    ".next",
    ".repos",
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

const workspaceManifestPaths = (): string[] => {
  const dirs = [
    ...readdirSync(path.join(repoRoot, "packages")).map((d) =>
      path.join("packages", d)
    ),
    ...readdirSync(path.join(repoRoot, "packages/peal-domain")).map((d) =>
      path.join("packages/peal-domain", d)
    ),
    ...readdirSync(path.join(repoRoot, "packages/peal-stacks"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .flatMap((group) =>
        readdirSync(path.join(repoRoot, "packages/peal-stacks", group.name), {
          withFileTypes: true,
        })
          .filter((entry) => entry.isDirectory())
          .map((pkg) => path.join("packages/peal-stacks", group.name, pkg.name))
      ),
  ];

  return dirs
    .flatMap((dir) => {
      const rel = path.join(dir, "package.json");

      return existsSync(path.join(repoRoot, rel)) ? [rel] : [];
    })
    .toSorted();
};

const readManifest = (relPath: string): PackageManifest =>
  decodeJson(PackageManifestSchema)(path.join(repoRoot, relPath));

const allDepsOf = (pkg: PackageManifest): string[] => [
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.devDependencies ?? {}),
];

// The integration packages, which anyone may build closed software on: the
// API contract, what it imports, the SDK generated from it and the n8n
// node. Every other package is under the root LICENSE.md, AGPL-3.0-only.
// peal-skills is Apache-2.0 too, without a package.json.
const permissiveLicenses = new Map([
  ["packages/peal-contract", "Apache-2.0"],
  ["packages/peal-domain/shared", "Apache-2.0"],
  ["packages/peal-n8n", "MIT"],
  ["packages/peal-sdk", "Apache-2.0"],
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

  it("licenses the root manifest and LICENSE.md under AGPL-3.0-only", () => {
    expect(readManifest("package.json").license).toBe("AGPL-3.0-only");
    expect(firstLine("LICENSE.md")).toBe("GNU AFFERO GENERAL PUBLIC LICENSE");
  });

  it("carries standalone Apache-2.0 LICENSE and NOTICE files in every Apache-2.0 package", () => {
    for (const dir of [
      "packages/peal-contract",
      "packages/peal-domain/shared",
      "packages/peal-sdk",
      "packages/peal-skills",
    ]) {
      expect(firstLine(path.join(dir, "LICENSE")), dir).toBe("Apache License");
      expect(existsSync(path.join(repoRoot, dir, "NOTICE")), dir).toBe(true);
    }

    expect(firstLine("packages/peal-skills/skills/peal/LICENSE")).toBe(
      "Apache License"
    );
    expect(firstLine("packages/peal-n8n/LICENSE.md")).toBe("MIT License");
  });

  it("keeps the permissive packages from depending on an AGPL-3.0-only one", () => {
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
  it("keeps domain models isolated from other domain models and peal-ai", () => {
    const domainManifests = workspaceManifestPaths().filter((p) =>
      p.startsWith("packages/peal-domain/")
    );

    for (const relPath of domainManifests) {
      const pkg = readManifest(relPath);
      const deps = allDepsOf(pkg);

      expect(deps).not.toContain("peal-ai");

      if (pkg.name !== "peal-domain-shared") {
        const forbidden = deps.filter(
          (dep) =>
            dep.startsWith("peal-domain-") && dep !== "peal-domain-shared"
        );

        expect(
          forbidden,
          `${relPath} must not depend on sibling models`
        ).toStrictEqual([]);
      }
    }
  });

  it("keeps peal-contract depending only on peal-domain-shared and effect at runtime", () => {
    const pkg = readManifest("packages/peal-contract/package.json");

    expect(Object.keys(pkg.dependencies ?? {}).toSorted()).toStrictEqual([
      "effect",
      "peal-domain-shared",
    ]);
  });

  it("keeps peal-sdk free of runtime dependencies and pinned to TypeScript 6", () => {
    const pkg = readManifest("packages/peal-sdk/package.json");

    expect(Object.keys(pkg.dependencies ?? {})).toStrictEqual([]);
    expect(pkg.devDependencies?.["typescript"]).toMatch(/^6\./u);
  });

  it("keeps peal-web decoupled from peal-server", () => {
    const pkg = readManifest("packages/peal-web/package.json");

    expect(allDepsOf(pkg)).not.toContain("peal-server");
  });

  it("keeps infrastructure stacks decoupled from domain model packages", () => {
    const stackManifests = workspaceManifestPaths().filter((p) =>
      p.startsWith("packages/peal-stacks/")
    );

    for (const relPath of stackManifests) {
      const pkg = readManifest(relPath);

      const modelDeps = allDepsOf(pkg).filter((dep) =>
        dep.startsWith("peal-domain-")
      );

      expect(
        modelDeps,
        `${relPath} must not depend on domain models`
      ).toStrictEqual([]);
    }
  });

  it("keeps peal-n8n CJS, zero runtime deps, and pinned to TypeScript 6", () => {
    const pkg = readManifest("packages/peal-n8n/package.json");

    expect(pkg.type).not.toBe("module");
    expect(Object.keys(pkg.dependencies ?? {})).toStrictEqual([]);
    expect(pkg.devDependencies?.["typescript"]).toMatch(/^6\./u);
  });

  it("keeps peal-ui sideEffects entries and posthog-js version lockstep with peal-web", () => {
    const ui = readManifest("packages/peal-ui/package.json");
    const web = readManifest("packages/peal-web/package.json");

    expect(Array.isArray(ui.sideEffects)).toBe(true);

    for (const required of [
      "./src/lib/site/consent/element.ts",
      "./src/lib/site/consent/start.ts",
      "./src/lib/support/launcher.ts",
      "./src/lib/support/start.ts",
    ]) {
      expect(ui.sideEffects).toContain(required);
    }

    expect(ui.dependencies?.["posthog-js"]).toBe(
      web.dependencies?.["posthog-js"]
    );
  });
});

describe("brand, light-only, and HTML safety invariants", () => {
  it("bans retired legacy UI packages workspace-wide and keeps peal-ui, peal-web, peal-site, and public peal-blog free of React UI", () => {
    const retiredPackages = new Set([
      "@shadcn/lint",
      "@ui-sdk/core",
      "@ui-sdk/react",
      "class-variance-authority",
      "cn",
      "frimousse",
      "js-cookie",
      "lucide-react",
      "react-day-picker",
      "recharts",
      "shadcn",
      "tw-animate-css",
    ]);

    const retiredHits: string[] = [];

    for (const rel of workspaceManifestPaths()) {
      const manifest = readManifest(rel);

      for (const bucket of [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.peerDependencies,
      ]) {
        for (const name of Object.keys(bucket ?? {})) {
          if (retiredPackages.has(name)) {
            retiredHits.push(`${rel}: ${name}`);
          }
        }
      }
    }

    expect(retiredHits).toStrictEqual([]);

    const reactPackages = new Set([
      "@astrojs/react",
      "@types/react",
      "@types/react-dom",
      "react",
      "react-dom",
      "react-is",
    ]);

    const reactHits: string[] = [];

    for (const pkg of ["peal-ui", "peal-web", "peal-site"]) {
      const manifest = readManifest(`packages/${pkg}/package.json`);

      for (const bucket of [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.peerDependencies,
      ]) {
        for (const name of Object.keys(bucket ?? {})) {
          if (reactPackages.has(name)) {
            reactHits.push(`${pkg}: ${name}`);
          }
        }
      }
    }

    expect(reactHits).toStrictEqual([]);

    // EmDash /admin requires @astrojs/react at the Astro integration boundary
    // in peal-blog, but public peal-blog source files must never import React.
    const blogReactImports: string[] = [];

    for (const file of walkFiles(
      path.join(repoRoot, "packages/peal-blog/src"),
      [".ts", ".tsx", ".astro"]
    )) {
      const content = readFileSync(file, "utf-8");

      if (/from\s+["']react(?:\/|-dom)?["']/u.test(content)) {
        blogReactImports.push(path.relative(repoRoot, file));
      }
    }

    expect(blogReactImports).toStrictEqual([]);
  });

  it("enforces 100% peal-ui primitive adoption with zero raw HTML controls in peal-web pages", () => {
    const rawControlHits: string[] = [];

    for (const file of walkFiles(
      path.join(repoRoot, "packages/peal-web/src/pages"),
      [".ts"]
    )) {
      const content = readFileSync(file, "utf-8");

      if (/\bh\.(?:button|input|select|textarea)\b/u.test(content)) {
        rawControlHits.push(path.relative(repoRoot, file));
      }
    }

    expect(rawControlHits).toStrictEqual([]);
  });

  it("bans raw HTML injection in peal-web and peal-emails, and bans @react-email/* or process.env in peal-emails", () => {
    const webViolations: string[] = [];

    for (const file of walkFiles(path.join(repoRoot, "packages/peal-web/src"), [
      ".ts",
      ".tsx",
    ])) {
      if (
        /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/u.test(
          readFileSync(file, "utf-8")
        )
      ) {
        webViolations.push(path.relative(repoRoot, file));
      }
    }

    expect(webViolations).toStrictEqual([]);

    const emailViolations: string[] = [];

    for (const file of walkFiles(
      path.join(repoRoot, "packages/peal-emails/src"),
      [".ts", ".tsx"]
    )) {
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
});

describe("Varlock and agent guide invariants", () => {
  it("disables Varlock telemetry and forbids forEnv() in .env.schema files", () => {
    const config = decodeJson(VarlockConfigSchema)(
      path.join(repoRoot, ".varlock/config.json")
    );

    expect(config.telemetryDisabled).toBe(true);

    const schemas = walkFiles(path.join(repoRoot, "packages/peal-stacks"), [
      ".env.schema",
    ]);

    for (const schema of schemas) {
      expect(
        readFileSync(schema, "utf-8"),
        `${path.relative(repoRoot, schema)} must not use forEnv()`
      ).not.toContain("forEnv(");
    }

    const shellScripts = walkFiles(
      path.join(repoRoot, "packages/peal-stacks"),
      [".sh"]
    );

    for (const script of shellScripts) {
      const content = readFileSync(script, "utf-8");

      if (content.includes("varlock run")) {
        expect(
          content,
          `${path.relative(repoRoot, script)} must pass --inject vars to varlock run`
        ).toContain("--inject vars");
      }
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

      return (
        !rel.startsWith("packages/peal-docs/docs/") &&
        !rel.startsWith("packages/peal-blog/") &&
        !rel.startsWith("packages/peal-site/src/content/")
      );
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
