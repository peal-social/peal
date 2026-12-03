import { describe, expect, it } from "@effect/vitest";
import {
  axiomTokenVariable,
  clientAddressAttributes,
  collectorConfig,
  collectorConfigText,
  collectorInternalMetrics,
  collectorRedactionRules,
  type CollectorOptions,
  defaultTraceSamplePercent,
  operatorHeaderVariable,
  parseOperatorHeaders,
  parseTraceSamplePercent,
  sendsAnywhere,
  stageAttribute,
} from "../src/Docker/CollectorConfig.ts";

// The collector the App stack writes for a stage: Axiom's datasets on
// Peal's own stages and an operator's own endpoint when one is set, each
// beside the other, with every record naming its stage and no secret in
// the file. A stage with neither runs no collector.

const axiom = {
  edgeUrl: "https://eu-central-1.aws.edge.axiom.co",
  datasets: {
    traces: "peal-production-traces",
    logs: "peal-production-logs",
    metrics: "peal-production-metrics",
  },
};

const options = (overrides: Partial<CollectorOptions> = {}): CollectorOptions => ({
  telemetry: "production",
  memoryMiB: 192,
  stage: "sandbox",
  axiom,
  operator: undefined,
  ...overrides,
});

describe("the collector's configuration", () => {
  it("is run only where the stage sends somewhere, and refused elsewhere", () => {
    const nowhere = { axiom: undefined, operator: undefined };
    expect(sendsAnywhere(nowhere)).toBe(false);
    expect(sendsAnywhere({ axiom, operator: undefined })).toBe(true);
    expect(
      sendsAnywhere({
        axiom: undefined,
        operator: { endpoint: "https://otlp.example.test", headers: [] },
      }),
    ).toBe(true);
    expect(() => collectorConfig(options({ ...nowhere, stage: "live_someone_peal" }))).toThrow(
      "The live_someone_peal stage's collector has nowhere to send",
    );
  });

  it("keeps no telemetry store of its own: nothing but Axiom and the operator's endpoint", () => {
    const config = collectorConfig(
      options({ operator: { endpoint: "https://otlp.example.test", headers: [] } }),
    );
    expect(Object.keys(config.exporters).toSorted()).toStrictEqual([
      "otlp_http/axiom_logs",
      "otlp_http/axiom_metrics",
      "otlp_http/axiom_traces",
      "otlp_http/operator",
    ]);
    expect(JSON.stringify(config)).not.toMatch(/tempo|loki|prometheus/u);
  });

  it("names the stage on every record, in every pipeline", () => {
    const config = collectorConfig(options({ stage: "production" }));
    expect(config.processors["resource/stage"]).toStrictEqual({
      attributes: [{ key: stageAttribute, value: "production", action: "upsert" }],
    });
    for (const pipeline of Object.values(config.service.pipelines)) {
      expect(pipeline.processors).toContain("resource/stage");
      expect(pipeline.processors[0]).toBe("memory_limiter");
    }
  });

  it("sends each signal to its Axiom dataset, the token read from the environment", () => {
    const config = collectorConfig(options({ axiom }));
    const { pipelines } = config.service;
    expect(pipelines.traces.exporters).toStrictEqual(["otlp_http/axiom_traces"]);
    expect(pipelines.logs.exporters).toStrictEqual(["otlp_http/axiom_logs"]);
    expect(pipelines.metrics.exporters).toStrictEqual(["otlp_http/axiom_metrics"]);
    const authorization = `Bearer \${env:${axiomTokenVariable}}`;
    expect(config.exporters["otlp_http/axiom_traces"]).toStrictEqual({
      traces_endpoint: "https://eu-central-1.aws.edge.axiom.co/v1/traces",
      headers: { authorization, "x-axiom-dataset": "peal-production-traces" },
      compression: "zstd",
    });
    expect(config.exporters["otlp_http/axiom_logs"]).toStrictEqual({
      logs_endpoint: "https://eu-central-1.aws.edge.axiom.co/v1/logs",
      headers: { authorization, "x-axiom-dataset": "peal-production-logs" },
      compression: "zstd",
    });
    expect(config.exporters["otlp_http/axiom_metrics"]).toStrictEqual({
      metrics_endpoint: "https://eu-central-1.aws.edge.axiom.co/v1/metrics",
      headers: { authorization, "x-axiom-metrics-dataset": "peal-production-metrics" },
      compression: "zstd",
    });
    // Axiom refuses a metrics request over 4 MiB.
    expect(config.processors["batch/metrics"]).toStrictEqual({ send_batch_max_size: 8192 });
  });

  it("sends everything to an operator's own endpoint, each header's value read from the environment", () => {
    const config = collectorConfig(
      options({
        axiom: undefined,
        operator: { endpoint: "https://otlp.example.test", headers: ["authorization", "x-tenant"] },
      }),
    );
    expect(config.exporters["otlp_http/operator"]).toStrictEqual({
      endpoint: "https://otlp.example.test",
      headers: {
        authorization: `\${env:${operatorHeaderVariable(0)}}`,
        "x-tenant": `\${env:${operatorHeaderVariable(1)}}`,
      },
    });
    for (const pipeline of Object.values(config.service.pipelines)) {
      expect(pipeline.exporters).toStrictEqual(["otlp_http/operator"]);
    }
  });

  it("removes every client's address from every record, before any store or export, on every stage", () => {
    for (const config of [
      collectorConfig(
        options({ axiom, operator: { endpoint: "https://otlp.example.test", headers: [] } }),
      ),
      collectorConfig(options({ telemetry: "development", stage: "live_someone_peal" })),
    ]) {
      expect(config.processors["attributes/client_address"]).toStrictEqual({
        actions: clientAddressAttributes.map((key) => ({ key, action: "delete" })),
      });
      for (const pipeline of Object.values(config.service.pipelines)) {
        // After the memory limiter, before anything batches or leaves.
        expect(pipeline.processors.slice(0, 2)).toStrictEqual([
          "memory_limiter",
          "attributes/client_address",
        ]);
      }
    }
    // What the server's HTTP spans set (Effect's tracer middleware), and
    // the names other instrumentations and proxies use for the same.
    expect(clientAddressAttributes).toEqual(
      expect.arrayContaining([
        "client.address",
        "network.peer.address",
        "net.peer.ip",
        "net.sock.peer.addr",
        "http.client_ip",
        "http.request.header.x-forwarded-for",
        "http.request.header.cf-connecting-ip",
        "http.request.header.forwarded",
      ]),
    );
  });

  it("keeps every secret out of the file", () => {
    const text = collectorConfigText(
      options({
        axiom,
        operator: { endpoint: "https://otlp.example.test", headers: ["authorization"] },
      }),
    );
    expect(text).not.toMatch(/xaat-|synthetic/u);
    expect(text).toContain(`\${env:${axiomTokenVariable}}`);
    expect(JSON.parse(text)).toStrictEqual(
      collectorConfig(
        options({
          axiom,
          operator: { endpoint: "https://otlp.example.test", headers: ["authorization"] },
        }),
      ),
    );
  });

  it("reads the host on a server alone, and bounds itself by its budget's size on every stage", () => {
    const server = collectorConfig(options());
    expect(server.service.pipelines.metrics.receivers).toStrictEqual(["otlp", "host_metrics"]);
    expect(server.processors.memory_limiter).toStrictEqual({
      check_interval: "1s",
      limit_mib: 153,
      spike_limit_mib: 38,
    });
    const development = collectorConfig(
      options({ telemetry: "development", stage: "live_someone_peal", memoryMiB: 1310 }),
    );
    expect(development.service.pipelines.metrics.receivers).toStrictEqual(["otlp"]);
    expect(development.receivers).not.toHaveProperty("host_metrics");
    expect(development.processors.memory_limiter).toStrictEqual({
      check_interval: "1s",
      limit_mib: 1048,
      spike_limit_mib: 262,
    });
  });

  it("drops untraced paths on the trace pipeline and strips query strings, PII and secrets from traces and logs", () => {
    const config = collectorConfig(options());
    expect(config.service.pipelines.traces.processors).toContain("filter/untraced");
    expect(config.service.pipelines.traces.processors).toContain("transform/redact");
    expect(config.service.pipelines.traces.processors).toContain("tail_sampling");
    expect(config.service.pipelines.logs.processors).toContain("transform/redact");
    const untraced = config.processors["filter/untraced"].traces.span;
    expect(untraced).toEqual(
      expect.arrayContaining([
        'attributes["url.path"] == "/api/health"',
        'attributes["url.path"] == "/api/ready"',
        'attributes["url.path"] == "/healthz"',
        'IsMatch(attributes["url.path"], "^/api/l/")',
        'IsMatch(attributes["url.path"], "^/l/")',
        'IsMatch(attributes["url.path"], "^/api/notifications/weekly-digest/unsubscribe/")',
      ]),
    );
    const statements = config.processors["transform/redact"].trace_statements[0]?.statements ?? [];
    expect(statements).toContain('delete_key(attributes, "url.query")');

    // Verify defense-in-depth collector redaction regexes scrub emails, JWTs, API keys, Stripe secrets, and Bearer tokens.
    const synthetic =
      "user alice@example.com bearer Bearer abc.def.ghi jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig key peal_live_secret123 stripe sk_live_abc123 webhook whsec_xyz987";
    let redacted = synthetic;
    for (const rule of collectorRedactionRules) {
      redacted = redacted.replace(new RegExp(rule.pattern, "gu"), rule.replacement);
    }
    expect(redacted).not.toContain("alice@example.com");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("peal_live_secret123");
    expect(redacted).not.toContain("sk_live_abc123");
    expect(redacted).not.toContain("whsec_xyz987");
    expect(redacted).not.toContain("abc.def.ghi");
  });

  it("configures smart tail sampling keeping 100% of errors/slow/critical flows and sampling healthy traffic", () => {
    expect(parseTraceSamplePercent(undefined)).toBe(defaultTraceSamplePercent);
    expect(parseTraceSamplePercent("5")).toBe(5);
    expect(() => parseTraceSamplePercent("150")).toThrow("PEAL_TELEMETRY_TRACE_SAMPLE_PCT");
    expect(() => parseTraceSamplePercent("bad")).toThrow("PEAL_TELEMETRY_TRACE_SAMPLE_PCT");

    const config = collectorConfig(options({ traceSamplePercent: 7 }));
    const policies = config.processors.tail_sampling.policies;
    const names = policies.map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "errors",
        "http-5xx",
        "auth-failures",
        "slow-api",
        "slow-background",
        "publishing-critical",
        "billing-routes",
        "healthy-sample",
      ]),
    );
    const healthy = policies.find((p) => p.name === "healthy-sample");
    expect(healthy).toStrictEqual({
      name: "healthy-sample",
      type: "probabilistic",
      probabilistic: { sampling_percentage: 7 },
    });
  });

  it("exports filtered collector self-observability metrics over local OTLP without Prometheus", () => {
    const config = collectorConfig(options());
    expect(config.service.telemetry.metrics.level).toBe("detailed");
    expect(config.service.pipelines.metrics.processors).toContain("filter/collector_internal");
    const filterExpr = config.processors["filter/collector_internal"].metrics.metric[0] ?? "";
    for (const metricName of collectorInternalMetrics) {
      expect(filterExpr).toContain(`name == "${metricName}"`);
    }
  });

  it("configures the read-only postgresql receiver using env password indirection when postgres is provided", () => {
    const config = collectorConfig(
      options({
        postgres: {
          endpoint: "postgres:5432",
          username: "peal_metrics",
          database: "peal",
        },
      }),
    );
    expect(config.service.pipelines.metrics.receivers).toStrictEqual([
      "otlp",
      "host_metrics",
      "postgresql",
    ]);
    expect(config.receivers).toHaveProperty("postgresql");
    const serialized = JSON.stringify(config.receivers);
    expect(serialized).toContain("peal_metrics");
    expect(serialized).toContain("${env:POSTGRES_METRICS_PASSWORD}");
    expect(serialized).toContain("postgresql.deadlocks");
    expect(serialized).toContain("postgresql.backends");
    expect(serialized).toContain("postgresql.connection.max");
  });
});

describe("the operator's headers", () => {
  it("reads OpenTelemetry's name=value pairs, values URL-decoded", () => {
    expect(
      parseOperatorHeaders("authorization=Bearer%20synthetic-token, x-tenant=peal"),
    ).toStrictEqual([
      { name: "authorization", value: "Bearer synthetic-token" },
      { name: "x-tenant", value: "peal" },
    ]);
    expect(parseOperatorHeaders(undefined)).toStrictEqual([]);
    expect(parseOperatorHeaders("  ")).toStrictEqual([]);
  });

  it("refuses a pair without a name, never quoting its value", () => {
    expect(() => parseOperatorHeaders("authorization=x,synthetic-secret-value")).toThrow(
      "PEAL_TELEMETRY_OTLP_HEADERS: pair 2 is not name=value.",
    );
    expect(() => parseOperatorHeaders("=synthetic")).toThrow(/pair 1/u);
  });
});
