import * as Clock from "effect/Clock";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type ClientAddressSettings,
  clientAddressOf,
  clientAddressSettings,
} from "./ClientAddress.ts";
import { makeEvent, safeToken } from "./ProductAnalytics/Catalogue.ts";
import { parsePostHogSessionId } from "./ProductAnalytics/Correlation.ts";
import { emitProductEvents } from "./ProductAnalytics/DomainEvents.ts";
import { ProductAnalytics } from "./ProductAnalytics/ProductAnalytics.ts";

// What the web app reports of an error it ran into (`POST
// /api/client-errors`, peal-web's `#errors/client-error.ts`): logged once,
// redacted again, counted, and never kept anywhere else. Ported from the
// old server's intake (main, `src/app/client-errors/`).

/** The longest report read, in bytes. */
export const maxClientErrorBytes = 16 * 1024;

/** How many reports one address may send in a minute, counted in this process. */
export const reportsPerMinute = 30;

const limits = {
  digest: 64,
  message: 1000,
  path: 1000,
  release: 64,
  route: 200,
  stack: 8000,
  traceId: 32,
  userAgent: 400,
} as const;

const upTo = (length: number) => Schema.String.check(Schema.isMaxLength(length));
const TraceIdSchema = upTo(limits.traceId).check(Schema.isPattern(/^[0-9a-f]{32}$/u));

/** The web app's report: nothing that names who met the error (no user, workspace, query or cookie). */
export const ClientErrorReportSchema = Schema.Struct({
  digest: Schema.NullOr(upTo(limits.digest)),
  kind: Schema.Literals(["uncaught", "unhandledRejection", "boundary", "server"]),
  message: upTo(limits.message),
  path: upTo(limits.path).check(Schema.isPattern(/^\/[^?#]*$/u)),
  release: upTo(limits.release),
  route: Schema.NullOr(upTo(limits.route)),
  stack: Schema.NullOr(upTo(limits.stack)),
  traceId: TraceIdSchema.pipe(Schema.NullOr, Schema.optional),
  userAgent: Schema.NullOr(upTo(limits.userAgent)),
});
export type ClientErrorReport = typeof ClientErrorReportSchema.Type;

const decodeReport = Schema.decodeUnknownOption(Schema.fromJsonString(ClientErrorReportSchema));

/** Reports logged, by kind. */
export const clientErrors = Metric.counter("peal.client_errors", {
  description: "Errors the web app reported, in browsers and on its server",
  incremental: true,
});

/** Reports dropped, by reason: `rateLimited`, `tooLarge` or `invalid`. */
export const droppedClientErrors = Metric.counter("peal.client_errors.dropped", {
  description: "Error reports from the web app that the server dropped",
  incremental: true,
});

// What could name someone in an error's text: an email address, an IP
// address, an id, a key (Peal's, the payment provider's), a token (a JWT,
// an Authorization header's credential) and the query of an address.
const emails = /[^\s@"'<>()[\]/]+@[^\s@"'<>()[\]/]+\.[a-z]{2,}/giu;
const uuids = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu;
const apiKeys = /\bpeal_[\w-]+/gu;
const jwts = /\beyJ[\w-]*\.[\w-]+\.[\w-]*/gu;
const providerKeys = /\b(?:sk|rk)_(?:test|live)_\w+|\bwhsec_\w+/gu;
const credentials = /\b(?<scheme>Bearer|Basic|Token)\s+[\w.~+/=-]+/giu;
const ipv4s =
  /(?<![A-Za-z]\/)(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\w|\.\w)/gu;
const ipv6Candidates = /[\da-f:]*:[\da-f]*:[\da-f:.]*/giu;
const queries = /(\S+?:\/\/[^\s?#]*|(?<![\w:])\/[^\s?#]*)[?#][^\s)\]"'`]*/gu;
// Characters that would forge a log line or reorder text on screen; messages and stacks keep line breaks and tabs.
const controls = /[^\P{Cc}\t\n]|\p{Bidi_Control}/gu;
const lineControls = /\p{Cc}/gu;
const idSegment =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{6,}|[\w-]{24,})$/iu;

/** Text without the addresses, ids, keys, tokens and queries it quotes. */
export const redactText = (text: string): string =>
  text
    .replaceAll(queries, "$1?[redacted]")
    .replaceAll(emails, "[email]")
    .replaceAll(credentials, "$<scheme> [token]")
    .replaceAll(jwts, "[token]")
    .replaceAll(uuids, "[id]")
    .replaceAll(apiKeys, "[key]")
    .replaceAll(providerKeys, "[key]")
    .replaceAll(ipv6Candidates, (candidate) => {
      const address = candidate.replace(/\.+$/u, "");
      return address.length >= 2 && URL.canParse(`http://[${address}]/`)
        ? `[ip]${candidate.slice(address.length)}`
        : candidate;
    })
    .replaceAll(ipv4s, "[ip]");

const lines = (text: string) => redactText(text.replaceAll(controls, ""));
const line = (text: string) => lines(text.replaceAll(lineControls, ""));
const lineOrNull = (text: string | null) => (text === null ? null : line(text));

/** The report as it is logged: whatever a client missed, the server keeps no address, id, key or token, and no control character. */
export const redacted = (report: ClientErrorReport): ClientErrorReport => ({
  digest: lineOrNull(report.digest),
  kind: report.kind,
  message: lines(report.message),
  path: line(
    report.path
      .split("/")
      .map((segment) => (idSegment.test(segment) ? ":id" : segment))
      .join("/"),
  ),
  release: line(report.release),
  route: lineOrNull(report.route),
  stack: report.stack === null ? null : lines(report.stack),
  ...(report.traceId === undefined
    ? {}
    : {
        traceId:
          report.traceId !== null && /^[0-9a-f]{32}$/u.test(report.traceId) ? report.traceId : null,
      }),
  userAgent: lineOrNull(report.userAgent),
});

const annotateIf =
  (name: string, value: string | null) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    value === null ? self : self.pipe(Effect.annotateLogs(name, value));

/** One error-level line per report, with OpenTelemetry's attribute names where it has them. */
const logOf = (report: ClientErrorReport, sessionId: string | null) =>
  Effect.logError("The web app reported an error").pipe(
    Effect.annotateLogs({
      "event.name": "peal.client_error",
      "exception.message": report.message,
      "peal.client_error.kind": report.kind,
      "peal.web.release": report.release,
      "url.path": report.path,
    }),
    annotateIf("peal.client_error.digest", report.digest),
    annotateIf("exception.stacktrace", report.stack),
    annotateIf("http.route", report.route),
    annotateIf("peal.client_error.trace_id", report.traceId ?? null),
    annotateIf("posthog.session_id", sessionId),
    annotateIf("user_agent.original", report.userAgent),
  );

const drop = (reason: "rateLimited" | "tooLarge" | "invalid") =>
  Metric.update(Metric.withAttributes(droppedClientErrors, { reason }), 1);

const refused = (status: number, code: string) =>
  HttpServerResponse.jsonUnsafe({ code }, { status });

/**
 * A fixed window per address, in this process: the Api is one process, and
 * a flood shows in the dropped counter either way.
 */
const admittedIn =
  (windows: Map<string, { start: number; count: number }>) => (address: string, now: number) => {
    const window = windows.get(address);
    if (window === undefined || now - window.start >= 60_000) {
      if (windows.size > 10_000) windows.clear();
      windows.set(address, { start: now, count: 1 });
      return true;
    }
    window.count += 1;
    return window.count <= reportsPerMinute;
  };

/**
 * The address a report counts against: the one the edge sets, as
 * `AUTH_IP_HEADERS` names it past `AUTH_TRUSTED_PROXIES` (as sign-in's
 * limits read it), else the connection's. Never a header the edge does
 * not set, which a client could change on each report. Used for the
 * window alone, never logged.
 */
const addressOf = (
  request: { readonly headers: Headers.Headers; readonly remoteAddress: Option.Option<string> },
  settings: ClientAddressSettings,
) =>
  clientAddressOf(request.headers, settings) ??
  Option.getOrElse(request.remoteAddress, () => "unknown");

/** `POST /api/client-errors`: 204 once logged and counted; 413, 429 or 400 otherwise, the drop counted. */
export const ClientErrorRoutes: Layer.Layer<never, Config.ConfigError, HttpRouter.HttpRouter> =
  Layer.unwrap(
    Effect.gen(function* () {
      const settings = yield* clientAddressSettings;

      const admitted = admittedIn(new Map());
      return HttpRouter.add(
        "POST",
        "/api/client-errors",
        Effect.gen(function* () {
          const request = yield* HttpServerRequest;
          const address = addressOf(request, settings);
          const now = yield* Clock.currentTimeMillis;
          if (!admitted(address, now)) {
            yield* drop("rateLimited");
            return HttpServerResponse.jsonUnsafe(
              { code: "too_many_requests" },
              { status: 429, headers: { "retry-after": "60" } },
            );
          }
          const length = Number(request.headers["content-length"]);
          if (Number.isFinite(length) && length > maxClientErrorBytes) {
            yield* drop("tooLarge");
            return refused(413, "payload_too_large");
          }
          const text = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
          if (new TextEncoder().encode(text).byteLength > maxClientErrorBytes) {
            yield* drop("tooLarge");
            return refused(413, "payload_too_large");
          }
          const report = decodeReport(text);
          if (Option.isNone(report)) {
            yield* drop("invalid");
            return refused(400, "bad_request");
          }
          const kept = redacted(report.value);
          const parsedSessionId = parsePostHogSessionId(request.headers);
          const sessionId = Option.getOrNull(parsedSessionId);
          yield* logOf(kept, sessionId);
          yield* Metric.update(Metric.withAttributes(clientErrors, { kind: kept.kind }), 1);
          // Only emit a PostHog correlation event when the browser explicitly consented and sent a valid session id.
          if (Option.isSome(parsedSessionId)) {
            const analytics = yield* Effect.serviceOption(ProductAnalytics);
            if (Option.isSome(analytics) && analytics.value.enabled) {
              yield* emitProductEvents([
                makeEvent(
                  "client_error_reported",
                  {
                    distinctId: `session:${parsedSessionId.value}`,
                    sessionId: parsedSessionId.value,
                    traceId: kept.traceId ?? undefined,
                    surface: "web",
                  },
                  {
                    kind: safeToken(kept.kind),
                    release: safeToken(kept.release),
                    has_trace: kept.traceId !== undefined && kept.traceId !== null,
                  },
                ),
              ]).pipe(Effect.provideService(ProductAnalytics, analytics.value));
            }
          }

          return HttpServerResponse.empty({ status: 204 });
        }),
      );
    }),
  );
