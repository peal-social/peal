import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { schedulerScript } from "../src/Docker/Backups.ts";
import { collectorConfig, collectorConfigText } from "../src/Docker/CollectorConfig.ts";
import { jobs } from "../src/Jobs.ts";

// The App stack's alert rules (`grafana/alerting/rules.yaml`) read names
// the server's processes report: each name a rule reads is tied here to
// what reports it, so a rename breaks this test rather than an alert.

const root = new URL("..", import.meta.url).pathname;

/** A server stage's collector, as the App stack writes it (`CollectorConfig.ts`). */
const serverOptions = { telemetry: "production", stage: "production", axiom: undefined, operator: undefined } as const;
const rules = readFileSync(join(root, "grafana/alerting/rules.yaml"), "utf8");
const expressions = [...rules.matchAll(/^\s+expr: (.+)$/gmu)].map((match) => match[1] ?? "");

/** The crons a rule names, from its `cron=~"a|b"` matcher. */
const cronsIn = (uid: string): ReadonlyArray<string> => {
  const block = rules.slice(rules.indexOf(`uid: ${uid}\n`));
  const matcher = /cron=~"(?<names>[^"]+)"/u.exec(block)?.groups?.["names"] ?? "";
  return matcher.split("|");
};

describe("the App stack's alert rules", () => {
  it("each have a uid of their own", () => {
    const uids = [...rules.matchAll(/- uid: (\S+)/gu)].map((match) => match[1]);
    expect(uids.length).toBeGreaterThanOrEqual(10);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it("cover what main alerted on: requests, publishing, crons, disk, memory and backups", () => {
    for (const uid of [
      "peal-api-failing-requests",
      "peal-publishing-stalled",
      "peal-crons-stopped",
      "peal-daily-crons-stopped",
      "peal-disk-almost-full",
      "peal-memory-low",
      "peal-backup-stale",
      "peal-backup-failed",
      "peal-raid-degraded",
      "peal-disk-failing",
    ]) {
      expect(rules).toContain(`uid: ${uid}\n`);
    }
  });

  it("watch every cron, each once", () => {
    const named = [...cronsIn("peal-crons-stopped"), ...cronsIn("peal-daily-crons-stopped")];
    expect(named.toSorted()).toEqual(Object.keys(jobs).toSorted());
  });

  it("read the crons' gauge under the name the runners export", () => {
    const jobsSource = readFileSync(join(root, "src/Jobs.ts"), "utf8");
    expect(jobsSource).toContain('Metric.gauge("peal.cron.last_success"');
    expect(jobsSource).toContain("{ cron: name }");
    expect(expressions.filter((expr) => expr.includes("peal_cron_")).every((expr) => expr.includes("peal_cron_last_success{"))).toBe(true);
  });

  it("read the backups' gauges under the names the scheduler posts, in seconds", () => {
    const script = schedulerScript();
    for (const name of ["peal_backup_last_success_timestamp", "peal_backup_last_failure_timestamp"]) {
      expect(script).toContain(`${name}=`);
      expect(expressions.some((expr) => expr.includes(`${name}_seconds`))).toBe(true);
    }
    expect(script).toContain('\\"unit\\": \\"s\\"');
  });

  it("read publishing's steps by the names its model gives them", () => {
    const publishing = join(root, "../peal-domain/publishing/src/Send");
    expect(readFileSync(join(publishing, "Dispatch.policy.ts"), "utf8")).toContain('Domain.Policy(\n  "Dispatch"');
    expect(readFileSync(join(publishing, "SendTarget.saga.ts"), "utf8")).toContain('Domain.Saga(\n  "SendTarget"');
  });

  it("read the Api's answers from the line it logs for each", () => {
    const answers = readFileSync(join(root, "src/Docker/Answers.ts"), "utf8");
    expect(answers).toContain('Effect.logInfo("answered")');
    expect(answers).toContain('"http.status": response.status');
    expect(readFileSync(join(root, "src/Docker/PealApi.ts"), "utf8")).toContain('ExportToCollector("peal-api")');
  });

  it("read the RAID arrays' and the disks' health under the names a dedicated server's timer posts", () => {
    const script = readFileSync(join(root, "../peal-stacks/servers/src/Host/DiskHealth.ts"), "utf8");
    for (const name of ["peal_host_raid_degraded", "peal_host_disks_failing"]) {
      expect(script).toContain(`gauge ${name} `);
      expect(expressions.some((expr) => expr.includes(`${name}[45m]`))).toBe(true);
    }
    // It reaches the collector's OTLP port inside its container, the port a server's configuration opens.
    expect(script).toContain("http://127.0.0.1:4318/v1/metrics");
    expect(collectorConfigText(serverOptions)).toContain('"endpoint": "0.0.0.0:4318"');
  });

  it("read the server's disk and memory from what a server stage's collector scrapes of the host", () => {
    const collector = collectorConfig(serverOptions);
    expect(collector.receivers.host_metrics?.root_path).toBe("/hostfs");
    expect(collector.receivers.host_metrics?.scrapers.filesystem.include_mount_points).toStrictEqual({
      match_type: "strict",
      mount_points: ["/"],
    });
    expect(collector.receivers.host_metrics?.scrapers.memory).toStrictEqual({});
    expect(collector.service.pipelines.metrics.receivers).toStrictEqual(["otlp", "host_metrics"]);
    expect(expressions.some((expr) => expr.includes('system_filesystem_usage_bytes{mountpoint="/", state="free"}'))).toBe(true);
    expect(expressions.some((expr) => expr.includes("system_memory_usage_bytes{"))).toBe(true);
  });
});
