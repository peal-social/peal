import { describe, expect, it } from "@effect/vitest";
import {
  axiomTokenVariable,
  clientAddressAttributes,
  collectorConfig,
  collectorConfigText,
  type CollectorOptions,
  operatorHeaderVariable,
  parseOperatorHeaders,
  stageAttribute,
} from "../src/Docker/CollectorConfig.ts";

// The collector the App stack writes for a stage: the stack's own stores
// always, Axiom's datasets on Peal's own stages and an operator's own
// endpoint when one is set, each beside the others, with every record
// naming its stage and no secret in the file.

const axiom = {
  edgeUrl: "https://eu-central-1.aws.edge.axiom.co",
  datasets: { traces: "peal-production-traces", logs: "peal-production-logs", metrics: "peal-production-metrics" },
};

const options = (overrides: Partial<CollectorOptions> = {}): CollectorOptions => ({
  telemetry: "production",
  stage: "sandbox",
  axiom: undefined,
  operator: undefined,
  ...overrides,
});

describe("the collector's configuration", () => {
  it("writes to the stack's own stores alone when the stage sends nowhere else", () => {
    const { pipelines } = collectorConfig(options()).service;
    expect(pipelines.traces.exporters).toStrictEqual(["otlp_grpc/tempo"]);
    expect(pipelines.logs.exporters).toStrictEqual(["otlp_http/loki"]);
    expect(pipelines.metrics.exporters).toStrictEqual(["prometheus_remote_write"]);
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

  it("sends each signal to its Axiom dataset beside the stores, the token read from the environment", () => {
    const config = collectorConfig(options({ axiom }));
    const { pipelines } = config.service;
    expect(pipelines.traces.exporters).toStrictEqual(["otlp_grpc/tempo", "otlp_http/axiom_traces"]);
    expect(pipelines.logs.exporters).toStrictEqual(["otlp_http/loki", "otlp_http/axiom_logs"]);
    expect(pipelines.metrics.exporters).toStrictEqual(["prometheus_remote_write", "otlp_http/axiom_metrics"]);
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
      options({ operator: { endpoint: "https://otlp.example.test", headers: ["authorization", "x-tenant"] } }),
    );
    expect(config.exporters["otlp_http/operator"]).toStrictEqual({
      endpoint: "https://otlp.example.test",
      headers: {
        authorization: `\${env:${operatorHeaderVariable(0)}}`,
        "x-tenant": `\${env:${operatorHeaderVariable(1)}}`,
      },
    });
    for (const pipeline of Object.values(config.service.pipelines)) {
      expect(pipeline.exporters.at(-1)).toBe("otlp_http/operator");
    }
  });

  it("removes every client's address from every record, before any store or export, on every stage", () => {
    for (const config of [
      collectorConfig(options({ axiom, operator: { endpoint: "https://otlp.example.test", headers: [] } })),
      collectorConfig(options({ telemetry: "development", stage: "live_someone_peal" })),
    ]) {
      expect(config.processors["attributes/client_address"]).toStrictEqual({
        actions: clientAddressAttributes.map((key) => ({ key, action: "delete" })),
      });
      for (const pipeline of Object.values(config.service.pipelines)) {
        // After the memory limiter, before anything batches or leaves.
        expect(pipeline.processors.slice(0, 2)).toStrictEqual(["memory_limiter", "attributes/client_address"]);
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
      options({ axiom, operator: { endpoint: "https://otlp.example.test", headers: ["authorization"] } }),
    );
    expect(text).not.toMatch(/xaat-|synthetic/u);
    expect(text).toContain(`\${env:${axiomTokenVariable}}`);
    expect(JSON.parse(text)).toStrictEqual(
      collectorConfig(options({ axiom, operator: { endpoint: "https://otlp.example.test", headers: ["authorization"] } })),
    );
  });

  it("reads the host on a server, and bounds itself by size there and by share on a developer's machine", () => {
    const server = collectorConfig(options());
    expect(server.service.pipelines.metrics.receivers).toStrictEqual(["otlp", "host_metrics"]);
    expect(server.processors.memory_limiter).toStrictEqual({ check_interval: "1s", limit_mib: 150, spike_limit_mib: 40 });
    const development = collectorConfig(options({ telemetry: "development", stage: "live_someone_peal" }));
    expect(development.service.pipelines.metrics.receivers).toStrictEqual(["otlp"]);
    expect(development.receivers).not.toHaveProperty("host_metrics");
    expect(development.processors.memory_limiter).toStrictEqual({
      check_interval: "1s",
      limit_percentage: 80,
      spike_limit_percentage: 25,
    });
  });
});

describe("the operator's headers", () => {
  it("reads OpenTelemetry's name=value pairs, values URL-decoded", () => {
    expect(parseOperatorHeaders("authorization=Bearer%20synthetic-token, x-tenant=peal")).toStrictEqual([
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
