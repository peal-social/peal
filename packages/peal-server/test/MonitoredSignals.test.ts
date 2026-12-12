import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { schedulerScript } from "../src/Docker/Backups.ts";
import {
  collectorConfig,
  collectorConfigText,
  collectorInternalMetrics,
} from "../src/Docker/CollectorConfig.ts";
import { allCronNames, jobs } from "../src/Jobs.ts";

// The Telemetry stack's monitors at Axiom (`peal-stacks/stages/telemetry/src/Monitors.ts`)
// read names the server's processes report: EVERY metric name, label, service name,
// and log body a monitor reads is tied here to what emits it, so a rename breaks
// this contract test rather than silently breaking an alert.

const root = new URL("..", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), "utf8");
const monitors = read("../peal-stacks/stages/telemetry/src/Monitors.ts");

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
  postgres: {
    endpoint: "postgres:5432",
    username: "peal_metrics",
    database: "peal",
  },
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

const collectServerEmittedMetrics = (dir: string): ReadonlySet<string> => {
  const names = new Set<string>();
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        const source = readFileSync(full, "utf8");
        for (const match of source.matchAll(
          /Metric\.(?:counter|gauge|histogram|summary|frequency)\(\s*"(?<name>[^"]+)"/gu,
        )) {
          const metricName = match.groups?.["name"];
          if (metricName !== undefined) names.add(metricName);
        }
      }
    }
  };
  walk(dir);
  return names;
};

describe("the signals the monitors read", () => {
  it("name daily crons that exist; every other cron (including mediaOrphanSweep) is watched hourly", () => {
    const daily = listIn("dailyCrons");
    expect(daily.length).toBeGreaterThan(0);
    for (const cron of daily) expect(Object.keys(jobs)).toContain(cron);
    expect(allCronNames).toContain("mediaOrphanSweep");
  });

  it("read cron counters and gauges under the names the runners export", () => {
    const jobsSource = read("src/Jobs.ts");
    const orphanSweepSource = read("src/Media/OrphanSweepCron.ts");
    expect(jobsSource).toContain('Metric.counter("peal.cron.runs"');
    expect(jobsSource).toContain('Metric.gauge("peal.cron.last_success"');
    expect(jobsSource).toContain('Metric.histogram("peal.cron.duration"');
    expect(jobsSource).toContain("{ cron: name, outcome }");
    expect(orphanSweepSource).toContain('recordCronRun("mediaOrphanSweep"');
    expect(monitors).toContain('metric("peal.cron.runs")');
    expect(monitors).toContain('outcome == "ok"');
    expect(monitors).toContain('outcome == "failed"');
  });

  it("read HTTP RED metrics under the names Api, web, and blog emit", () => {
    const httpMetrics = read("src/HttpMetrics.ts");
    const webInstrPath = join(root, "../peal-web/src/instrumentation.ts");
    const blogInstr = read("../peal-blog/src/telemetry.ts");
    const sources = [
      httpMetrics,
      ...(existsSync(webInstrPath) ? [readFileSync(webInstrPath, "utf8")] : []),
      blogInstr,
    ];

    for (const source of sources) {
      expect(source).toContain("peal.http.requests");
      expect(source).toContain("http.server.request.duration");
      expect(source).toContain("http.response.status_code");
      expect(source).toContain("peal.surface");
    }
    expect(monitors).toContain('mpl(metricsDataset, "peal.http.requests")');
    expect(monitors).toContain('metric("http.server.request.duration")');
    expect(monitors).toContain("`peal.surface`");
  });

  it("read client error, product analytics, and billing correlation counters under the names the server emits", () => {
    const clientErrors = read("src/ClientErrors.ts");
    const analytics = read("src/ProductAnalytics/PostHogProductAnalytics.ts");
    const correlation = read("src/ProductAnalytics/Correlation.ts");
    const domainMetrics = read("src/DomainMetrics.ts");
    expect(clientErrors).toContain('Metric.counter("peal.client_errors"');
    expect(clientErrors).toContain('Metric.counter("peal.client_errors.dropped"');
    expect(clientErrors).toContain("The web app reported an error");
    expect(analytics).toContain('Metric.counter("peal.product_analytics.events"');
    expect(correlation).toContain('Metric.counter("peal.product_analytics.correlation"');
    expect(domainMetrics).toContain('Metric.counter("peal.billing.webhooks"');
    expect(domainMetrics).toContain('Metric.counter("peal.billing.metering"');
    expect(domainMetrics).toContain('Metric.counter("peal.billing.reconciliation.runs"');
    expect(domainMetrics).toContain('Metric.gauge("peal.billing.reconciliation.drift"');

    expect(monitors).toContain('metric("peal.client_errors")');
    expect(monitors).toContain('metric("peal.client_errors.dropped")');
    expect(monitors).toContain('metric("peal.product_analytics.events")');
    expect(monitors).toContain('metric("peal.product_analytics.correlation")');
    expect(monitors).toContain('metric("peal.billing.webhooks")');
    expect(monitors).toContain('metric("peal.billing.metering")');
    expect(monitors).toContain('metric("peal.billing.reconciliation.runs")');
    expect(monitors).toContain('metric("peal.billing.reconciliation.drift")');
    expect(monitors).toContain('startswith "/pulse"');
    expect(monitors).toContain('body != "The web app reported an error"');

    // Trace queries must use real Alchemy Domain span attributes (`domain.policy`/`domain.saga`),
    // never the metric-only label `domain.consumer`.
    const dashboards = read("../peal-stacks/stages/telemetry/src/Dashboards.ts");
    expect(monitors).not.toContain("['attributes.custom']['domain.consumer']");
    expect(dashboards).not.toContain("['attributes.custom']['domain.consumer']");
    // Outbound webhook monitor outcomes must match what ReceiversLive actually emits.
    expect(monitors).toContain('["failed", "timeout", "connection", "refused"]');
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

  it("read the Api's answers and service names from what the services export", () => {
    const answers = read("src/Docker/Answers.ts");
    expect(answers).toContain('Effect.logInfo("answered")');
    expect(answers).toContain('"http.status": response.status');
    expect(answers).toContain("duration_ms: durationMs");
    expect(answers).toContain('"http.route"');
    expect(read("src/Docker/PealApi.ts")).toContain('ExportToCollector("peal-api")');
    expect(monitors).toContain("['service.name']");
    expect(monitors).toContain('"peal-api"');
    expect(monitors).toContain('"peal-runner"');
    expect(monitors).toContain('"peal-web"');
    expect(monitors).toContain('"peal-blog"');
    expect(monitors).toContain('"peal-docs"');
  });

  it("read the RAID arrays', disks', and container health under the names host timers post", () => {
    const diskScript = read("../peal-stacks/stages/servers/src/Host/DiskHealth.ts");
    const containerScript = read("../peal-stacks/stages/servers/src/Host/ContainerHealth.ts");
    for (const name of ["peal_host_raid_degraded", "peal_host_disks_failing"]) {
      expect(diskScript).toContain(`gauge ${name} `);
      expect(monitors).toContain(`metric("${name}")`);
    }
    for (const name of ["peal_service_running", "peal_container_oom_killed"]) {
      expect(containerScript).toContain(`gauge_service ${name} `);
      expect(monitors).toContain(`metric("${name}")`);
    }
    expect(diskScript).toContain("http://127.0.0.1:4318/v1/metrics");
    expect(containerScript).toContain("http://127.0.0.1:4318/v1/metrics");
    expect(collectorConfigText(serverOptions)).toContain('"endpoint": "0.0.0.0:4318"');
  });

  it("read Postgres, host, and collector internal metrics from what the collector scrapes", () => {
    const collector = collectorConfig(serverOptions);
    expect(collector.receivers.host_metrics?.root_path).toBe("/hostfs");
    expect(
      collector.receivers.host_metrics?.scrapers.filesystem.include_mount_points,
    ).toStrictEqual({
      match_type: "strict",
      mount_points: ["/"],
    });
    expect(collector.receivers.host_metrics?.scrapers.memory).toStrictEqual({});
    expect(collector.service.pipelines.metrics.receivers).toStrictEqual([
      "otlp",
      "host_metrics",
      "postgresql",
    ]);
    for (const name of [
      "system.filesystem.usage",
      "system.memory.usage",
      "postgresql.backends",
      "postgresql.connection.max",
      "postgresql.deadlocks",
    ]) {
      expect(monitors).toContain(`metric("${name}")`);
    }
    for (const name of [
      "otelcol_exporter_send_failed_spans",
      "otelcol_exporter_send_failed_log_records",
      "otelcol_exporter_send_failed_metric_points",
      "otelcol_processor_refused_spans",
    ]) {
      expect(collectorInternalMetrics).toContain(name);
      expect(monitors).toContain(`metric("${name}")`);
    }
  });

  it("never leaves any metric(...) reference in Monitors.ts unverified", () => {
    const referenced = new Set(
      [...monitors.matchAll(/metric\("(?<name>[^"]+)"\)/gu)].map((m) => m.groups?.["name"] ?? ""),
    );
    const serverMetrics = collectServerEmittedMetrics(join(root, "src"));
    // Non-server emitters (collector scrapers, host timers, backup cron, Alchemy domain runtime).
    const externalSources = new Set([
      "domain.lag",
      "domain.runs",
      "otelcol_exporter_send_failed_spans",
      "otelcol_exporter_send_failed_log_records",
      "otelcol_exporter_send_failed_metric_points",
      "otelcol_processor_refused_spans",
      "peal_service_running",
      "postgresql.backends",
      "postgresql.connection.max",
      "postgresql.deadlocks",
      "peal_container_oom_killed",
      "system.filesystem.usage",
      "system.memory.usage",
      "peal_host_raid_degraded",
      "peal_host_disks_failing",
      "peal_backup_last_success_timestamp",
      "peal_backup_last_failure_timestamp",
    ]);
    for (const name of referenced) {
      expect(
        serverMetrics.has(name) || externalSources.has(name),
        `Unverified monitor metric: ${name}`,
      ).toBe(true);
    }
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
