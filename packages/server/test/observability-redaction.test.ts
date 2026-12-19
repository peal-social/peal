import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import {
  ServerConfigSchema,
  makeTestServerConfig,
  resolveAxiomOtlpConfig,
} from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  ObservabilityLive,
  makeObservabilityLayer,
  makeRedactingOtlpHttpClient,
  redactOtlpPayloadJson,
  redactTelemetryAttributes,
  redactTelemetryText,
  redactTelemetryValue,
} from "../src/telemetry/Observability.ts";

const SYNTHETIC_PEAL_KEY = "peal_sk_synthetic_0123456789abcdef";
const SYNTHETIC_STRIPE_SECRET = "sk_live_synthetic_0123456789abcdef";
const SYNTHETIC_STRIPE_RESTRICTED = "rk_live_synthetic_0123456789abcdef";
const SYNTHETIC_WHSEC = "whsec_synthetic_0123456789abcdef";
const SYNTHETIC_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfMTIzIn0.c3ludGhldGljLXNpZ25hdHVyZQ";
const SYNTHETIC_PEM = [
  "-----BEGIN PRIVATE KEY-----",
  "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCsynthetic",
  "-----END PRIVATE KEY-----",
].join("\n");
const SYNTHETIC_EMAIL = "customer@northwind.example";
const SYNTHETIC_IPV4 = "203.0.113.42";
const SYNTHETIC_IPV6 = "2001:db8::42";
const SYNTHETIC_OAUTH_CODE = "oauth_code_synthetic_999";
const SYNTHETIC_OAUTH_STATE = "oauth_state_synthetic_888";

class TestTelemetryBoomError extends Schema.TaggedError<
  TestTelemetryBoomError,
  { readonly brand: unique symbol }
>()("TestTelemetryBoomError", {
  message: Schema.String,
}) {}

describe("Observability telemetry redaction", () => {
  it("scrubs secrets, tokens, auth headers, cookies, JWTs, PEM blocks, URL query params, emails, IPs, and stack locals from text", () => {
    const raw = [
      `Authorization: Bearer ${SYNTHETIC_PEAL_KEY}`,
      `Cookie: better-auth.session_token=sess_synthetic_123; theme=dark`,
      `Callback https://api.peal.example/oauth/cb?code=${SYNTHETIC_OAUTH_CODE}&state=${SYNTHETIC_OAUTH_STATE}&foo=bar`,
      `Stripe keys ${SYNTHETIC_STRIPE_SECRET} ${SYNTHETIC_STRIPE_RESTRICTED} ${SYNTHETIC_WHSEC}`,
      `JWT ${SYNTHETIC_JWT}`,
      SYNTHETIC_PEM,
      `Customer ${SYNTHETIC_EMAIL} from ${SYNTHETIC_IPV4} and [${SYNTHETIC_IPV6}]`,
      `locals: { password: "super-secret-value", user: "${SYNTHETIC_EMAIL}" }`,
      `at handler (/Users/alice/app/src/auth.ts:42:9)`,
    ].join("\n");

    const scrubbed = redactTelemetryText(raw);

    for (const secret of [
      SYNTHETIC_PEAL_KEY,
      "sess_synthetic_123",
      SYNTHETIC_OAUTH_CODE,
      SYNTHETIC_OAUTH_STATE,
      "foo=bar",
      SYNTHETIC_STRIPE_SECRET,
      SYNTHETIC_STRIPE_RESTRICTED,
      SYNTHETIC_WHSEC,
      SYNTHETIC_JWT,
      "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCsynthetic",
      SYNTHETIC_EMAIL,
      SYNTHETIC_IPV4,
      SYNTHETIC_IPV6,
      "super-secret-value",
      "/Users/alice",
    ]) {
      expect(scrubbed).not.toContain(secret);
    }

    expect(scrubbed).toContain("https://api.peal.example/oauth/cb?code=[REDACTED]");
    expect(scrubbed).toContain("[REDACTED_PEM]");
    expect(scrubbed).toContain("[REDACTED_JWT]");
    expect(scrubbed).toContain("[REDACTED_EMAIL]");
    expect(scrubbed).toContain("[REDACTED_IP]");
    expect(scrubbed).toContain("[REDACTED_LOCALS]");
    expect(scrubbed).toContain("/[REDACTED_HOME]/app/src/auth.ts:42:9");
  });

  it("scrubs aligned LLM, Google, GitHub, and Discord webhook secret patterns", () => {
    const secrets = [
      "sk-ant-api03-synthetic0123456789abcdef",
      "sk-proj-synthetic0123456789abcdef",
      "AIzaSySynthetic0123456789abcdefGHIJKLMN",
      "gho_synthetic0123456789abcd",
      "ghu_synthetic0123456789abcd",
      "ghs_synthetic0123456789abcd",
      "ghr_synthetic0123456789abcd",
      "https://canary.discord.com/api/webhooks/1234567890/synthetic-webhook-token?wait=true",
      "https://discordapp.com/api/webhooks/9876543210/other-synthetic-token",
    ];
    const scrubbed = redactTelemetryText(secrets.join(" "));

    for (const secret of secrets) {
      expect(scrubbed).not.toContain(secret);
    }
    expect(scrubbed).not.toContain("synthetic-webhook-token");
    expect(scrubbed).not.toContain("other-synthetic-token");
  });

  it("redacts sensitive attribute keys recursively while preserving non-sensitive metadata", () => {
    const scrubbed = redactTelemetryAttributes({
      "http.request.header.authorization": `Bearer ${SYNTHETIC_PEAL_KEY}`,
      "http.request.header.cookie": "session=abc",
      "http.response.status_code": 502,
      "http.route": "/v1/posts",
      "oauth.state": SYNTHETIC_OAUTH_STATE,
      "user.email": SYNTHETIC_EMAIL,
      "client.address": SYNTHETIC_IPV4,
      nested: {
        api_key: SYNTHETIC_STRIPE_SECRET,
        ok: true,
        url: `https://api.peal.example/cb?code=${SYNTHETIC_OAUTH_CODE}`,
      },
    });

    expect(scrubbed["http.request.header.authorization"]).toBe("[REDACTED]");
    expect(scrubbed["http.request.header.cookie"]).toBe("[REDACTED]");
    expect(scrubbed["http.response.status_code"]).toBe(502);
    expect(scrubbed["http.route"]).toBe("/v1/posts");
    expect(scrubbed["oauth.state"]).toBe("[REDACTED]");
    expect(scrubbed["user.email"]).toBe("[REDACTED_EMAIL]");
    expect(scrubbed["client.address"]).toBe("[REDACTED_IP]");
    expect(redactTelemetryValue(42, "http.response.status_code")).toBe(42);
    expect(JSON.stringify(scrubbed)).not.toContain(SYNTHETIC_PEAL_KEY);
    expect(JSON.stringify(scrubbed)).not.toContain(SYNTHETIC_STRIPE_SECRET);
    expect(JSON.stringify(scrubbed)).not.toContain(SYNTHETIC_OAUTH_CODE);
  });

  it("redacts both span attributes AND spanevent exception.message/exception.stacktrace in OTLP JSON and fails closed on invalid JSON", () => {
    const payload = JSON.stringify({
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: "service.name", value: { stringValue: "peal-server" } },
              { key: "api_key", value: { stringValue: SYNTHETIC_PEAL_KEY } },
            ],
          },
          scopeSpans: [
            {
              spans: [
                {
                  name: `GET /oauth/callback?code=${SYNTHETIC_OAUTH_CODE}&state=${SYNTHETIC_OAUTH_STATE}`,
                  status: {
                    code: 2,
                    message: `Stripe error for ${SYNTHETIC_EMAIL} key=${SYNTHETIC_STRIPE_RESTRICTED}`,
                  },
                  attributes: [
                    {
                      key: "http.request.header.authorization",
                      value: { stringValue: `Bearer ${SYNTHETIC_PEAL_KEY}` },
                    },
                    { key: "http.route", value: { stringValue: "/oauth/callback" } },
                    { key: "client.address", value: { stringValue: SYNTHETIC_IPV4 } },
                  ],
                  events: [
                    {
                      name: "exception",
                      timeUnixNano: "1000",
                      attributes: [
                        { key: "exception.type", value: { stringValue: "Error" } },
                        {
                          key: "exception.message",
                          value: {
                            stringValue: `Webhook ${SYNTHETIC_WHSEC} failed for ${SYNTHETIC_EMAIL} at https://api.peal.example/cb?code=${SYNTHETIC_OAUTH_CODE}`,
                          },
                        },
                        {
                          key: "exception.stacktrace",
                          value: {
                            stringValue: `Error: boom ${SYNTHETIC_STRIPE_SECRET}\n    at run (/Users/alice/server.ts:10:2)\n    locals: { token: "${SYNTHETIC_JWT}" }`,
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const redactedOption = redactOtlpPayloadJson(payload);
    expect(Option.isSome(redactedOption)).toBe(true);
    const redactedText = Option.getOrThrow(redactedOption);

    for (const secret of [
      SYNTHETIC_PEAL_KEY,
      SYNTHETIC_STRIPE_SECRET,
      SYNTHETIC_STRIPE_RESTRICTED,
      SYNTHETIC_WHSEC,
      SYNTHETIC_OAUTH_CODE,
      SYNTHETIC_OAUTH_STATE,
      SYNTHETIC_EMAIL,
      SYNTHETIC_IPV4,
      SYNTHETIC_JWT,
      "/Users/alice",
    ]) {
      expect(redactedText).not.toContain(secret);
    }

    expect(redactedText).toContain("peal-server");
    expect(redactedText).toContain("/oauth/callback");
    expect(redactedText).toContain("exception.type");
    expect(redactedText).toContain("exception.message");
    expect(redactedText).toContain("exception.stacktrace");

    // Malformed payloads must fail closed instead of passing raw text through.
    expect(Option.isNone(redactOtlpPayloadJson("{not-json"))).toBe(true);
    expect(Option.isNone(redactOtlpPayloadJson("[]"))).toBe(true);
  });
});

describe("Axiom OTLP config and layer behavior", () => {
  it.effect("parses optional Axiom env vars and leaves them unset by default for self-host", () =>
    Effect.gen(function* () {
      const defaults = yield* ServerConfigSchema.parse(ConfigProvider.fromUnknown({}));
      expect(Option.isNone(defaults.axiomOtlpEndpoint)).toBe(true);
      expect(Option.isNone(defaults.axiomApiToken)).toBe(true);
      expect(Option.isNone(defaults.axiomTracesDataset)).toBe(true);
      expect(Option.isNone(defaults.axiomLogsDataset)).toBe(true);
      expect(Option.isNone(defaults.axiomMetricsDataset)).toBe(true);
      expect(Option.isNone(resolveAxiomOtlpConfig(defaults))).toBe(true);

      const configured = yield* ServerConfigSchema.parse(
        ConfigProvider.fromUnknown({
          AXIOM_API_TOKEN: "xaat-synthetic-token-1234567890",
          AXIOM_LOGS_DATASET: "custom-logs",
          AXIOM_METRICS_DATASET: "custom-metrics",
          AXIOM_OTLP_ENDPOINT: "https://eu-central-1.aws.edge.axiom.co/v1/traces",
          AXIOM_TRACES_DATASET: "custom-traces",
          NODE_ENV: "production",
        }),
      );

      expect(Option.isSome(configured.axiomApiToken)).toBe(true);
      expect(Redacted.value(Option.getOrThrow(configured.axiomApiToken))).toBe(
        "xaat-synthetic-token-1234567890",
      );

      const resolved = resolveAxiomOtlpConfig(configured);
      expect(Option.isSome(resolved)).toBe(true);
      const value = Option.getOrThrow(resolved);
      expect(value.baseUrl).toBe("https://eu-central-1.aws.edge.axiom.co");
      expect(value.tracesDataset).toBe("custom-traces");
      expect(value.logsDataset).toBe("custom-logs");
      expect(value.metricsDataset).toBe("custom-metrics");

      // Dataset defaults follow telemetry.stack.ts naming when only endpoint + token are set.
      const defaultDatasets = resolveAxiomOtlpConfig(
        makeTestServerConfig({
          axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
          axiomOtlpEndpoint: Option.some("https://eu-central-1.aws.edge.axiom.co/"),
          nodeEnv: "production",
        }),
      );
      expect(Option.getOrThrow(defaultDatasets).tracesDataset).toBe("peal-prod-traces");
      expect(Option.getOrThrow(defaultDatasets).logsDataset).toBe("peal-prod-logs");
      expect(Option.getOrThrow(defaultDatasets).metricsDataset).toBe("peal-prod-metrics");

      // Non-HTTPS endpoints fail closed to Option.none().
      const insecure = resolveAxiomOtlpConfig(
        makeTestServerConfig({
          axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
          axiomOtlpEndpoint: Option.some("http://eu-central-1.aws.edge.axiom.co"),
        }),
      );
      expect(Option.isNone(insecure)).toBe(true);
    }),
  );

  it.effect("acts as a zero-network no-op layer when Axiom env vars are unset", () =>
    Effect.gen(function* () {
      const requestCount = yield* Ref.make(0);

      const layer = ObservabilityLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerConfigTest(),
            PublicHttpFake(() =>
              Ref.update(requestCount, (count) => count + 1).pipe(
                Effect.as({ body: "{}", status: 200 }),
              ),
            ),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const flusher = yield* OtlpExporter.Flusher;
        yield* Effect.logInfo("self-hosted log line");
        yield* flusher.flush;
      }).pipe(
        Effect.withSpan("self-hosted.span", {
          attributes: { "http.route": "/healthz" },
        }),
        Effect.provide(layer),
      );

      const finalCount = yield* Ref.get(requestCount);
      expect(finalCount).toBe(0);
    }),
  );

  it.effect(
    "exports redacted traces, logs, and metrics to EU Axiom with signal-specific dataset headers",
    () =>
      Effect.gen(function* () {
        const capturedRef = yield* Ref.make<
          readonly {
            readonly body: string;
            readonly datasetHeader: string | undefined;
            readonly metricsDatasetHeader: string | undefined;
            readonly url: string;
          }[]
        >([]);

        const config = makeTestServerConfig({
          axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
          axiomOtlpEndpoint: Option.some("https://eu-central-1.aws.edge.axiom.co"),
          nodeEnv: "production",
        });

        const fakeHttp = PublicHttpFake((request: HttpClientRequest.HttpClientRequest) =>
          Effect.gen(function* () {
            const rawBody =
              request.body._tag === "Uint8Array"
                ? (request.body.text ?? new TextDecoder().decode(request.body.body))
                : "";

            yield* Ref.update(capturedRef, (items) => [
              ...items,
              {
                body: rawBody,
                datasetHeader: request.headers["x-axiom-dataset"],
                metricsDatasetHeader: request.headers["x-axiom-metrics-dataset"],
                url: request.url,
              },
            ]);

            return { body: "{}", status: 200 };
          }),
        );

        const layer = makeObservabilityLayer(config).pipe(Layer.provide(fakeHttp));

        yield* Effect.gen(function* () {
          const flusher = yield* OtlpExporter.Flusher;

          yield* Effect.fail(
            new TestTelemetryBoomError({
              message: `boom for ${SYNTHETIC_EMAIL} with ${SYNTHETIC_PEAL_KEY} and ${SYNTHETIC_WHSEC}`,
            }),
          ).pipe(
            Effect.withSpan("peal.test.failing", {
              attributes: {
                "http.request.header.authorization": `Bearer ${SYNTHETIC_STRIPE_SECRET}`,
                "http.route": "/v1/posts",
              },
            }),
            Effect.ignore,
          );

          yield* Effect.logError(`log line leaking ${SYNTHETIC_STRIPE_RESTRICTED}`);
          yield* flusher.flush;
        }).pipe(Effect.provide(layer));

        const captured = yield* Ref.get(capturedRef);
        const tracesReq = captured.find((req) => req.url.endsWith("/v1/traces"));
        const logsReq = captured.find((req) => req.url.endsWith("/v1/logs"));
        const metricsReq = captured.find((req) => req.url.endsWith("/v1/metrics"));

        expect(tracesReq).toBeDefined();
        expect(tracesReq?.datasetHeader).toBe("peal-prod-traces");
        expect(logsReq).toBeDefined();
        expect(logsReq?.datasetHeader).toBe("peal-prod-logs");
        expect(metricsReq).toBeDefined();
        expect(metricsReq?.metricsDatasetHeader).toBe("peal-prod-metrics");

        const combinedBodies = captured.map((req) => req.body).join("\n");

        for (const secret of [
          SYNTHETIC_EMAIL,
          SYNTHETIC_PEAL_KEY,
          SYNTHETIC_WHSEC,
          SYNTHETIC_STRIPE_SECRET,
          SYNTHETIC_STRIPE_RESTRICTED,
        ]) {
          expect(combinedBodies).not.toContain(secret);
        }

        // Verify span exception event preserved its structure after scrubbing.
        expect(tracesReq?.body).toContain("exception.message");
        expect(tracesReq?.body).toContain("exception.stacktrace");
        expect(tracesReq?.body).toContain("/v1/posts");
      }),
  );

  it.effect(
    "fails closed in makeRedactingOtlpHttpClient when given malformed or non-JSON bodies",
    () =>
      Effect.gen(function* () {
        const forwardedCount = yield* Ref.make(0);

        yield* Effect.gen(function* () {
          const publicHttp = yield* PublicHttp;
          const client = makeRedactingOtlpHttpClient(publicHttp.client);

          const malformedExit = yield* Effect.exit(
            client.execute(
              HttpClientRequest.post("https://eu-central-1.aws.edge.axiom.co/v1/traces").pipe(
                HttpClientRequest.setBody(HttpBody.text("{not-json", "application/json")),
              ),
            ),
          );
          expect(Exit.isFailure(malformedExit)).toBe(true);

          const emptyExit = yield* Effect.exit(
            client.execute(
              HttpClientRequest.post("https://eu-central-1.aws.edge.axiom.co/v1/traces"),
            ),
          );
          expect(Exit.isFailure(emptyExit)).toBe(true);
        }).pipe(
          Effect.provide(
            PublicHttpFake(() =>
              Ref.update(forwardedCount, (count) => count + 1).pipe(
                Effect.as({ body: "{}", status: 200 }),
              ),
            ),
          ),
        );

        const finalForwardedCount = yield* Ref.get(forwardedCount);
        expect(finalForwardedCount).toBe(0);
      }),
  );
});
