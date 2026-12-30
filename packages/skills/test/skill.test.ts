import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

const pkgRoot = path.resolve(import.meta.dirname, "..");

/** Read from the source: this Apache-2.0 package may not depend on `@peal/domain`. */
const servedToolNames = (): readonly string[] => {
  const apiSource = readFileSync(
    path.join(pkgRoot, "../domain/src/Apis.api.ts"),
    "utf-8"
  );

  const allowlist =
    /export const pealMcpExpose = \[(?<items>[\s\S]*?)\]/u.exec(apiSource)
      ?.groups?.["items"] ?? "";

  return [...allowlist.matchAll(/"(?<name>[^"]+)"/gu)].map((match) => {
    const name = match.groups?.["name"] ?? "";

    return name.endsWith(".get")
      ? `Peal_${name.replace(".get", "_get")}`
      : `Peal_${name}_send`;
  });
};

const SkillPackageManifestSchema = Schema.Struct({
  files: Schema.Array(Schema.String),
  homepage: Schema.String,
  license: Schema.String,
  name: Schema.String,
  version: Schema.String,
});

const PluginManifestSchema = Schema.Struct({
  description: Schema.String,
  license: Schema.String,
  mcpServers: Schema.Struct({
    peal: Schema.Struct({
      url: Schema.String,
    }),
  }),
  name: Schema.String,
  skills: Schema.Array(Schema.String),
  version: Schema.String,
});

const SkillEnvVarSchema = Schema.Struct({
  description: Schema.String,
  name: Schema.String,
  required: Schema.Boolean,
});

const SkillFrontmatterSchema = Schema.Struct({
  description: Schema.String,
  license: Schema.String,
  metadata: Schema.Struct({
    homepage: Schema.String,
    openclaw: Schema.Struct({
      envVars: Schema.Array(SkillEnvVarSchema),
      homepage: Schema.String,
      primaryEnv: Schema.String,
    }),
    source: Schema.String,
    version: Schema.String,
  }),
  name: Schema.String,
});

const decodeJsonFile = <A>(
  schema: Schema.Codec<A, unknown>,
  relativePath: string
): A =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema))(
    readFileSync(path.join(pkgRoot, relativePath), "utf-8")
  );

describe("@peal-social/skills package & plugin manifests", () => {
  it("declares Apache-2.0 license, explicit tarball files, and standalone LICENSE/NOTICE", () => {
    const manifest = decodeJsonFile(SkillPackageManifestSchema, "package.json");

    expect(manifest.name).toBe("@peal-social/skills");
    expect(manifest.license).toBe("Apache-2.0");
    expect(manifest.homepage).toBe("https://peal.social/docs/mcp");
    expect(manifest.files).toEqual([
      ".claude-plugin",
      ".cursor-plugin",
      "skills",
      "LICENSE",
      "NOTICE",
      "README.md",
    ]);

    for (const relPath of [
      "LICENSE",
      "NOTICE",
      "README.md",
      "skills/peal/LICENSE",
      "skills/peal/SKILL.md",
    ]) {
      expect(existsSync(path.join(pkgRoot, relPath)), relPath).toBe(true);
    }

    const rootLicense = readFileSync(
      path.join(pkgRoot, "LICENSE"),
      "utf-8"
    ).trimStart();

    expect(rootLicense.startsWith("Apache License")).toBe(true);

    const skillLicense = readFileSync(
      path.join(pkgRoot, "skills/peal/LICENSE"),
      "utf-8"
    ).trimStart();

    expect(skillLicense.startsWith("Apache License")).toBe(true);

    const notice = readFileSync(path.join(pkgRoot, "NOTICE"), "utf-8");

    expect(notice).toContain("Apache");

    const readme = readFileSync(path.join(pkgRoot, "README.md"), "utf-8");

    expect(readme).toContain("https://api.peal.social/api/mcp");
    expect(readme).not.toContain("https://app.peal.social/api/mcp");
  });

  it("aligns Claude Code and Cursor plugin manifests with package version and canonical api.peal.social MCP URL", () => {
    const manifest = decodeJsonFile(SkillPackageManifestSchema, "package.json");

    for (const relPath of [
      ".claude-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
    ]) {
      const plugin = decodeJsonFile(PluginManifestSchema, relPath);

      expect(plugin.name, relPath).toBe("peal");
      expect(plugin.description, relPath).not.toMatch(
        /\d+\s+(?:[\w-]+\s+)*tools?\b/iu
      );
      expect(plugin.license, relPath).toBe("Apache-2.0");
      expect(plugin.version, relPath).toBe(manifest.version);
      expect(plugin.skills, relPath).toEqual(["./skills/peal"]);
      expect(plugin.mcpServers.peal.url, relPath).toBe(
        "https://api.peal.social/api/mcp"
      );
    }

    const claudePlugin = decodeJsonFile(
      Schema.Struct({
        mcpServers: Schema.Struct({
          peal: Schema.Struct({
            type: Schema.Literal("http"),
            url: Schema.String,
          }),
        }),
      }),
      ".claude-plugin/plugin.json"
    );

    expect(claudePlugin.mcpServers.peal.type).toBe("http");
  });

  it("enforces SkillSpector frontmatter, metadata.openclaw.envVars, canonical api.peal.social/peal_sk_, curl hygiene, and MCP safety documentation in SKILL.md", () => {
    const manifest = decodeJsonFile(SkillPackageManifestSchema, "package.json");

    const skillMd = readFileSync(
      path.join(pkgRoot, "skills/peal/SKILL.md"),
      "utf-8"
    );

    const frontmatterMatch = /^---\n(?<frontmatter>[\s\S]*?)\n---/u.exec(
      skillMd
    );

    expect(frontmatterMatch).not.toBeNull();

    const frontmatterRaw = frontmatterMatch?.groups?.["frontmatter"] ?? "";

    const parsedFrontmatter = Schema.decodeUnknownSync(SkillFrontmatterSchema)(
      Bun.YAML.parse(frontmatterRaw)
    );

    expect(parsedFrontmatter.name).toBe("peal");
    expect(parsedFrontmatter.license).toBe("Apache-2.0");
    expect(parsedFrontmatter.metadata.version).toBe(manifest.version);
    expect(parsedFrontmatter.description.length).toBeGreaterThan(0);
    expect(parsedFrontmatter.description.length).toBeLessThanOrEqual(1024);

    // SkillSpector TP4: frontmatter description covers every major capability taught in body
    const descLower = parsedFrontmatter.description.toLowerCase();
    expect(descLower).toContain("reads");
    expect(descLower).toContain("media uploads");
    expect(descLower).toContain("queue slots");
    expect(descLower).toContain("schedules");
    expect(descLower).toContain("cancels");
    expect(descLower).toContain("review batches");
    expect(descLower).toContain("change sheets");

    // SkillSpector env-var declaration: metadata.openclaw.envVars covers all CLI/API env vars
    expect(parsedFrontmatter.metadata.openclaw.primaryEnv).toBe("PEAL_API_KEY");

    const declaredEnvNames = parsedFrontmatter.metadata.openclaw.envVars.map(
      (entry) => entry.name
    );

    expect(declaredEnvNames).toEqual([
      "PEAL_API_URL",
      "PEAL_API_KEY",
      "PEAL_WORKSPACE_ID",
    ]);

    for (const envEntry of parsedFrontmatter.metadata.openclaw.envVars) {
      expect(envEntry.required, envEntry.name).toBe(false);
      expect(envEntry.description.trim().length, envEntry.name).toBeGreaterThan(
        0
      );
    }

    const declaredEnvSet = new Set(declaredEnvNames);
    const body = skillMd.slice(frontmatterMatch?.[0].length ?? 0);

    // Every uppercase env var referenced in the skill body must be declared under metadata.openclaw.envVars
    const referencedEnvVars = new Set(
      [
        ...body.matchAll(
          /(?:\bexport\s+|\$\{?)(?<name>[A-Z][A-Z0-9_]{2,})\b/gu
        ),
      ].map((match) => match.groups?.["name"] ?? "")
    );

    expect(referencedEnvVars.size).toBeGreaterThan(0);
    expect(
      [...referencedEnvVars].filter((name) => !declaredEnvSet.has(name))
    ).toEqual([]);

    // Canonical API host and API key prefix
    expect(skillMd).toContain("https://api.peal.social/api/mcp");
    expect(skillMd).not.toContain("https://app.peal.social/api/mcp");
    expect(skillMd).not.toContain('PEAL_API_URL="https://app.peal.social"');
    expect(skillMd).toContain("peal_sk_");
    expect(skillMd).not.toContain("peal_live_");

    // SkillSpector E1 & credential hygiene (handles backslash line continuations)
    const logicalLines = body.replaceAll("\\\n", " ").split("\n");

    const badCurlDataLines = logicalLines.filter(
      (line) =>
        /\bcurl\b/u.test(line) &&
        /\s(?:-d|--data(?:-(?:raw|binary|urlencode))?)\b/u.test(line)
    );

    expect(badCurlDataLines).toEqual([]);

    const badCurlSecretLines = logicalLines.filter(
      (line) =>
        /\bcurl\b/u.test(line) &&
        /\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)\b/u.test(line)
    );

    expect(badCurlSecretLines).toEqual([]);

    // SkillSpector AE1: no nonexistent relative script/doc file paths or backticked dotted property names
    const skillDir = path.join(pkgRoot, "skills/peal");

    const relativeFileRefs = [
      ...body.matchAll(
        /\b(?<relPath>(?:scripts|references|assets)\/[A-Za-z0-9_./-]+\.(?:ts|js|mjs|py|sh|md|json|yaml|yml))\b/gu
      ),
    ].flatMap((match) => {
      const relPath = match.groups?.["relPath"] ?? "";

      return relPath.length > 0 && !existsSync(path.join(skillDir, relPath))
        ? [relPath]
        : [];
    });

    expect(relativeFileRefs).toEqual([]);

    const proseWithoutFences = body.replaceAll(/```[\s\S]*?```/gu, "");

    const suspiciousDottedCodeSpans = [
      ...proseWithoutFences.matchAll(/`(?<span>[^`\n]+)`/gu),
    ].flatMap((match) => {
      const span = match.groups?.["span"] ?? "";

      return span.includes(".") &&
        !span.startsWith("https://") &&
        !span.startsWith("/.well-known/") &&
        !/^\$\d+(?:\.\d+)?$/u.test(span)
        ? [span]
        : [];
    });

    expect(suspiciousDottedCodeSpans).toEqual([]);

    // Agent Skills / ClawHub conciseness limit
    expect(skillMd.split("\n").length).toBeLessThanOrEqual(500);

    // Verify exposed MCP tools (the server's allowlist) and human-only exclusions (exact 8) independently
    const humanOnlyTools = [
      "Peal_ApproveAdChange_send",
      "Peal_RejectAdChange_send",
      "Peal_ResolveAdChangeOutcome_send",
      "Peal_RollbackAdChange_send",
      "Peal_ConfigureAdAccountWrites_send",
      "Peal_CancelSubscription_send",
      "Peal_RemovePaymentMethod_send",
      "Peal_EraseWorkspace_send",
    ] as const;

    const exposedSection =
      body.split("### Exposed MCP Tools")[1]?.split("\n## ")[0] ?? "";

    const safetySection =
      body.split("## Hard Safety Rules")[1]?.split("\n## ")[0] ?? "";

    const exposedTools = [
      ...new Set(
        [
          ...exposedSection.matchAll(
            /`(?<tool>Peal_[A-Za-z]+_(?:get|send))`/gu
          ),
        ].map((match) => match.groups?.["tool"] ?? "")
      ),
    ];

    expect(exposedTools.toSorted()).toEqual(servedToolNames().toSorted());

    for (const forbidden of humanOnlyTools) {
      expect(
        exposedTools,
        `Exposed section must omit ${forbidden}`
      ).not.toContain(forbidden);
      expect(
        safetySection,
        `Hard Safety Rules must name omitted command ${forbidden}`
      ).toContain(forbidden);
    }

    expect(safetySection).toContain("structurally omitted");
  });
});
