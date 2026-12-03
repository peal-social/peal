import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { schedulerScript } from "../src/Docker/Backups.ts";
import { collectorConfig, collectorConfigText } from "../src/Docker/CollectorConfig.ts";
import { jobs } from "../src/Jobs.ts";

// The Telemetry stack's monitors at Axiom (`peal-stacks/telemetry/src/Monitors.ts`)
// read names the server's processes report: each name a monitor reads is
// tied here to what reports it, so a rename breaks this test rather than
// an alert.

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");
const monitors = read("../peal-stacks/telemetry/src/Monitors.ts");

/** A server stage's collector, as the App stack writes it (`CollectorConfig.ts`). */
const serverOptions = {
  telemetry: "production",
  memoryMiB: 192,
  stage: "production",
  axiom: {
    edgeUrl: "https://eu-central-1.aws.edge.axiom.co",
    datasets: {
      traces: "peal-production-traces",
      logs: "peal-production-logs",
      metrics: "peal-production-metrics",
    },
  },
  operator: undefined,
} as const;

/** The names a `const <name> = [...] as const` list of the monitors holds. */
const listIn = (name: string): ReadonlyArray<string> => {
  const list = new RegExp(`export const ${name} = \\[(?<items>[^\\]]*)\\] as const`, "u").exec(
    monitors,
  )?.groups?.["items"];
  return [...(list ?? "").matchAll(/"(?<item>[^"]+)"/gu)].map(
    (match) => match.groups?.["item"] ?? "",
  );
};

describe("the signals the monitors read", () => {
  it("name daily crons that exist; every other cron is watched hourly", () => {
    const daily = listIn("dailyCrons");
    expect(daily.length).toBeGreaterThan(0);
    for (const cron of daily) expect(Object.keys(jobs)).toContain(cron);
  });

  it("read the crons' gauge under the name the runners export", () => {
    const jobsSource = read("src/Jobs.ts");
    expect(jobsSource).toContain('Metric.gauge("peal.cron.last_success"');
    expect(jobsSource).toContain("{ cron: name }");
    expect(monitors).toContain('metric("peal.cron.last_success")');
  });

  it("read the backups' gauges under the names the scheduler posts, in seconds", () => {
    const script = schedulerScript();
    for (const name of [
      "peal_backup_last_success_timestamp",
      "peal_backup_last_failure_timestamp",
    ]) {
      expect(script).toContain(`${name}=`);
      expect(monitors).toContain(`metric("${name}")`);
    }
    expect(script).toContain('\\"unit\\": \\"s\\"');
  });

  it("read publishing's steps by the names its model gives them", () => {
    const publishing = join(root, "../peal-domain/publishing/src/Send");
    expect(readFileSync(join(publishing, "Dispatch.policy.ts"), "utf8")).toContain(
      'Domain.Policy(\n  "Dispatch"',
    );
    expect(readFileSync(join(publishing, "SendTarget.saga.ts"), "utf8")).toContain(
      'Domain.Saga(\n  "SendTarget"',
    );
    expect(listIn("publishingConsumers").toSorted()).toStrictEqual(["Dispatch", "SendTarget"]);
  });

  it("read the Api's answers from the line it logs for each, under the Api's service name", () => {
    const answers = read("src/Docker/Answers.ts");
    expect(answers).toContain('Effect.logInfo("answered")');
    expect(answers).toContain('"http.status": response.status');
    expect(read("src/Docker/PealApi.ts")).toContain('ExportToCollector("peal-api")');
    expect(monitors).toContain(`['service.name'] == "peal-api" and body == "answered"`);
    expect(monitors).toContain('logAttribute("http.status")');
  });

  it("read the RAID arrays' and the disks' health under the names a dedicated server's timer posts", () => {
    const script = read("../peal-stacks/servers/src/Host/DiskHealth.ts");
    for (const name of ["peal_host_raid_degraded", "peal_host_disks_failing"]) {
      expect(script).toContain(`gauge ${name} `);
      expect(monitors).toContain(`metric("${name}")`);
    }
    // It reaches the collector's OTLP port inside its container, the port a server's configuration opens.
    expect(script).toContain("http://127.0.0.1:4318/v1/metrics");
    expect(collectorConfigText(serverOptions)).toContain('"endpoint": "0.0.0.0:4318"');
  });

  it("read the server's disk and memory from what a server stage's collector scrapes of the host", () => {
    const collector = collectorConfig(serverOptions);
    expect(collector.receivers.host_metrics?.root_path).toBe("/hostfs");
    expect(
      collector.receivers.host_metrics?.scrapers.filesystem.include_mount_points,
    ).toStrictEqual({
      match_type: "strict",
      mount_points: ["/"],
    });
    expect(collector.receivers.host_metrics?.scrapers.memory).toStrictEqual({});
    expect(collector.service.pipelines.metrics.receivers).toStrictEqual(["otlp", "host_metrics"]);
    expect(monitors).toContain('metric("system.filesystem.usage")');
    expect(monitors).toContain('metric("system.memory.usage")');
  });
});

describe("the backups' scheduler", () => {
  it("reports to the collector where the stage runs one, and to no one elsewhere", () => {
    const reporting = schedulerScript();
    expect(reporting).toContain("http://otel-collector:4318/v1/metrics");
    expect(reporting).not.toContain("  return 0\n");
    const silent = schedulerScript(false);
    expect(silent).toContain("report() {\n  return 0\n");
    // The rest of the script is the same: the backups run all the same.
    expect(silent.replace("  return 0\n", "")).toBe(reporting);
  });
});
