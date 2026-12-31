// Executable enforcement of Peal repository-wide invariants:
// flattened 14-package governance, dual-licensing boundaries, exact version pins,
// zero inline lint suppressions, zero React/retired UI packages, HTML safety,
// no root `.env.example`, Varlock hygiene, sibling CLAUDE.md shims, and markdown links.
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

import { REPO_ROOT } from "../src/lib/repo.ts";

const repoRoot = REPO_ROOT;

const PackageManifestSchema = Schema.Struct({
  bugs: Schema.optional(
    Schema.Union([
      Schema.String,
      Schema.Struct({ url: Schema.optional(Schema.String) }),
    ])
  ),
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  files: Schema.optional(Schema.Array(Schema.String)),
  homepage: Schema.optional(Schema.String),
  license: Schema.optional(Schema.String),
  name: Schema.String,
  overrides: Schema.optional(Schema.Record(Schema.String, Schema.String)),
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

// Documented rationale and removal condition for every root `package.json` `overrides` entry.
// Keeping this map alongside the invariant test preserves strict JSON in `package.json` while
// preventing undocumented, permanent dependency overrides from accumulating silently.
const OVERRIDE_JUSTIFICATIONS: ReadonlyMap<
  string,
  { readonly dropCondition: string; readonly rationale: string }
> = new Map([
  [
    "@posthog/browser-common",
    {
      dropCondition:
        "Drop once posthog-js pins exact @posthog/browser-common versions without caret ranges.",
      rationale:
        "posthog-js declares a caret range on @posthog/browser-common; pinning via overrides prevents transitive drift to younger releases.",
    },
  ],
  [
    "@posthog/core",
    {
      dropCondition:
        "Drop once posthog-js pins exact @posthog/core versions without caret ranges.",
      rationale:
        "posthog-js declares a caret range on @posthog/core; pinning via overrides prevents transitive drift to younger releases.",
    },
  ],
  [
    "@posthog/types",
    {
      dropCondition:
        "Drop once posthog-js pins exact @posthog/types versions without caret ranges.",
      rationale:
        "posthog-js declares a caret range on @posthog/types; pinning via overrides prevents transitive drift to younger releases.",
    },
  ],
]);

const expectedPackages = [
  "packages/app",
  "packages/cli",
  "packages/domain",
  "packages/e2e",
  "packages/emails",
  "packages/oxlint",
  "packages/sdk",
  "packages/server",
  "packages/shared",
  "packages/site",
  "packages/skills",
  "packages/stacks",
  "packages/ui",
  "packages/utils",
] as const;

// Apache-2.0 integration packages: shared contract schemas and agent skill.
// External TypeScript & Python SDKs live in standalone Apache-2.0 repos generated by Fern (`packages/sdk/fern/`).
// Every other package is AGPL-3.0-only under the root LICENSE.
const permissiveLicenses = new Map([
  ["packages/shared", "Apache-2.0"],
  ["packages/skills", "Apache-2.0"],
]);

const firstLine = (relPath: string): string =>
  readFileSync(path.join(repoRoot, relPath), "utf-8")
    .trimStart()
    .split("\n")[0]
    ?.trim() ?? "";

const astroImportsOf = (filePath: string): string[] => {
  const rawContent = readFileSync(filePath, "utf-8");

  const code = filePath.endsWith(".astro")
    ? (/^---\r?\n(?<frontmatter>[\s\S]*?)\r?\n---/u.exec(rawContent)?.groups?.[
        "frontmatter"
      ] ?? "")
    : rawContent.replaceAll(/```[\s\S]*?```/gu, "");

  const targets: string[] = [];

  for (const match of code.matchAll(
    /^\s*(?:import|export)\s+(?!type\b)(?:[^;\n]+|[^{;\n]*\{[^}]*\})\s+from\s+["'](?<spec>\.[^"']+\.astro)["']/gmu
  )) {
    const spec = match.groups?.["spec"];

    if (spec !== undefined) {
      targets.push(path.resolve(path.dirname(filePath), spec));
    }
  }

  for (const match of code.matchAll(
    /\bimport\s*\(\s*["'](?<spec>\.[^"']+\.astro)["']\s*\)/gu
  )) {
    const spec = match.groups?.["spec"];

    if (spec !== undefined) {
      targets.push(path.resolve(path.dirname(filePath), spec));
    }
  }

  return targets;
};

describe("workspace manifest governance", () => {
  const manifests = workspaceManifestPaths().map((relPath) => ({
    dir: path.dirname(relPath),
    pkg: readManifest(relPath),
    relPath,
  }));

  it("maintains the exact flattened 14-package monorepo layout", () => {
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

  it("documents rationale and drop condition for every root package.json override", () => {
    const rootOverrides = readManifest("package.json").overrides ?? {};
    const overrideKeys = Object.keys(rootOverrides).toSorted();
    const documentedKeys = [...OVERRIDE_JUSTIFICATIONS.keys()].toSorted();

    expect(overrideKeys).toStrictEqual(documentedKeys);

    for (const [pkgName, version] of Object.entries(rootOverrides)) {
      const justification = OVERRIDE_JUSTIFICATIONS.get(pkgName);

      expect(
        justification?.rationale.trim(),
        `Missing override rationale for ${pkgName}`
      ).toBeTruthy();
      expect(
        justification?.dropCondition.trim(),
        `Missing override drop condition for ${pkgName}`
      ).toBeTruthy();
      expect(
        version.startsWith("^") || version.startsWith("~"),
        `Root override ${pkgName}=${version} must be pinned to an exact version`
      ).toBe(false);
    }
  });

  it("licenses the root manifest and LICENSE verbatim under AGPL-3.0-only without custom appended text or Peal SAS", () => {
    expect(readManifest("package.json").license).toBe("AGPL-3.0-only");
    const rootLicense = readFileSync(path.join(repoRoot, "LICENSE"), "utf-8");

    const cliLicense = readFileSync(
      path.join(repoRoot, "packages/cli/LICENSE"),
      "utf-8"
    );

    expect(firstLine("LICENSE")).toBe("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(
      rootLicense.trimEnd().endsWith("<https://www.gnu.org/licenses/>.")
    ).toBe(true);
    expect(rootLicense.trimEnd().split("\n")).toHaveLength(661);
    expect(cliLicense).toBe(rootLicense);

    const licenseAndNoticeFiles = [
      path.join(repoRoot, "LICENSE"),
      path.join(repoRoot, "NOTICE"),
      ...walkFiles(path.join(repoRoot, "packages"), [
        "LICENSE",
        "NOTICE",
        "THIRD_PARTY_NOTICES.txt",
      ]).filter((file) =>
        ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.txt"].includes(
          path.basename(file)
        )
      ),
    ];

    for (const file of licenseAndNoticeFiles) {
      expect(
        readFileSync(file, "utf-8"),
        `${path.relative(repoRoot, file)} must not reference wrong corporate entity "Peal SAS"`
      ).not.toMatch(/\bPeal\s+SAS\b/iu);
    }
  });

  it("carries standalone Apache-2.0 LICENSE and NOTICE files in every Apache-2.0 package and custom SDK dir", () => {
    for (const dir of [
      "packages/shared",
      "packages/skills",
      "packages/sdk/fern/custom",
    ]) {
      expect(firstLine(path.join(dir, "LICENSE")), dir).toBe("Apache License");
      expect(existsSync(path.join(repoRoot, dir, "NOTICE")), dir).toBe(true);
    }

    expect(firstLine("packages/skills/skills/peal/LICENSE")).toBe(
      "Apache License"
    );

    const sharedFiles =
      readManifest("packages/shared/package.json").files ?? [];

    expect(sharedFiles).toContain("src");
    expect(sharedFiles).toContain("LICENSE");
    expect(sharedFiles).toContain("NOTICE");

    const rootNotice = readFileSync(path.join(repoRoot, "NOTICE"), "utf-8");
    expect(rootNotice).toContain("packages/sdk/fern/custom");
    expect(rootNotice).toContain("Copyright 2026 Functionless Corp.");
  });

  it("delivers required license and NOTICE files in Docker image and @peal-social/cli bundle", () => {
    const dockerfile = readFileSync(path.join(repoRoot, "Dockerfile"), "utf-8");
    const runnerStage = dockerfile.slice(dockerfile.indexOf("AS runner"));

    expect(runnerStage).toContain("COPY --chown=bun:bun LICENSE NOTICE ./");
    expect(runnerStage).toContain(
      "COPY --chown=bun:bun packages/shared/LICENSE packages/shared/NOTICE ./packages/shared/"
    );

    const cliFiles = readManifest("packages/cli/package.json").files ?? [];
    expect(cliFiles).toContain("LICENSE");
    expect(cliFiles).toContain("NOTICE");
    expect(cliFiles).toContain("THIRD_PARTY_NOTICES.txt");

    const cliNotice = readFileSync(
      path.join(repoRoot, "packages/cli/NOTICE"),
      "utf-8"
    );

    expect(cliNotice).toContain("https://github.com/peal-social/peal");
    expect(cliNotice).toContain("THIRD_PARTY_NOTICES.txt");

    const cliThirdParty = readFileSync(
      path.join(repoRoot, "packages/cli/THIRD_PARTY_NOTICES.txt"),
      "utf-8"
    );

    expect(cliThirdParty).toContain("@peal/shared");
    expect(cliThirdParty).toContain("@alchemy.run/domain");
    expect(cliThirdParty).toContain("Copyright 2026 Functionless Corp.");
    expect(cliThirdParty).toContain("Apache License");
    expect(cliThirdParty).toContain(
      "Copyright (c) 2023 Effectful Technologies Inc"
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

  it("configures Fern SDK generation for org `peal` with external TypeScript & Python targets", () => {
    const fernConfig = readFileSync(
      path.join(repoRoot, "packages/sdk/fern/fern.config.json"),
      "utf-8"
    );

    const sdkConfig = readFileSync(
      path.join(repoRoot, "packages/sdk/fern/generators.yml"),
      "utf-8"
    );

    expect(fernConfig).toContain('"organization": "peal"');
    expect(sdkConfig).toContain("env: PEAL_API_KEY");
    expect(sdkConfig).toContain("peal-social/peal-typescript-sdk");
    expect(sdkConfig).toContain("peal-social/peal-python-sdk");
    expect(
      existsSync(path.join(repoRoot, "packages/sdk/fern/openapi/openapi.json"))
    ).toBe(true);
  });

  it("keeps @peal/app decoupled from @peal/server and keeps @peal/ui free of unused telemetry deps", () => {
    const app = readManifest("packages/app/package.json");
    const ui = readManifest("packages/ui/package.json");

    expect(allDepsOf(app)).not.toContain("@peal/server");
    expect(app.dependencies?.["posthog-js"]).toBeDefined();
    expect(ui.dependencies?.["posthog-js"]).toBeUndefined();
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

  it("forbids inline lint or type suppressions across packages", () => {
    const suppressionPattern =
      /oxlint-disable|eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|\bas\s+any\b/u;

    const violations: string[] = [];

    const sourceFiles = walkFiles(path.join(repoRoot, "packages"), [
      ".ts",
      ".tsx",
      ".astro",
    ]).filter(
      (file) =>
        path.relative(repoRoot, file) !==
        "packages/utils/test/repo-invariants.test.ts"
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

  it("keeps root free of .env.example and keeps packages free of .local imports", () => {
    expect(existsSync(path.join(repoRoot, ".env.example"))).toBe(false);

    const repoImports: string[] = [];

    for (const file of walkFiles(path.join(repoRoot, "packages"), [
      ".ts",
      ".tsx",
      ".astro",
    ])) {
      if (/from\s+["'][^"']*\.local\//u.test(readFileSync(file, "utf-8"))) {
        repoImports.push(path.relative(repoRoot, file));
      }
    }

    expect(repoImports).toStrictEqual([]);
  });

  it("forwards every ServerConfig environment variable in docker-compose.yaml (modulo documented exclusions)", () => {
    const serverConfigSource = readFileSync(
      path.join(repoRoot, "packages/server/src/config/ServerConfig.ts"),
      "utf-8"
    );

    const composeSource = readFileSync(
      path.join(repoRoot, "docker-compose.yaml"),
      "utf-8"
    );

    // Explicitly excluded ServerConfig variables that must not be forwarded in docker-compose.yaml:
    // - NODE_ENV: fixed to `production` inside the container image (`Dockerfile`).
    // - PEAL_ENABLE_DEV_SEED: local dev/test-only seed flag (forbidden when NODE_ENV=production).
    // - PEAL_SERVER_IMAGE: infra stack image ref (`docker-compose.yaml` uses `PEAL_IMAGE` instead).
    const excludedFromCompose = new Set([
      "NODE_ENV",
      "PEAL_ENABLE_DEV_SEED",
      "PEAL_SERVER_IMAGE",
    ]);

    const declaredVars = [
      ...serverConfigSource.matchAll(
        /(?:Config\.(?:String|Boolean|Int|Redacted)|optionalNonEmpty(?:String|Redacted))\("(?<name>[A-Z0-9_]+)"\)/gu
      ),
      ...serverConfigSource.matchAll(
        /Config\.schema\([^,]+,\s*"(?<name>[A-Z0-9_]+)"\)/gu
      ),
    ]
      .flatMap((match) => {
        const name = match.groups?.["name"];

        return name === undefined ? [] : [name];
      })
      .toSorted();

    expect(declaredVars.length).toBeGreaterThan(50);

    const missingFromCompose = declaredVars.filter(
      (name) =>
        !excludedFromCompose.has(name) &&
        !new RegExp(`^\\s+${name}:`, "mu").test(composeSource)
    );

    expect(missingFromCompose).toStrictEqual([]);
  });

  it("has no orphan marketing blocks in packages/site/src/components/blocks", () => {
    const siteSrcDir = path.join(repoRoot, "packages/site/src");
    const blocksDir = path.join(siteSrcDir, "components/blocks");
    const blockFiles = walkFiles(blocksDir, [".astro"]).toSorted();

    expect(blockFiles.length).toBeGreaterThan(0);

    const siteSourceFiles = walkFiles(siteSrcDir, [
      ".astro",
      ".mdx",
      ".ts",
      ".tsx",
    ]);

    const importsByFile = new Map(
      siteSourceFiles.map((file) => [file, astroImportsOf(file)])
    );

    const blocksPrefix = `${blocksDir}${path.sep}`;

    const stack = siteSourceFiles.filter(
      (file) => !file.startsWith(blocksPrefix)
    );

    const reachable = new Set(stack);

    while (stack.length > 0) {
      const current = stack.pop();

      if (current === undefined) {
        continue;
      }

      for (const target of importsByFile.get(current) ?? []) {
        if (!reachable.has(target)) {
          reachable.add(target);
          stack.push(target);
        }
      }
    }

    const orphanBlocks = blockFiles
      .filter((file) => !reachable.has(file))
      .map((file) => path.relative(repoRoot, file));

    expect(orphanBlocks).toStrictEqual([]);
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
