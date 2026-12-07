// Verifies the AGENTS.md rule that every runtime environment variable read by
// the server, AI processes, and docs (excluding test-only harnesses and
// peal-blog) is documented in both EN and FR `environment-variables.mdx`.
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const packagesRoot = path.resolve(import.meta.dirname, "..", "..");
const docsRoot = path.resolve(import.meta.dirname, "..", "docs");

const walkTs = (dir: string): string[] => {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);

    if (statSync(full).isDirectory()) {
      return walkTs(full);
    }

    return full.endsWith(".ts") ? [full] : [];
  });
};

const extractConfigVars = (source: string): readonly string[] =>
  [
    ...source.matchAll(
      /(?:Config\.\w+|optional|platformsOf|secretOrStandIn)\(\s*"(?<name>[A-Z][A-Z0-9_]+)"/gu
    ),
  ].flatMap((match) =>
    match.groups?.["name"] === undefined ? [] : [match.groups["name"]]
  );

const extractDocsVars = (source: string): readonly string[] =>
  [
    ...source.matchAll(/fromEnvironment\(\s*"(?<name>[A-Z][A-Z0-9_]+)"\s*\)/gu),
  ].flatMap((match) =>
    match.groups?.["name"] === undefined ? [] : [match.groups["name"]]
  );

// Test-only harness switches that are never set on a deployed instance.
const internalTestOnlyVars = new Set([
  "PEAL_FAKE_PLATFORM",
  "PEAL_TEST_ROUTES",
  "SHORT_LINKS_TEST_ROUTES",
]);

const resolveEnvDoc = (locale: "en" | "fr"): string => {
  const candidates =
    locale === "en"
      ? [
          path.join(
            docsRoot,
            "pealapi",
            "self-hosting",
            "environment-variables.mdx"
          ),
          path.join(docsRoot, "self-hosting", "environment-variables.mdx"),
        ]
      : [
          path.join(
            docsRoot,
            "fr",
            "pealapi",
            "self-hosting",
            "environment-variables.mdx"
          ),
          path.join(
            docsRoot,
            "fr",
            "self-hosting",
            "environment-variables.mdx"
          ),
        ];

  const match = candidates.find((candidate) => existsSync(candidate));

  if (match === undefined) {
    throw new Error(
      `Missing ${locale.toUpperCase()} environment-variables.mdx in ${candidates.join(", ")}`
    );
  }

  return readFileSync(match, "utf-8");
};

const collectRuntimeEnvVars = (): readonly string[] => {
  const serverAndAiSources = [
    ...walkTs(path.join(packagesRoot, "peal-server", "src")),
    ...walkTs(path.join(packagesRoot, "peal-ai", "src")),
  ].filter((filePath) => !filePath.includes(`${path.sep}Docker${path.sep}`));

  const vars = new Set<string>(
    serverAndAiSources.flatMap((filePath) =>
      extractConfigVars(readFileSync(filePath, "utf-8"))
    )
  );

  // Prefix-expanded AI assistant env vars (`PEAL_AI_*`, `PEAL_AI_IMAGE_*`).
  for (const prefix of ["PEAL_AI", "PEAL_AI_IMAGE"]) {
    for (const suffix of ["PROVIDER", "API_KEY", "MODEL", "BASE_URL"]) {
      vars.add(`${prefix}_${suffix}`);
    }
  }

  const blumeConfig = readFileSync(
    path.join(packagesRoot, "peal-docs", "blume.config.ts"),
    "utf-8"
  );

  for (const name of extractDocsVars(blumeConfig)) {
    vars.add(name);
  }

  return [...vars].filter((name) => !internalTestOnlyVars.has(name)).toSorted();
};

describe("environment variables documentation coverage", () => {
  it("documents every server, AI, and docs environment variable in EN and FR", () => {
    const requiredVars = collectRuntimeEnvVars();
    const enDoc = resolveEnvDoc("en");
    const frDoc = resolveEnvDoc("fr");

    expect(requiredVars.length).toBeGreaterThan(80);

    const missingEn = requiredVars.filter(
      (name) => !enDoc.includes(`\`${name}\``)
    );

    const missingFr = requiredVars.filter(
      (name) => !frDoc.includes(`\`${name}\``)
    );

    expect(missingEn).toEqual([]);
    expect(missingFr).toEqual([]);
  });
});
