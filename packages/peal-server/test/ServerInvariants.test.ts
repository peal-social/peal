// Executable enforcement of server and observability invariants previously
// documented only in AGENTS.md files and .agents/skills/peal-obs:
// Drizzle schema registration, cron registration, no stage branching outside
// Settings.ts, layerOtlp encapsulation, server/web untraced path parity,
// Dashboard MPL metric verification, and telemetry PII/cardinality guardrails.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { normalizeHttpRoute } from "../src/Route.ts";
import { untracedExactPaths, untracedPathPrefixes } from "../src/Telemetry.ts";

const serverRoot = path.join(import.meta.dirname, "..");
const repoRoot = path.join(serverRoot, "../..");

const walkTs = (dir: string): ReadonlyArray<string> => {
  if (!existsSync(dir)) return [];
  const out: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTs(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
};

describe("server structural invariants", () => {
  it("registers every src/*/schema.ts in drizzle.config.ts", () => {
    const drizzleConfig = readFileSync(path.join(serverRoot, "drizzle.config.ts"), "utf8");
    const schemas = walkTs(path.join(serverRoot, "src")).filter((file) =>
      file.endsWith("/schema.ts"),
    );

    expect(schemas.length).toBeGreaterThan(0);

    for (const schema of schemas) {
      const rel = path.relative(serverRoot, schema);
      expect(drizzleConfig, `Missing ${rel} in drizzle.config.ts`).toContain(rel);
    }
  });

  it("registers every src/Docker/Crons/*.ts module in src/Docker/Crons.ts", () => {
    const cronsIndex = readFileSync(path.join(serverRoot, "src/Docker/Crons.ts"), "utf8");
    const cronFiles = readdirSync(path.join(serverRoot, "src/Docker/Crons"))
      .filter((name) => name.endsWith(".ts"))
      .toSorted();

    expect(cronFiles.length).toBeGreaterThan(0);

    for (const file of cronFiles) {
      expect(cronsIndex, `Cron ./Crons/${file} is not imported in src/Docker/Crons.ts`).toContain(
        `./Crons/${file}`,
      );
    }
  });

  it("keeps stage literal branching inside src/Docker/Settings.ts only", () => {
    const violations = walkTs(path.join(serverRoot, "src/Docker"))
      .filter((file) => path.basename(file) !== "Settings.ts")
      .filter((file) =>
        /stage\s*===?\s*["'](?:sandbox|production)["']/u.test(readFileSync(file, "utf8")),
      )
      .map((file) => path.relative(serverRoot, file));

    expect(violations).toStrictEqual([]);
  });

  it("calls Alchemy.Telemetry.layerOtlp only inside src/Telemetry.ts", () => {
    const callers = walkTs(path.join(serverRoot, "src"))
      .filter((file) => readFileSync(file, "utf8").includes("layerOtlp"))
      .map((file) => path.relative(serverRoot, file));

    expect(callers).toStrictEqual(["src/Telemetry.ts"]);
  });
});

describe("observability privacy, parity, and dashboard signal invariants", () => {
  it("keeps peal-web untraced paths aligned with every server untraced exact path and prefix", () => {
    const webInstrumentation = readFileSync(
      path.join(repoRoot, "packages/peal-web/src/instrumentation.ts"),
      "utf8",
    );
    const fnBody =
      webInstrumentation.split("export const isUntracedWebPath")[1]?.split("\n};")[0] ?? "";

    for (const exact of untracedExactPaths) {
      expect(fnBody, `peal-web isUntracedWebPath must include exact path "${exact}"`).toContain(
        `"${exact}"`,
      );
    }
    for (const prefix of untracedPathPrefixes) {
      expect(fnBody, `peal-web isUntracedWebPath must include prefix "${prefix}"`).toContain(
        `"${prefix}"`,
      );
    }
  });

  it("normalizes every untraced capability prefix in Route.ts so secret tokens never survive", () => {
    for (const prefix of untracedPathPrefixes) {
      const normalized = normalizeHttpRoute(`${prefix}short-tok`);
      expect(
        normalized,
        `normalizeHttpRoute("${prefix}short-tok") leaked capability token: ${normalized}`,
      ).not.toContain("short-tok");
    }
  });

  it("verifies every metric in Dashboards.ts mplQueryPackOf is emitted by a known source", () => {
    const dashboards = readFileSync(
      path.join(repoRoot, "packages/peal-stacks/telemetry/src/Dashboards.ts"),
      "utf8",
    );
    const packSection = dashboards.split("export const mplQueryPackOf")[1] ?? "";
    const metrics = [
      ...new Set(
        [...packSection.matchAll(/m\("(?<name>[^"]+)"\)/gu)].map(
          (match) => match.groups?.["name"] ?? "",
        ),
      ),
    ];

    expect(metrics.length).toBeGreaterThan(0);

    const emitters = [
      readFileSync(path.join(serverRoot, "src/HttpMetrics.ts"), "utf8"),
      readFileSync(path.join(serverRoot, "src/DomainMetrics.ts"), "utf8"),
      readFileSync(path.join(serverRoot, "src/Jobs.ts"), "utf8"),
      readFileSync(path.join(serverRoot, "src/RuntimeMetrics.ts"), "utf8"),
      readFileSync(path.join(serverRoot, "src/Docker/CollectorConfig.ts"), "utf8"),
      readFileSync(path.join(repoRoot, "packages/peal-ai/src/Telemetry.ts"), "utf8"),
    ].join("\n");

    const collectorScraped = new Set([
      "postgresql.backends",
      "postgresql.connection.max",
      "otelcol_process_memory_rss",
    ]);

    for (const name of metrics) {
      const emitted = emitters.includes(name) || collectorScraped.has(name);
      expect(emitted, `Dashboard MPL metric "${name}" has no verified emitter`).toBe(true);
    }
  });

  it("never passes banned PII or unbounded identifier keys to Effect.annotateLogs, Metric.tagged, or Effect.withSpan", () => {
    const bannedKey = /\b(?:email|userId|workspaceId|postId|accountId|prompt|completion)\b/u;
    const telemetryCall = /(?:Effect\.annotateLogs|Metric\.tagged|Effect\.withSpan)/u;
    const violations: Array<string> = [];

    for (const dir of [path.join(serverRoot, "src"), path.join(repoRoot, "packages/peal-ai/src")]) {
      for (const file of walkTs(dir)) {
        const lines = readFileSync(file, "utf8").split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i] ?? "";
          if (telemetryCall.test(line) && bannedKey.test(line)) {
            violations.push(`${path.relative(repoRoot, file)}:${i + 1}: ${line.trim()}`);
          }
        }
      }
    }

    expect(violations).toStrictEqual([]);
  });
});
