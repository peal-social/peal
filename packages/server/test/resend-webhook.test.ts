import { createHmac } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import { AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes, normalizeHttpRoute } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  resendWebhookErrorsCounter,
  resendWebhookEventsCounter,
} from "../src/mail/ResendWebhook.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const SYNTHETIC_KEY_BYTES = Buffer.from("synthetic-resend-webhook-secret-key-32b", "utf8");
const SYNTHETIC_WHSEC = `whsec_${SYNTHETIC_KEY_BYTES.toString("base64")}`;
const SYNTHETIC_RECIPIENT = "bounced-owner@northwind.example";
const SYNTHETIC_SENDER = "Peal Alerts <alerts@northwind.example>";
const SYNTHETIC_SUBJECT = "Private workspace invite token 998877";
const SYNTHETIC_DIAGNOSTIC = "smtp; 550 5.1.1 bounced-owner@northwind.example unknown";
const SYNTHETIC_EMAIL_ID = "re_msg_0123456789abcdef";

const signSvix = (input: {
  readonly id: string;
  readonly payload: string;
  readonly secret?: string;
  readonly timestamp: number;
}) => {
  const secretValue = input.secret ?? SYNTHETIC_WHSEC;
  const rawBase64 = secretValue.startsWith("whsec_")
    ? secretValue.slice("whsec_".length)
    : secretValue;
  const key = Buffer.from(rawBase64, "base64");
  const digest = createHmac("sha256", key)
    .update(`${input.id}.${String(input.timestamp)}.${input.payload}`)
    .digest("base64");

  return {
    "content-type": "application/json",
    "svix-id": input.id,
    "svix-signature": `v1,${digest}`,
    "svix-timestamp": String(input.timestamp),
  };
};

interface CapturedLogEntry {
  readonly annotations: Readonly<Record<string, string>>;
  readonly level: string;
  readonly message: string;
}

const makeLogCapture = () => {
  const entries: CapturedLogEntry[] = [];
  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const annotations: Record<string, string> = {};
    for (const [key, value] of Object.entries(fiber.getRef(References.CurrentLogAnnotations))) {
      annotations[key] = String(value);
    }

    entries.push({
      annotations,
      level: logLevel,
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
    });
  });

  return {
    entries,
    logger,
  };
};

const makeFullHandlerLayer = (resendWebhookSecret: Option.Option<Redacted.Redacted<string>>) => {
  const config = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    resendWebhookSecret,
  });
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();
  const core = Layer.mergeAll(
    config,
    AuthServiceMemory,
    OperationalStoreMemory,
    MailerMemory,
    MediaStorageMemory,
    PostHogServiceMemory,
    PublicHttpFake(() => Effect.die("unexpected outbound HTTP")),
  );
  const betterAuth = PealBetterAuthLive.pipe(Layer.provide(core));
  const vault = TokenVaultLive.pipe(Layer.provide(core));
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(core));

  return Layer.mergeAll(
    core,
    betterAuth,
    vault,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );
};

const getCounterValue = (
  metricId: string,
  expectedAttrs: Readonly<Record<string, string>>,
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const snapshots = yield* Metric.snapshot;
    let total = 0;

    for (const snapshot of snapshots) {
      if (snapshot.id !== metricId || snapshot.type !== "Counter") {
        continue;
      }

      const attrs = snapshot.attributes;
      if (
        Object.entries(expectedAttrs).every(
          ([key, value]) => attrs !== undefined && attrs[key] === value,
        )
      ) {
        total += Number(snapshot.state.count);
      }
    }

    return total;
  });

describe("Resend webhook endpoint (POST /api/webhooks/resend)", () => {
  it.live(
    "verifies signed bounce, complaint, delay, failure, and benign events with redacted logs and metrics",
    () =>
      Effect.gen(function* () {
        expect(normalizeHttpRoute("/api/webhooks/resend")).toBe("/api/webhooks/resend");

        const registry: Metric.MetricRegistry = new Map();
        const capture = makeLogCapture();
        const reqContext = Context.make(Metric.MetricRegistry, registry).pipe(
          Context.add(Logger.CurrentLoggers, new Set([capture.logger])),
        );
        const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const { dispose, handler } = HttpRouter.toWebHandler(
          PealFullServerRoutes.pipe(
            Layer.provide(makeFullHandlerLayer(Option.some(Redacted.make(SYNTHETIC_WHSEC)))),
          ),
        );

        try {
          const events = [
            {
              body: {
                created_at: "2026-12-19T12:00:00Z",
                data: {
                  bounce: {
                    diagnosticCode: [SYNTHETIC_DIAGNOSTIC],
                    message: `Hard bounce for ${SYNTHETIC_RECIPIENT}`,
                    subType: "NoEmail",
                    type: "Permanent",
                  },
                  created_at: "2026-12-19T12:00:00Z",
                  email_id: SYNTHETIC_EMAIL_ID,
                  from: SYNTHETIC_SENDER,
                  subject: SYNTHETIC_SUBJECT,
                  to: [SYNTHETIC_RECIPIENT],
                },
                type: "email.bounced",
              },
              expectedHandled: true,
              id: "msg_bounced_1",
            },
            {
              body: {
                created_at: "2026-12-19T12:01:00Z",
                data: {
                  created_at: "2026-12-19T12:01:00Z",
                  email_id: SYNTHETIC_EMAIL_ID,
                  from: SYNTHETIC_SENDER,
                  subject: SYNTHETIC_SUBJECT,
                  to: [SYNTHETIC_RECIPIENT],
                },
                type: "email.complained",
              },
              expectedHandled: true,
              id: "msg_complained_1",
            },
            {
              body: {
                created_at: "2026-12-19T12:02:00Z",
                data: {
                  created_at: "2026-12-19T12:02:00Z",
                  email_id: SYNTHETIC_EMAIL_ID,
                  from: SYNTHETIC_SENDER,
                  subject: SYNTHETIC_SUBJECT,
                  to: [SYNTHETIC_RECIPIENT],
                },
                type: "email.delivery_delayed",
              },
              expectedHandled: true,
              id: "msg_delayed_1",
            },
            {
              body: {
                created_at: "2026-12-19T12:03:00Z",
                data: {
                  created_at: "2026-12-19T12:03:00Z",
                  email_id: SYNTHETIC_EMAIL_ID,
                  failed: { reason: "reached_daily_quota" },
                  from: SYNTHETIC_SENDER,
                  subject: SYNTHETIC_SUBJECT,
                  to: [SYNTHETIC_RECIPIENT],
                },
                type: "email.failed",
              },
              expectedHandled: true,
              id: "msg_failed_1",
            },
            {
              body: {
                created_at: "2026-12-19T12:04:00Z",
                data: {
                  created_at: "2026-12-19T12:04:00Z",
                  email_id: SYNTHETIC_EMAIL_ID,
                  from: SYNTHETIC_SENDER,
                  subject: SYNTHETIC_SUBJECT,
                  to: [SYNTHETIC_RECIPIENT],
                },
                type: "email.delivered",
              },
              expectedHandled: false,
              id: "msg_delivered_1",
            },
          ] as const;

          for (const testCase of events) {
            const payload = JSON.stringify(testCase.body);
            const headers = signSvix({ id: testCase.id, payload, timestamp: nowSec });
            // Include cookie + untrusted Origin to verify webhook bypasses user auth and CSRF.
            const response = yield* Effect.promise(() =>
              handler(
                new Request("https://api.peal.example/api/webhooks/resend", {
                  body: payload,
                  headers: {
                    ...headers,
                    cookie: "better-auth.session_token=untrusted_cookie",
                    origin: "https://external.sender.example",
                  },
                  method: "POST",
                }),
                reqContext,
              ),
            );
            expect(response.status).toBe(200);
            const json: unknown = yield* Effect.promise(() => response.json());
            expect(json).toEqual({
              eventType: testCase.body.type,
              handled: testCase.expectedHandled,
            });
          }

          // Invalid signature returns 400.
          const badPayload = JSON.stringify({ type: "email.bounced" });
          const badSigRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/api/webhooks/resend", {
                body: badPayload,
                headers: {
                  "content-type": "application/json",
                  "svix-id": "msg_bad_sig",
                  "svix-signature": "v1,aW52YWxpZA==",
                  "svix-timestamp": String(nowSec),
                },
                method: "POST",
              }),
              reqContext,
            ),
          );
          expect(badSigRes.status).toBe(400);

          // Valid signature over malformed JSON returns 400.
          const malformedPayload = "{not-valid-json";
          const malformedRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/api/webhooks/resend", {
                body: malformedPayload,
                headers: signSvix({
                  id: "msg_bad_json",
                  payload: malformedPayload,
                  timestamp: nowSec,
                }),
                method: "POST",
              }),
              reqContext,
            ),
          );
          expect(malformedRes.status).toBe(400);

          // Oversized body (>256 KiB) returns 413 before signature verification.
          const oversizedPayload = "x".repeat(256 * 1024 + 1);
          const oversizedRes = yield* Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/api/webhooks/resend", {
                body: oversizedPayload,
                headers: { "content-type": "application/json" },
                method: "POST",
              }),
              reqContext,
            ),
          );
          expect(oversizedRes.status).toBe(413);
        } finally {
          yield* Effect.promise(dispose);
        }

        yield* Effect.gen(function* () {
          for (const eventType of [
            "email.bounced",
            "email.complained",
            "email.delivery_delayed",
            "email.failed",
            "email.delivered",
          ]) {
            const eventCount = yield* getCounterValue(resendWebhookEventsCounter.id, {
              event_type: eventType,
            });
            expect(eventCount).toBe(1);
          }

          const sigErrCount = yield* getCounterValue(resendWebhookErrorsCounter.id, {
            stage: "signature",
            status_code: "400",
          });
          expect(sigErrCount).toBe(1);
          const payloadErrCount = yield* getCounterValue(resendWebhookErrorsCounter.id, {
            stage: "payload",
            status_code: "400",
          });
          expect(payloadErrCount).toBe(1);
          const httpReqCount = yield* getCounterValue("peal.http.requests", {
            method: "POST",
            route: "/api/webhooks/resend",
            status_code: "200",
          });
          expect(httpReqCount).toBe(5);
        }).pipe(Effect.provideService(Metric.MetricRegistry, registry));

        const warningEntries = capture.entries.filter(
          (entry) =>
            entry.level === "Warn" && entry.message === "Resend mail delivery event received",
        );
        expect(warningEntries).toHaveLength(4);

        const bouncedLog = warningEntries.find(
          (entry) => entry.annotations["event_type"] === "email.bounced",
        );
        expect(bouncedLog?.annotations["email_id"]).toBe("re_m…cdef");
        expect(bouncedLog?.annotations["bounce_type"]).toBe("Permanent");
        expect(bouncedLog?.annotations["bounce_subtype"]).toBe("NoEmail");

        const failedLog = warningEntries.find(
          (entry) => entry.annotations["event_type"] === "email.failed",
        );
        expect(failedLog?.annotations["failure_reason"]).toBe("reached_daily_quota");

        const serializedLogs = JSON.stringify(capture.entries);
        for (const sensitive of [
          SYNTHETIC_RECIPIENT,
          SYNTHETIC_SENDER,
          SYNTHETIC_SUBJECT,
          SYNTHETIC_DIAGNOSTIC,
          SYNTHETIC_EMAIL_ID,
          SYNTHETIC_WHSEC,
        ]) {
          expect(serializedLogs).not.toContain(sensitive);
        }
      }),
  );

  it.effect("fails closed with 503 when RESEND_WEBHOOK_SECRET is unset", () =>
    Effect.gen(function* () {
      const registry: Metric.MetricRegistry = new Map();
      const capture = makeLogCapture();
      const reqContext = Context.make(Metric.MetricRegistry, registry).pipe(
        Context.add(Logger.CurrentLoggers, new Set([capture.logger])),
      );
      const { dispose, handler } = HttpRouter.toWebHandler(
        PealFullServerRoutes.pipe(Layer.provide(makeFullHandlerLayer(Option.none()))),
      );

      try {
        const response = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/webhooks/resend", {
              body: JSON.stringify({ type: "email.bounced" }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }),
            reqContext,
          ),
        );
        expect(response.status).toBe(503);
      } finally {
        yield* Effect.promise(dispose);
      }

      yield* Effect.gen(function* () {
        const configErrCount = yield* getCounterValue(resendWebhookErrorsCounter.id, {
          stage: "config",
          status_code: "503",
        });
        expect(configErrCount).toBe(1);
        const httpErrCount = yield* getCounterValue("peal.http.errors", {
          method: "POST",
          route: "/api/webhooks/resend",
          status_code: "503",
        });
        expect(httpErrCount).toBe(1);
      }).pipe(Effect.provideService(Metric.MetricRegistry, registry));
    }),
  );
});
