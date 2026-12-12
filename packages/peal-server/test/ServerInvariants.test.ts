// Executable enforcement of server, domain, and observability invariants:
// Drizzle schema registration, no ad-hoc CREATE TABLE, cron registration,
// no stage branching outside Settings.ts, layerOtlp encapsulation, Billing
// Retry.none, QuotaLedger prune parity, cross-model notification permissions,
// blogs/publishing retry parity, uptime container hardening, server/web
// untraced path parity, Route token normalization, Dashboard MPL metric
// verification, and telemetry PII/cardinality guardrails.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { jobs } from "../src/Jobs.ts";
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

  it("registers every src/Docker/Crons/*.ts module in src/Docker/Crons.ts and pairs 1:1 with src/Jobs.ts", () => {
    const cronsIndex = readFileSync(path.join(serverRoot, "src/Docker/Crons.ts"), "utf8");
    const cronDir = path.join(serverRoot, "src/Docker/Crons");
    const cronFiles = readdirSync(cronDir)
      .filter((name) => name.endsWith(".ts"))
      .toSorted();

    expect(cronFiles.length).toBeGreaterThan(0);

    const wiredJobNames: Array<string> = [];
    for (const file of cronFiles) {
      expect(cronsIndex, `Cron ./Crons/${file} is not imported in src/Docker/Crons.ts`).toContain(
        `./Crons/${file}`,
      );
      const source = readFileSync(path.join(cronDir, file), "utf8");
      const match = /cronJob\(\s*"(?<job>[^"]+)"/u.exec(source);
      expect(match?.groups?.["job"], `${file} must wire a named job via cronJob(...)`).toBeTruthy();
      if (match?.groups?.["job"] !== undefined) wiredJobNames.push(match.groups["job"]);
    }

    expect(wiredJobNames.toSorted()).toStrictEqual(Object.keys(jobs).toSorted());
  });

  it("forbids ad-hoc CREATE TABLE statements in src/ outside Migrations.generated.ts and SharedFakeState.ts", () => {
    const allowed = new Set(["src/Migrations.generated.ts", "src/SharedFakeState.ts"]);
    const violations = walkTs(path.join(serverRoot, "src"))
      .filter((file) => !allowed.has(path.relative(serverRoot, file)))
      .filter((file) => /\bCREATE\s+TABLE\b/iu.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(serverRoot, file));

    expect(violations).toStrictEqual([]);
  });

  it("disables SDK retries (Retry.none) in Stripe policy, payment, and webhook modules", () => {
    for (const rel of [
      "src/Billing/StripeContracts.ts",
      "src/Billing/StripeEvents.ts",
      "src/Billing/StripePayments.ts",
    ]) {
      const source = readFileSync(path.join(serverRoot, rel), "utf8");
      expect(source, `${rel} must apply Retry.none so policies/webhooks control retries`).toContain(
        "Retry.none",
      );
    }
  });

  it("prunes every QuotaLedger bucket prefix in src/Jobs.ts pruneQuotas", () => {
    const jobsSource = readFileSync(path.join(serverRoot, "src/Jobs.ts"), "utf8");
    const pruneBody = jobsSource.split("const pruneQuotas")[1]?.split("/**")[0] ?? "";

    for (const expected of [
      "conversationsBucket",
      '"connect.secret:"',
      '"linkedin."',
      '"youtube."',
      '"inbox.follow:"',
    ]) {
      expect(pruneBody, `pruneQuotas must prune ${expected}`).toContain(expected);
    }
  });

  it("keeps every cross-model permission in notifications/Audience.ts defined by an owning domain model", () => {
    const audience = readFileSync(
      path.join(repoRoot, "packages/peal-domain/notifications/src/Notice/Audience.ts"),
      "utf8",
    );
    const referenced = [
      ...new Set(
        [...audience.matchAll(/const\s+\w+\s*=\s*"(?<perm>[a-z-]+:[a-z-]+)"/gu)].map(
          (m) => m.groups?.["perm"] ?? "",
        ),
      ),
    ];

    expect(referenced.length).toBeGreaterThan(0);

    const domainRoot = path.join(repoRoot, "packages/peal-domain");
    const declaredSources = readdirSync(domainRoot, { withFileTypes: true })
      .values()
      .filter((entry) => entry.isDirectory() && entry.name !== "notifications")
      .flatMap((entry) =>
        ["src/Grants.ts", "src/Permissions.ts"]
          .values()
          .map((rel) => path.join(domainRoot, entry.name, rel))
          .filter((full) => existsSync(full)),
      )
      .map((full) => readFileSync(full, "utf8"))
      .toArray()
      .join("\n");

    for (const perm of referenced) {
      expect(
        declaredSources,
        `Notification permission "${perm}" not found in any owning domain model Grants/Permissions`,
      ).toContain(`"${perm}"`);
    }
  });

  it("keeps blogs retry backoff and rateLimit figures equal to publishing", () => {
    const blogsRetries = readFileSync(
      path.join(repoRoot, "packages/peal-domain/blogs/src/Send/Retries.ts"),
      "utf8",
    );
    const publishingRetries = readFileSync(
      path.join(repoRoot, "packages/peal-domain/publishing/src/Send/Retries.ts"),
      "utf8",
    );
    const extractBlock = (src: string, name: string) =>
      new RegExp(`export const ${name}[^=]*=\\s*(?<body>[\\s\\S]*?);`, "u")
        .exec(src)
        ?.groups?.["body"]?.replaceAll(/\s+/gu, " ")
        .trim();

    expect(extractBlock(blogsRetries, "unavailableBackoff")).toBe(
      extractBlock(publishingRetries, "unavailableBackoff"),
    );
    expect(extractBlock(blogsRetries, "rateLimit")).toBe(
      extractBlock(publishingRetries, "rateLimit"),
    );
  });

  it("keeps container hardening enabled on the Uptime stack container", () => {
    const uptime = readFileSync(
      path.join(repoRoot, "packages/peal-stacks/global/uptime/src/Uptime.ts"),
      "utf8",
    );
    expect(uptime).toContain("readOnlyRootFilesystem: true");
    expect(uptime).toContain("noNewPrivileges: true");
    expect(uptime).toContain('capDrop: ["ALL"]');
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
    const webInstrumentationPath = path.join(repoRoot, "packages/peal-web/src/instrumentation.ts");

    if (!existsSync(webInstrumentationPath)) {
      return;
    }

    const webInstrumentation = readFileSync(webInstrumentationPath, "utf8");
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
      path.join(repoRoot, "packages/peal-stacks/stages/telemetry/src/Dashboards.ts"),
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
      readFileSync(
        path.join(serverRoot, "src/ProductAnalytics/PostHogProductAnalytics.ts"),
        "utf8",
      ),
      readFileSync(path.join(serverRoot, "src/ProductAnalytics/Correlation.ts"), "utf8"),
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
