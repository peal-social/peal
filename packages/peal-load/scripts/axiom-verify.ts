// Axiom three-way verification script for Peal load tests.
// Queries peal-<stage>-logs, peal-<stage>-traces, and peal-<stage>-metrics
// over [startIso, endIso] via the authenticated `axiom` CLI to verify:
// 1. Server-side HTTP request count, status breakdown, and 5xx rate
// 2. OTel collector drop/refusal/export-failure self-metrics (must be 0)
// 3. Tail-sampling counts & ratios + untraced route filtering
// 4. PII / secret / client IP redaction audit (must be 0 leaks)
// 5. Ingest volume (event counts & estimated MB/hour vs 100 GB monthly cap)
//
// Usage:
//   bun scripts/axiom-verify.ts <stage:production|sandbox> <startIso> <endIso> [canaryPattern]
const [stage = "production", startIso = "", endIso = "", canaryPattern = ""] = process.argv.slice(2);

if (startIso === "" || endIso === "") {
  console.error(
    "Usage: bun scripts/axiom-verify.ts <production|sandbox> <startIso> <endIso> [canaryToken]",
  );
  process.exit(1);
}

const logsDs = `['peal-${stage}-logs']`;
const tracesDs = `['peal-${stage}-traces']`;

const runApl = async (title: string, apl: string) => {
  console.log(`\n=== ${title} ===`);
  const proc = Bun.spawn(
    [
      "axiom",
      "query",
      apl,
      `--start-time=${startIso}`,
      `--end-time=${endIso}`,
      "--format=table",
    ],
    { stderr: "pipe", stdout: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    console.log(`QUERY ERROR (exit ${code}): ${stderr.trim()}`);
    return;
  }
  console.log(stdout.trim() === "" ? "(0 rows)" : stdout.trim());
};

const durationHours = Math.max(
  1 / 3600,
  (Date.parse(endIso) - Date.parse(startIso)) / 3_600_000,
);
console.log(
  `Axiom verification for stage=${stage} window=${startIso}..${endIso} (${(durationHours * 60).toFixed(1)} min)`,
);

await runApl(
  "1. Answered HTTP logs by service & status class",
  `${logsDs}
| where body == "answered"
| summarize total = count(), s2xx = countif(toint(['attributes.http.status']) >= 200 and toint(['attributes.http.status']) < 300), s3xx = countif(toint(['attributes.http.status']) >= 300 and toint(['attributes.http.status']) < 400), s4xx = countif(toint(['attributes.http.status']) >= 400 and toint(['attributes.http.status']) < 500), s429 = countif(toint(['attributes.http.status']) == 429), s5xx = countif(toint(['attributes.http.status']) >= 500) by ['service.name'], ['service.version']`,
);

await runApl(
  "2. Server error logs (severity >= ERROR, excluding client-error reports)",
  `${logsDs}
| where severity_number >= 17 and body != "The web app reported an error"
| summarize count() by ['service.name'], ['service.version'], body
| top 20 by count_ desc`,
);

await runApl(
  "3. Trace counts by service, route & HTTP status (tail sampling check)",
  `${tracesDs}
| summarize spans = count(), traces = dcount(trace_id), p50_ms = round(todouble(percentile(duration, 50)) / 1000000.0, 1), p95_ms = round(todouble(percentile(duration, 95)) / 1000000.0, 1), errors = countif(['status.code'] == "ERROR") by ['service.name'], tostring(['attributes.http.route']), tostring(['attributes.http.response.status_code'])
| top 30 by spans desc`,
);

await runApl(
  "4. Untraced path leak check (/api/health, /api/ready, /l/, /api/l/)",
  `${tracesDs}
| where tostring(['attributes.url.path']) in ("/api/health", "/api/ready", "/healthz") or tostring(['attributes.url.path']) startswith "/l/" or tostring(['attributes.url.path']) startswith "/api/l/"
| summarize leaked_spans = count() by ['service.name'], tostring(['attributes.url.path'])`,
);

await runApl(
  "5. Client IP & query-string redaction leak check (must be 0)",
  `union ${tracesDs}, ${logsDs}
| where isnotnull(column_ifexists('attributes.client.address', ''))
     or isnotnull(column_ifexists('attributes.network.peer.address', ''))
     or isnotnull(column_ifexists('attributes.http.request.header.cf-connecting-ip', ''))
     or isnotnull(column_ifexists('attributes.url.query', ''))
| where tostring(column_ifexists('attributes.client.address', '')) != ''
     or tostring(column_ifexists('attributes.network.peer.address', '')) != ''
     or tostring(column_ifexists('attributes.http.request.header.cf-connecting-ip', '')) != ''
     or tostring(column_ifexists('attributes.url.query', '')) != ''
| summarize ip_or_query_leaks = count() by ['service.name']`,
);

if (canaryPattern !== "") {
  await runApl(
    `6. Synthetic canary secret/PII leak check ("${canaryPattern}" must be 0)`,
    `union ${tracesDs}, ${logsDs}
| where tostring(body) contains "${canaryPattern}" or tostring(['attributes.url.full']) contains "${canaryPattern}" or tostring(['attributes.exception.message']) contains "${canaryPattern}"
| summarize canary_leaks = count() by ['service.name']`,
  );
}

const axiomToken = process.env["AXIOM_TOKEN"];
const edgeUrl = "https://eu-central-1.aws.edge.axiom.co/v1/query/_mpl";
const metricsName = `peal-${stage}-metrics`;

const runMpl = async (title: string, queries: readonly { readonly label: string; readonly mpl: string }[]) => {
  console.log(`\n=== ${title} ===`);
  if (axiomToken === undefined || axiomToken === "") {
    console.log("(skipped: set AXIOM_TOKEN via varlock to query MPL metrics)");
    return;
  }
  for (const item of queries) {
    const res = await fetch(edgeUrl, {
      body: JSON.stringify({
        endTime: endIso,
        mpl: item.mpl,
        startTime: startIso,
      }),
      headers: {
        authorization: `Bearer ${axiomToken}`,
        "content-type": "application/json",
      },
      method: "POST",
    });
    if (!res.ok) {
      console.log(`${item.label.padEnd(42)} ERROR HTTP ${res.status}`);
      continue;
    }
    const body = (await res.json()) as {
      series?: readonly { tags?: Record<string, string>; data?: readonly (number | null)[] }[];
    };
    const series = body.series ?? [];
    if (series.length === 0) {
      console.log(`${item.label.padEnd(42)} (no data points)`);
      continue;
    }
    for (const s of series) {
      const nums = (s.data ?? []).filter((v): v is number => typeof v === "number");
      if (nums.length === 0) continue;
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const last = nums[nums.length - 1] ?? 0;
      const tagStr =
        s.tags !== undefined && Object.keys(s.tags).length > 0
          ? ` ${JSON.stringify(s.tags)}`
          : "";
      console.log(
        `${item.label.padEnd(42)} min=${min.toFixed(3)} max=${max.toFixed(3)} last=${last.toFixed(3)} (n=${nums.length})${tagStr}`,
      );
    }
  }
};

await runMpl("7. OTel collector drop/refusal/queue self-metrics (MPL)", [
  {
    label: "otelcol_exporter_send_failed_spans",
    mpl: `\`${metricsName}\`:\`otelcol_exporter_send_failed_spans\` | map increase | align to 1m using sum | group using sum`,
  },
  {
    label: "otelcol_exporter_send_failed_logs",
    mpl: `\`${metricsName}\`:\`otelcol_exporter_send_failed_log_records\` | map increase | align to 1m using sum | group using sum`,
  },
  {
    label: "otelcol_exporter_send_failed_metrics",
    mpl: `\`${metricsName}\`:\`otelcol_exporter_send_failed_metric_points\` | map increase | align to 1m using sum | group using sum`,
  },
  {
    label: "otelcol_processor_refused_spans",
    mpl: `\`${metricsName}\`:\`otelcol_processor_refused_spans\` | map increase | align to 1m using sum | group using sum`,
  },
  {
    label: "otelcol_processor_refused_logs",
    mpl: `\`${metricsName}\`:\`otelcol_processor_refused_log_records\` | map increase | align to 1m using sum | group using sum`,
  },
  {
    label: "otelcol_exporter_queue_size",
    mpl: `\`${metricsName}\`:\`otelcol_exporter_queue_size\` | align to 1m using max | group using max`,
  },
  {
    label: "otelcol_process_memory_rss (bytes)",
    mpl: `\`${metricsName}\`:\`otelcol_process_memory_rss\` | align to 1m using max | group using max`,
  },
]);

await runApl(
  "8. Ingest volume & monthly projection (0.65 KB/event estimate, 100 GB cap = 138.9 MB/h)",
  `union (${tracesDs} | extend signal = "traces"), (${logsDs} | extend signal = "logs")
| summarize events = count(), est_mb = round(todouble(count()) * 0.00065, 3), est_mb_per_hour = round((todouble(count()) * 0.00065) / ${durationHours.toFixed(6)}, 2), est_gb_per_month = round(((todouble(count()) * 0.00065) / ${durationHours.toFixed(6)}) * 720.0 / 1024.0, 2) by signal, ['service.name']
| top 20 by events desc`,
);

await runMpl("9. Host, Postgres & Runtime metrics during window (MPL)", [
  {
    label: "postgresql.backends",
    mpl: `\`${metricsName}\`:\`postgresql.backends\` | align to 1m using max | group using sum`,
  },
  {
    label: "postgresql.deadlocks (increase)",
    mpl: `\`${metricsName}\`:\`postgresql.deadlocks\` | map increase | align to 1m using sum | group using sum`,
  },
  {
    label: "peal_container_oom_killed",
    mpl: `\`${metricsName}\`:\`peal_container_oom_killed\` | align to 1m using max | group using max`,
  },
  {
    label: "peal.runtime.heap.used_ratio",
    mpl: `\`${metricsName}\`:\`peal.runtime.heap.used_ratio\` | align to 1m using max | group by \`service.name\` using max`,
  },
  {
    label: "peal.http.requests (increase)",
    mpl: `\`${metricsName}\`:\`peal.http.requests\` | map increase | align to 1m using sum | group by \`peal.surface\` using sum`,
  },
  {
    label: "peal.api.rate_limited (increase)",
    mpl: `\`${metricsName}\`:\`peal.api.rate_limited\` | map increase | align to 1m using sum | group using sum`,
  },
]);
