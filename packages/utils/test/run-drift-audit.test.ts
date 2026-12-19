import { describe, expect, test } from "bun:test";

import {
  computeDriftCacheKey,
  parseAuditCliArgs,
  sanitizeAgyEnv,
} from "../src/run-drift-audit.ts";

describe("run-drift-audit helpers", () => {
  test("parses CLI flags and respects DRIFT_AGY_MODEL default override", () => {
    const defaults = parseAuditCliArgs([], "gemini-4-neon-medium");
    expect(defaults).toEqual({
      allowMissingAuth: false,
      baseRef: "origin/main",
      commentOutPath: "",
      failOnDrift: false,
      force: false,
      githubOutputPath: "",
      model: "gemini-4-neon-medium",
      noCache: false,
      staged: false,
      timeout: "10m",
    });

    const explicit = parseAuditCliArgs(
      [
        "--base-ref",
        "origin/release",
        "--model",
        "gemini-4-neon-high",
        "--timeout",
        "5m",
        "--fail-on-drift",
        "--allow-missing-auth",
        "--no-cache",
        "--staged",
        "--force",
      ],
      "gemini-4-neon-low"
    );

    expect(explicit.baseRef).toBe("origin/release");
    expect(explicit.model).toBe("gemini-4-neon-high");
    expect(explicit.timeout).toBe("5m");
    expect(explicit.failOnDrift).toBe(true);
    expect(explicit.allowMissingAuth).toBe(true);
    expect(explicit.noCache).toBe(true);
    expect(explicit.staged).toBe(true);
    expect(explicit.force).toBe(true);
  });

  test("strips GitHub tokens and all pay-as-you-go Google/Vertex env vars", () => {
    const cleaned = sanitizeAgyEnv({
      AGY_ADC_AUTH: "1",
      GEMINI_API_KEY: "synthetic-key",
      GH_TOKEN: "synthetic-gh",
      GITHUB_TOKEN: "synthetic-github",
      GOOGLE_API_KEY: "synthetic-google",
      GOOGLE_APPLICATION_CREDENTIALS: "/tmp/creds.json",
      GOOGLE_GENAI_USE_VERTEXAI: "true",
      HOME: "/Users/dev",
      PATH: "/usr/bin",
    });

    expect(cleaned).toEqual({
      HOME: "/Users/dev",
      PATH: "/usr/bin",
    });
  });

  test("changes content-hash cache key when diff, model, or candidate file content changes", () => {
    const base = computeDriftCacheKey({
      candidateSnapshots: [
        ["packages/skills/skills/peal/SKILL.md", "v1 skill"],
      ],
      changedAreas: ["cli"],
      diffText: "+console.log('a')",
      model: "gemini-4-neon-high",
    });

    const same = computeDriftCacheKey({
      candidateSnapshots: [
        ["packages/skills/skills/peal/SKILL.md", "v1 skill"],
      ],
      changedAreas: ["cli"],
      diffText: "+console.log('a')",
      model: "gemini-4-neon-high",
    });

    expect(same).toBe(base);

    const diffChanged = computeDriftCacheKey({
      candidateSnapshots: [
        ["packages/skills/skills/peal/SKILL.md", "v1 skill"],
      ],
      changedAreas: ["cli"],
      diffText: "+console.log('b')",
      model: "gemini-4-neon-high",
    });

    expect(diffChanged).not.toBe(base);

    const docChanged = computeDriftCacheKey({
      candidateSnapshots: [
        ["packages/skills/skills/peal/SKILL.md", "v2 skill"],
      ],
      changedAreas: ["cli"],
      diffText: "+console.log('a')",
      model: "gemini-4-neon-high",
    });

    expect(docChanged).not.toBe(base);

    const modelChanged = computeDriftCacheKey({
      candidateSnapshots: [
        ["packages/skills/skills/peal/SKILL.md", "v1 skill"],
      ],
      changedAreas: ["cli"],
      diffText: "+console.log('a')",
      model: "gemini-4-neon-medium",
    });

    expect(modelChanged).not.toBe(base);
  });
});
