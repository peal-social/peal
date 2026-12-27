import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as TestConsole from "effect/testing/TestConsole";
import * as Tracer from "effect/Tracer";
import { AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import {
  ServerConfigSchema,
  ServerConfigTest,
  makeTestServerConfig,
  resolveAxiomOtlpConfig,
} from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PublicVisitorRoutes } from "../src/http/PublicVisitorRoutes.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import {
  ObservabilityLive,
  RedactingConsoleLoggerLayer,
  makeObservabilityLayer,
  makeRedactingOtlpHttpClient,
  redactOtlpPayloadJson,
  redactTelemetryAttributes,
  redactTelemetryText,
  redactTelemetryValue,
  redactingConsoleLogger,
  resolveServiceVersion,
} from "../src/telemetry/Observability.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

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
      ["AIza", "SySynthetic0123456789abcdefGHIJKLMN"].join(""),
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

  it("scrubs review (rev_), connect (con_), and SCIM (peal_scim_) tokens from text and OTLP payloads", () => {
    const syntheticReviewToken = "rev_synthetic_0123456789abcdef01234567";
    const syntheticConnectToken = "con_synthetic_0123456789abcdef01234567";
    const syntheticSocialSessionToken = "cs_0123456789abcdef01234567";
    const syntheticAdSessionToken = "acs_0123456789abcdef0123";
    const safeProposalId = "acs_prop_0123456789abcdef";
    const syntheticScimToken = "peal_scim_synthetic_0123456789abcdef01234567";

    expect(
      redactTelemetryText(`https://api.peal.example/api/public/review/${syntheticReviewToken}`),
    ).toBe("https://api.peal.example/api/public/review/[REDACTED]");
    expect(redactTelemetryText(`/api/public/connect/${syntheticConnectToken}/social/x/start`)).toBe(
      "/api/public/connect/[REDACTED]/social/x/start",
    );
    expect(
      redactTelemetryText(
        `https://api.peal.example/v1/connect-sessions/${syntheticSocialSessionToken}/finalize`,
      ),
    ).toBe("https://api.peal.example/v1/connect-sessions/[REDACTED]/finalize");
    expect(redactTelemetryText(`https://app.peal.example/connect/${syntheticAdSessionToken}`)).toBe(
      "https://app.peal.example/connect/[REDACTED]",
    );
    expect(redactTelemetryText(`proposal=${safeProposalId}`)).toBe(`proposal=${safeProposalId}`);
    expect(redactTelemetryText(`token ${syntheticScimToken} x`)).toBe("token [REDACTED] x");

    const otlpPayload = JSON.stringify({
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  name: "GET",
                  attributes: [
                    {
                      key: "url.path",
                      value: { stringValue: `/api/public/review/${syntheticReviewToken}` },
                    },
                    {
                      key: "url.full",
                      value: {
                        stringValue: `https://api.peal.example/api/public/connect/${syntheticConnectToken}/ads/meta/start`,
                      },
                    },
                    {
                      key: "http.route.session",
                      value: {
                        stringValue: `https://api.peal.example/v1/connect-sessions/${syntheticSocialSessionToken}`,
                      },
                    },
                    {
                      key: "http.route.ad_session",
                      value: {
                        stringValue: `https://app.peal.example/connect/${syntheticAdSessionToken}`,
                      },
                    },
                    {
                      key: "peal.proposal_id",
                      value: { stringValue: safeProposalId },
                    },
                    { key: "http.response.status_code", value: { intValue: 200 } },
                  ],
                  events: [
                    {
                      name: "exception",
                      attributes: [
                        {
                          key: "exception.message",
                          value: { stringValue: `SCIM rejected ${syntheticScimToken}` },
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

    const redacted = Option.getOrThrow(redactOtlpPayloadJson(otlpPayload));
    expect(redacted).not.toContain(syntheticReviewToken);
    expect(redacted).not.toContain(syntheticConnectToken);
    expect(redacted).not.toContain(syntheticSocialSessionToken);
    expect(redacted).not.toContain(syntheticAdSessionToken);
    expect(redacted).not.toContain(syntheticScimToken);
    expect(redacted).toContain("/api/public/review/[REDACTED]");
    expect(redacted).toContain("/api/public/connect/[REDACTED]/ads/meta/start");
    expect(redacted).toContain("/v1/connect-sessions/[REDACTED]");
    expect(redacted).toContain("/connect/[REDACTED]");
    expect(redacted).toContain(safeProposalId);
    expect(redacted).toContain('"intValue":200');
  });

  it.effect(
    "redacts :token path params in Effect HTTP spans and logs across all five PublicVisitorRoutes",
    () =>
      Effect.gen(function* () {
        const capturedSpans: Tracer.NativeSpan[] = [];
        const capturedLogAnnotations: Record<string, string>[] = [];

        const capturingTracer = Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            capturedSpans.push(span);

            return span;
          },
        });

        const capturingLogger = Logger.make<unknown, void>(({ fiber }) => {
          const rawAnnotations = fiber.getRef(References.CurrentLogAnnotations);
          const annotations: Record<string, string> = {};
          for (const [key, value] of Object.entries(rawAnnotations)) {
            annotations[key] = String(value);
          }
          capturedLogAnnotations.push(annotations);
        });

        const config = ServerConfigTest({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
        });
        const core = Layer.mergeAll(
          config,
          AuthServiceMemory,
          OperationalStoreMemory,
          MailerMemory,
          PostHogServiceMemory,
          PublicHttpFake(() => Effect.die("unexpected outbound HTTP")),
        );
        const vault = TokenVaultLive.pipe(Layer.provide(core));
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        ).pipe(Layer.provide(core));
        const runtime = makePealRuntimeInMemory();
        const deps = Layer.mergeAll(
          core,
          vault,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        const appLayer = PublicVisitorRoutes.pipe(
          Layer.provide(deps),
          Layer.provideMerge(Layer.succeed(Tracer.Tracer, capturingTracer)),
          Layer.provideMerge(Logger.layer([capturingLogger], { mergeWithExisting: false })),
        );

        const { dispose, handler } = HttpRouter.toWebHandler(appLayer);

        // Deliberately use opaque non-prefixed tokens to prove router-level redactedParams works
        // independently of prefix regexes in Observability.ts.
        const opaqueReviewToken = "opaque_review_secret_987654321";
        const opaqueConnectToken = "opaque_connect_secret_987654321";

        try {
          const requests = [
            new Request(`https://api.peal.example/api/public/review/${opaqueReviewToken}`),
            new Request(
              `https://api.peal.example/api/public/review/${opaqueReviewToken}/decisions`,
              { body: "{}", headers: { "content-type": "application/json" }, method: "POST" },
            ),
            new Request(`https://api.peal.example/api/public/connect/${opaqueConnectToken}`),
            new Request(
              `https://api.peal.example/api/public/connect/${opaqueConnectToken}/social/x/start`,
              { method: "POST" },
            ),
            new Request(
              `https://api.peal.example/api/public/connect/${opaqueConnectToken}/ads/meta/start`,
              { method: "POST" },
            ),
          ];

          for (const request of requests) {
            const response = yield* Effect.promise(() => handler(request));
            expect(response.status).toBe(404);
          }
        } finally {
          yield* Effect.promise(dispose);
        }

        const serializedSpans = JSON.stringify(
          capturedSpans.map((span) => ({
            attributes: Object.fromEntries(span.attributes),
            name: span.name,
          })),
        );
        const serializedLogs = JSON.stringify(capturedLogAnnotations);

        expect(capturedSpans.length).toBeGreaterThanOrEqual(5);
        expect(capturedLogAnnotations.length).toBeGreaterThanOrEqual(5);
        expect(serializedSpans).not.toContain(opaqueReviewToken);
        expect(serializedSpans).not.toContain(opaqueConnectToken);
        expect(serializedLogs).not.toContain(opaqueReviewToken);
        expect(serializedLogs).not.toContain(opaqueConnectToken);
        expect(serializedSpans).toContain("/api/public/review/REDACTED");
        expect(serializedSpans).toContain("/api/public/review/REDACTED/decisions");
        expect(serializedSpans).toContain("/api/public/connect/REDACTED");
        expect(serializedSpans).toContain("/api/public/connect/REDACTED/social/x/start");
        expect(serializedSpans).toContain("/api/public/connect/REDACTED/ads/meta/start");
        expect(serializedLogs).toContain("/api/public/review/REDACTED");
        expect(serializedLogs).toContain("/api/public/connect/REDACTED");
      }),
  );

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

  it.effect("derives OTLP service.version from PEAL_SERVER_IMAGE without hardcoded 2.0.0", () =>
    Effect.gen(function* () {
      expect(resolveServiceVersion({ serverImage: Option.none() })).toBeUndefined();
      expect(
        resolveServiceVersion({
          serverImage: Option.some(
            "ghcr.io/peal-social/peal@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          ),
        }),
      ).toBe("sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
      expect(
        resolveServiceVersion({
          serverImage: Option.some("ghcr.io/peal-social/peal:v2.4.1"),
        }),
      ).toBe("v2.4.1");
      expect(
        resolveServiceVersion({
          serverImage: Option.some("localhost:5000/peal"),
        }),
      ).toBe("localhost:5000/peal");
      expect(resolveServiceVersion({ serverImage: Option.some("   ") })).toBeUndefined();

      const parsed = yield* ServerConfigSchema.parse(
        ConfigProvider.fromUnknown({
          PEAL_SERVER_IMAGE:
            "ghcr.io/peal-social/peal@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
        }),
      );
      expect(resolveServiceVersion(parsed)).toBe(
        "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      );
    }),
  );

  it.effect("warns at startup when telemetry is disabled in production only", () =>
    Effect.gen(function* () {
      const captured: { readonly level: string; readonly message: string }[] = [];
      const captureLogger = Logger.make<unknown, void>(({ logLevel, message }) => {
        captured.push({
          level: String(logLevel),
          message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
        });
      });

      const dummyHttp = PublicHttpFake(() => Effect.succeed({ body: "{}", status: 200 }));
      const testLayer = (config: ReturnType<typeof makeTestServerConfig>) =>
        makeObservabilityLayer(config).pipe(
          Layer.provide(dummyHttp),
          Layer.provide(Logger.layer([captureLogger], { mergeWithExisting: false })),
        );

      // Non-production stays silent when unset
      yield* Effect.void.pipe(Effect.provide(testLayer(makeTestServerConfig({ nodeEnv: "test" }))));
      expect(captured).toHaveLength(0);

      // Production logs a clear WARN when both env vars are unset
      yield* Effect.void.pipe(
        Effect.provide(testLayer(makeTestServerConfig({ nodeEnv: "production" }))),
      );
      expect(captured).toHaveLength(1);
      expect(captured[0]?.level).toBe("Warn");
      expect(captured[0]?.message).toContain("Observability telemetry disabled in production");
      expect(captured[0]?.message).toContain("unset");

      // Production warns about partial configuration
      captured.length = 0;
      yield* Effect.void.pipe(
        Effect.provide(
          testLayer(
            makeTestServerConfig({
              axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
              nodeEnv: "production",
            }),
          ),
        ),
      );
      expect(captured).toHaveLength(1);
      expect(captured[0]?.message).toContain("only one of");

      // Production warns about invalid non-HTTPS endpoint
      captured.length = 0;
      yield* Effect.void.pipe(
        Effect.provide(
          testLayer(
            makeTestServerConfig({
              axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
              axiomOtlpEndpoint: Option.some("http://eu-central-1.aws.edge.axiom.co"),
              nodeEnv: "production",
            }),
          ),
        ),
      );
      expect(captured).toHaveLength(1);
      expect(captured[0]?.message).toContain("https://");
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

        const pinnedDigest =
          "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        const config = makeTestServerConfig({
          axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
          axiomOtlpEndpoint: Option.some("https://eu-central-1.aws.edge.axiom.co"),
          nodeEnv: "production",
          serverImage: Option.some(`ghcr.io/peal-social/peal@${pinnedDigest}`),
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
        const tracesReq = captured.find((request) => request.url.endsWith("/v1/traces"));
        const logsReq = captured.find((request) => request.url.endsWith("/v1/logs"));
        const metricsReq = captured.find((request) => request.url.endsWith("/v1/metrics"));

        expect(tracesReq).toBeDefined();
        expect(tracesReq?.datasetHeader).toBe("peal-prod-traces");
        expect(logsReq).toBeDefined();
        expect(logsReq?.datasetHeader).toBe("peal-prod-logs");
        expect(metricsReq).toBeDefined();
        expect(metricsReq?.metricsDatasetHeader).toBe("peal-prod-metrics");

        const combinedBodies = captured.map((request) => request.body).join("\n");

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
        // Verify service.version reflects PEAL_SERVER_IMAGE digest instead of hardcoded "2.0.0".
        expect(tracesReq?.body).toContain(pinnedDigest);
        expect(tracesReq?.body).not.toContain('"2.0.0"');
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

  it.effect(
    "redacts secrets, PII, causes, and annotations written to stdout via redactingConsoleLogger and makeObservabilityLayer",
    () =>
      Effect.gen(function* () {
        interface CircularLogPayload {
          readonly nestedEmail: string;
          readonly secretValue: string;
          self?: CircularLogPayload;
        }

        const circular: CircularLogPayload = {
          nestedEmail: SYNTHETIC_EMAIL,
          secretValue: SYNTHETIC_PEAL_KEY,
        };
        circular.self = circular;

        // 1. Direct redactingConsoleLogger scrubs messages, causes, span labels, and annotations.
        const directCapture = yield* Effect.gen(function* () {
          yield* Effect.logError(
            `Stdout leak ${SYNTHETIC_PEAL_KEY} ${SYNTHETIC_EMAIL} ${SYNTHETIC_IPV4}`,
            Cause.fail(
              new TestTelemetryBoomError({
                message: `Cause leak ${SYNTHETIC_STRIPE_SECRET} ${SYNTHETIC_JWT} ${SYNTHETIC_WHSEC}`,
              }),
            ),
          ).pipe(
            Effect.withLogSpan(`https://api.peal.example/oauth/cb?code=${SYNTHETIC_OAUTH_CODE}`),
            Effect.annotateLogs({
              authorization: `Bearer ${SYNTHETIC_STRIPE_RESTRICTED}`,
              circular,
              email: SYNTHETIC_EMAIL,
              ipAddress: SYNTHETIC_IPV6,
              redactedSecret: Redacted.make("super_secret_redacted_value"),
              safeRoute: "/v1/posts",
            }),
          );

          yield* Effect.logWarning(`Stderr leak ${SYNTHETIC_PEM}`).pipe(
            Effect.provideService(Logger.LogToStderr, true),
          );

          const stdoutLines = yield* TestConsole.logLines;
          const stderrLines = yield* TestConsole.errorLines;

          return { stderrLines, stdoutLines };
        }).pipe(
          Effect.provide([
            Logger.layer([redactingConsoleLogger], { mergeWithExisting: false }),
            Layer.fresh(TestConsole.layer),
          ]),
        );

        const combinedDirect = [...directCapture.stdoutLines, ...directCapture.stderrLines]
          .map((line) => String(line))
          .join("\n");
        expect(directCapture.stdoutLines.length).toBeGreaterThanOrEqual(1);
        expect(directCapture.stderrLines.length).toBeGreaterThanOrEqual(1);
        for (const secret of [
          SYNTHETIC_PEAL_KEY,
          SYNTHETIC_STRIPE_SECRET,
          SYNTHETIC_STRIPE_RESTRICTED,
          SYNTHETIC_WHSEC,
          SYNTHETIC_JWT,
          SYNTHETIC_EMAIL,
          SYNTHETIC_IPV4,
          SYNTHETIC_IPV6,
          SYNTHETIC_OAUTH_CODE,
          "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCsynthetic",
          "super_secret_redacted_value",
        ]) {
          expect(combinedDirect).not.toContain(secret);
        }
        expect(combinedDirect).toContain("/v1/posts");
        expect(combinedDirect).toContain("[REDACTED_EMAIL]");
        expect(combinedDirect).toContain("[REDACTED_IP]");
        expect(combinedDirect).toContain("[REDACTED_JWT]");
        expect(combinedDirect).toContain("[REDACTED_PEM]");

        // 2. makeObservabilityLayer (with Axiom enabled) replaces defaultLogger so neither
        //    container stdout nor Axiom OTLP receives unredacted secrets or PII.
        const otlpBodies: string[] = [];
        const axiomConfig = makeTestServerConfig({
          axiomApiToken: Option.some(Redacted.make("xaat-synthetic-token-1234567890")),
          axiomOtlpEndpoint: Option.some("https://eu-central-1.aws.edge.axiom.co"),
          nodeEnv: "production",
        });
        const fakeHttp = PublicHttpFake((request) => {
          if (request.body._tag === "Uint8Array") {
            otlpBodies.push(request.body.text ?? new TextDecoder().decode(request.body.body));
          }
          return { body: "{}", status: 200 };
        });

        const defaultPlusObsLayer = makeObservabilityLayer(axiomConfig).pipe(
          Layer.provide(fakeHttp),
          Layer.provide(
            Logger.layer([Logger.defaultLogger, Logger.tracerLogger], {
              mergeWithExisting: false,
            }),
          ),
        );

        const combinedStdout = yield* Effect.gen(function* () {
          const flusher = yield* OtlpExporter.Flusher;
          yield* Effect.logError(
            `Combined leak ${SYNTHETIC_PEAL_KEY} for ${SYNTHETIC_EMAIL} from ${SYNTHETIC_IPV4}`,
          );
          yield* flusher.flush;

          return yield* TestConsole.logLines;
        }).pipe(Effect.provide([defaultPlusObsLayer, Layer.fresh(TestConsole.layer)]));

        expect(combinedStdout.length).toBeGreaterThanOrEqual(1);
        expect(otlpBodies.length).toBeGreaterThanOrEqual(1);
        for (const output of [combinedStdout.map(String).join("\n"), otlpBodies.join("\n")]) {
          expect(output).not.toContain(SYNTHETIC_PEAL_KEY);
          expect(output).not.toContain(SYNTHETIC_EMAIL);
          expect(output).not.toContain(SYNTHETIC_IPV4);
        }

        // 3. RedactingConsoleLoggerLayer is idempotent and leaves non-default loggers intact.
        const selfHostedStdout = yield* Effect.gen(function* () {
          yield* Effect.logInfo(`Self-hosted leak ${SYNTHETIC_EMAIL}`);

          return yield* TestConsole.logLines;
        }).pipe(
          Effect.provide([
            RedactingConsoleLoggerLayer.pipe(
              Layer.provide(RedactingConsoleLoggerLayer),
              Layer.provide(Logger.layer([Logger.defaultLogger], { mergeWithExisting: false })),
            ),
            Layer.fresh(TestConsole.layer),
          ]),
        );
        expect(selfHostedStdout).toHaveLength(1);
        expect(String(selfHostedStdout[0])).not.toContain(SYNTHETIC_EMAIL);
        expect(String(selfHostedStdout[0])).toContain("[REDACTED_EMAIL]");
      }),
  );
});
