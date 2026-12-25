import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as OtlpLogger from "effect/observability/OtlpLogger";
import * as OtlpMetrics from "effect/observability/OtlpMetrics";
import * as OtlpSerialization from "effect/observability/OtlpSerialization";
import * as OtlpTracer from "effect/observability/OtlpTracer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig, resolveAxiomOtlpConfig } from "../config/ServerConfig.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { truncateAtWord } from "../shared/ServerHelpers.ts";

const REDACTED = "[REDACTED]";
const REDACTED_EMAIL = "[REDACTED_EMAIL]";
const REDACTED_IP = "[REDACTED_IP]";
const REDACTED_JWT = "[REDACTED_JWT]";
const REDACTED_LOCALS = "[REDACTED_LOCALS]";
const REDACTED_PEM = "[REDACTED_PEM]";
const REDACTED_HOME = "/[REDACTED_HOME]";
const MAX_TELEMETRY_STRING_LENGTH = 8_192;

const SENSITIVE_EMAIL_KEYS = new Set([
  "email",
  "emailaddress",
  "mailto",
  "recipient",
  "recipientemail",
  "useremail",
]);

const SENSITIVE_IP_KEYS = new Set([
  "cfconnectingip",
  "clientaddress",
  "clientip",
  "forwardedfor",
  "httpclientip",
  "ip",
  "ipaddress",
  "netpeerip",
  "networkpeeraddress",
  "peerip",
  "remoteaddr",
  "remoteaddress",
  "trueclientip",
  "xforwardedfor",
  "xrealip",
]);

const EXACT_SENSITIVE_KEYS = new Set([
  "auth",
  "authcode",
  "authorizationcode",
  "code",
  "codeverifier",
  "oauthcode",
  "oauthstate",
  "otp",
  "otpcode",
  "passcode",
  "reviewtoken",
  "sessioncode",
  "state",
  "verificationcode",
]);

const SENSITIVE_KEY_PATTERN =
  /(?:authorization|cookie|secret|password|passwd|privatekey|apikey|accesstoken|refreshtoken|idtoken|sessiontoken|csrftoken|bearertoken|oauthcode|codeverifier|developertoken|encryptionkey|masterkey|token|credential|authheader|xpealreviewtoken|xaxiomtoken|signature|sig)$/iu;

const EXCEPTION_TEXT_KEYS = new Set(["exception.message", "exception.stacktrace", "message"]);

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/gu, "");

const classifySensitiveKey = (key: string | undefined): string | null => {
  if (key === undefined) {
    return null;
  }

  const lower = key.toLowerCase();

  // Exception messages/stacktraces keep error context while scrubbing embedded secrets/PII.
  if (EXCEPTION_TEXT_KEYS.has(lower)) {
    return null;
  }

  const normalized = normalizeKey(key);

  if (SENSITIVE_EMAIL_KEYS.has(normalized) || normalized.endsWith("email")) {
    return REDACTED_EMAIL;
  }

  if (
    SENSITIVE_IP_KEYS.has(normalized) ||
    normalized.endsWith("ipaddress") ||
    normalized.endsWith("clientip")
  ) {
    return REDACTED_IP;
  }

  if (
    EXACT_SENSITIVE_KEYS.has(normalized) ||
    normalized.includes("authorization") ||
    normalized.includes("cookie") ||
    normalized.includes("secret") ||
    normalized.includes("password") ||
    normalized.includes("passwd") ||
    normalized.includes("privatekey") ||
    normalized.includes("apikey") ||
    normalized.includes("accesstoken") ||
    normalized.includes("refreshtoken") ||
    normalized.includes("idtoken") ||
    normalized.includes("sessiontoken") ||
    normalized.includes("csrftoken") ||
    normalized.includes("bearertoken") ||
    normalized.includes("developertoken") ||
    normalized.includes("encryptionkey") ||
    normalized.includes("credential") ||
    SENSITIVE_KEY_PATTERN.test(normalized)
  ) {
    return REDACTED;
  }

  return null;
};

// Untrusted text reaches every pattern below, so each one takes time proportional to the text:
// no two neighbouring parts can match the same characters, and a pattern that could start again
// at every character of a run (words, URLs, addresses) matches the whole run and checks it after.

// A block with no end line was cut short, so everything after its first line goes.
const PEM_BLOCK_PATTERN =
  /-----BEGIN [A-Z0-9 ]{1,64}-----[\s\S]*?(?:-----END [A-Z0-9 ]{1,64}-----|$)/gu;
const AUTH_SCHEME_HEADER_PATTERN =
  /\b((?:proxy-)?authorization\s*[:=]\s*["']?(?:bearer|basic|digest|token)\s+)[^\s"',;}\])]+/giu;
const AUTH_GENERIC_HEADER_PATTERN =
  /\b((?:proxy-)?authorization\s*[:=]\s*["']?)[^\r\n"',;}\])]+/giu;
const COOKIE_HEADER_PATTERN = /\b((?:set-)?cookie\s*[:=]\s*)[^\r\n]+/giu;
const BEARER_OR_BASIC_PATTERN = /\b((?:bearer|basic)\s+)[A-Za-z0-9._~+/=-]{8,}/giu;
const URL_USERINFO_PATTERN = /\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^/\s:@"'?#]+:[^/\s@"'?#]+@/giu;
const WORD_PATTERN = /[^\s"'<>)]+/gu;
const STANDALONE_SECRET_PARAM_PATTERN =
  /([?&#](?:access_token|refresh_token|id_token|oauth_token|oauth_verifier|session_token|x-amz-signature|x-amz-security-token|x-amz-credential|client_secret|api_key|apikey|code_verifier|code|state|token|secret|password|signature|sig|auth|session|jwt|key)=)[^&#\s"'<>)]*/giu;
const DOTTED_RUN_PATTERN = /[A-Za-z0-9_.-]+/gu;
const JWT_HEADER_PATTERN = /\beyJ[A-Za-z0-9_-]{6,}$/u;
const DISCORD_WEBHOOK_URL_PATTERN =
  /https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>)]+/giu;
const KNOWN_SECRET_TOKEN_PATTERN =
  /\b(?:peal_sk_[A-Za-z0-9._-]+|peal_mcp_[A-Za-z0-9._-]+|peal_dev_[A-Za-z0-9._-]+|peal_scim_[A-Za-z0-9._-]+|rev_[A-Za-z0-9._-]{8,}|con_[A-Za-z0-9._-]{8,}|cs_[0-9a-f]{24}|acs_[0-9a-f]{20}|whsec_[A-Za-z0-9._-]+|(?:sk|rk)_(?:live|test)_[A-Za-z0-9._-]+|sk-ant-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|re_(?:live|test)_[A-Za-z0-9_-]+|re_[A-Za-z0-9]{16,}|phx_[A-Za-z0-9_-]{12,}|phc_[A-Za-z0-9_-]{12,}|xaat-[A-Za-z0-9_-]{12,}|xapt-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|AIza[0-9A-Za-z_-]{20,}|EAA[A-Za-z0-9]{20,})\b/gu;
const INLINE_SECRET_KV_PATTERN =
  /\b((?:client_secret|access_token|refresh_token|id_token|session_token|csrf_token|oauth_code|auth_code|code_verifier|api_key|apikey|webhook_secret|signing_secret|encryption_key|developer_token|private_key|password|passwd|secret|token|state|code)\s*[:=]\s*["']?)[^\s"',;}\])&]+/giu;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b)?/gu;
const IPV6_BRACKETED_PATTERN =
  /\[(?:(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{0,4}:){1,6}:(?:[0-9a-fA-F]{0,4}(?::|\b)|(?:\d{1,3}\.){3}\d{1,3})|::1)\]/gu;
const IPV6_PATTERN =
  /(?<![A-Za-z0-9:])(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){7}|(?:[0-9a-fA-F]{1,4}:){1,6}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,5}|(?:\d{1,3}\.){3}\d{1,3})|::(?:[0-9a-fA-F]{1,4}:){0,5}(?:[0-9a-fA-F]{1,4}|(?:\d{1,3}\.){3}\d{1,3})|::1)(?![A-Za-z0-9:])/gu;
const IPV4_PATTERN =
  /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.])/gu;
const STACK_LOCALS_LINE_PATTERN =
  /^([ \t]*(?:locals|local\s+variables|frame\s+locals|arguments|args|bindings|env)\s*[:=]\s*).+$/gim;
// A payload with no closing bracket was cut short, so everything after the frame goes.
const STACK_FRAME_PAYLOAD_PATTERN =
  /^([ \t]*at[ \t][^\r\n]*?\))\s*(?:\{(?:[\s\S]*\}$|[\s\S]*)|\[(?:[\s\S]*\]$|[\s\S]*))/gm;
const USER_HOME_PATH_PATTERN = /\/(?:Users|home)\/[^/\s:)]+/gu;

const redactQueryPairs = (query: string): string =>
  query
    .split("&")
    .map((segment) => {
      const equalsIndex = segment.indexOf("=");

      if (equalsIndex === -1) {
        return segment.length > 0 ? REDACTED : segment;
      }

      const key = segment.slice(0, equalsIndex);

      return `${key}=${REDACTED}`;
    })
    .join("&");

/** Redacts the query values of the URL or path in one word of text. */
const redactUrlQueries = (word: string): string => {
  if (!word.includes("?")) {
    return word;
  }

  let inUrl = false;

  return word
    .split("#")
    .map((piece) => {
      const slashIndex = piece.indexOf("/");
      const queryIndex =
        inUrl || slashIndex !== -1 ? piece.indexOf("?", inUrl ? 0 : slashIndex) : -1;
      inUrl ||= slashIndex !== -1;

      return queryIndex === -1 || queryIndex === piece.length - 1
        ? piece
        : `${piece.slice(0, queryIndex + 1)}${redactQueryPairs(piece.slice(queryIndex + 1))}`;
    })
    .join("#");
};

const isJwtPart = (part: string | undefined): boolean => part !== undefined && part.length >= 6;

/** Redacts each JWT (header, payload, and signature) in a run of dotted base64url text. */
const redactJwts = (run: string): string => {
  if (!run.includes("eyJ")) {
    return run;
  }

  const segments = run.split(".");
  const kept: string[] = [];

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? "";
    const headerIndex =
      isJwtPart(segments[index + 1]) && isJwtPart(segments[index + 2])
        ? segment.search(JWT_HEADER_PATTERN)
        : -1;

    if (headerIndex === -1) {
      kept.push(segment);
    } else {
      kept.push(`${segment.slice(0, headerIndex)}${REDACTED_JWT}`);
      index += 2;
    }
  }

  return kept.join(".");
};

/**
 * Deterministically scrubs secrets, bearer/cookie headers, OAuth codes, JWTs, PEM blocks,
 * credentialed URLs, URL query parameter values, emails, IPv4/IPv6 addresses, home paths,
 * and raw stack local dumps from telemetry text.
 */
export const redactTelemetryText = (input: string): string => {
  const bounded = truncateAtWord(input, MAX_TELEMETRY_STRING_LENGTH);
  const scrubbed = bounded
    .replace(PEM_BLOCK_PATTERN, REDACTED_PEM)
    .replace(STACK_LOCALS_LINE_PATTERN, `$1${REDACTED_LOCALS}`)
    .replace(STACK_FRAME_PAYLOAD_PATTERN, `$1 ${REDACTED_LOCALS}`)
    .replace(AUTH_SCHEME_HEADER_PATTERN, `$1${REDACTED}`)
    .replace(AUTH_GENERIC_HEADER_PATTERN, `$1${REDACTED}`)
    .replace(COOKIE_HEADER_PATTERN, `$1${REDACTED}`)
    .replace(BEARER_OR_BASIC_PATTERN, `$1${REDACTED}`)
    .replace(URL_USERINFO_PATTERN, `$1${REDACTED}:${REDACTED}@`)
    .replace(DISCORD_WEBHOOK_URL_PATTERN, REDACTED)
    .replace(WORD_PATTERN, redactUrlQueries)
    .replace(STANDALONE_SECRET_PARAM_PATTERN, `$1${REDACTED}`)
    .replace(DOTTED_RUN_PATTERN, redactJwts)
    .replace(KNOWN_SECRET_TOKEN_PATTERN, REDACTED)
    .replace(INLINE_SECRET_KV_PATTERN, `$1${REDACTED}`)
    .replace(EMAIL_PATTERN, (match, domain: string | undefined) =>
      domain === undefined ? match : REDACTED_EMAIL,
    )
    .replace(IPV6_BRACKETED_PATTERN, REDACTED_IP)
    .replace(IPV6_PATTERN, REDACTED_IP)
    .replace(IPV4_PATTERN, REDACTED_IP)
    .replace(USER_HOME_PATH_PATTERN, REDACTED_HOME);

  return bounded.length < input.length || scrubbed.length > MAX_TELEMETRY_STRING_LENGTH
    ? `${scrubbed.slice(0, MAX_TELEMETRY_STRING_LENGTH)}...[TRUNCATED]`
    : scrubbed;
};

/** `url.query` holds a query without its `?`, so its text alone doesn't show that it is one. */
const redactAttributeText = (value: string, key: string | undefined): string =>
  redactTelemetryText(key === "url.query" ? redactQueryPairs(value) : value);

const isJsonArray = (value: Schema.Json | undefined): value is readonly Schema.Json[] =>
  Array.isArray(value);

const isJsonObject = (value: Schema.Json): value is { readonly [key: string]: Schema.Json } =>
  Predicate.isObject(value) && !Array.isArray(value);

const updateJsonObject = (
  source: { readonly [key: string]: Schema.Json },
  transform: (key: string, value: Schema.Json) => Schema.Json,
): Schema.Json => {
  const next = new Map<string, Schema.Json>();

  for (const [key, value] of Object.entries(source)) {
    next.set(key, transform(key, value));
  }

  return Object.fromEntries(next);
};

/**
 * Recursively redacts any JSON-compatible telemetry value (attribute values, nested arrays,
 * or attribute dictionaries), failing closed when paired with a sensitive key name.
 */
export const redactTelemetryValue = (value: Schema.Json, key?: string): Schema.Json => {
  const keyReplacement = classifySensitiveKey(key);

  if (keyReplacement !== null) {
    return keyReplacement;
  }

  if (Predicate.isString(value)) {
    return redactAttributeText(value, key);
  }

  if (value === null || Predicate.isBoolean(value) || Predicate.isNumber(value)) {
    return value;
  }

  if (isJsonArray(value)) {
    return value.map((item) => redactTelemetryValue(item));
  }

  if (isJsonObject(value)) {
    return updateJsonObject(value, (entryKey, entryValue) =>
      redactTelemetryValue(entryValue, entryKey),
    );
  }

  return REDACTED;
};

/**
 * Redacts a flat or nested dictionary of span, event, log, or metric attributes.
 */
export const redactTelemetryAttributes = (
  attributes: Readonly<Record<string, Schema.Json>>,
): Readonly<Record<string, Schema.Json>> => {
  const next = new Map<string, Schema.Json>();

  for (const [key, value] of Object.entries(attributes)) {
    next.set(key, redactTelemetryValue(value, key));
  }

  return Object.fromEntries(next);
};

const redactOtlpAnyValue = (value: Schema.Json, key?: string): Schema.Json => {
  const keyReplacement = classifySensitiveKey(key);

  if (keyReplacement !== null) {
    return { stringValue: keyReplacement };
  }

  if (!isJsonObject(value)) {
    return redactTelemetryValue(value, key);
  }

  if ("bytesValue" in value) {
    // Fail closed on opaque binary attribute payloads.
    return { stringValue: REDACTED };
  }

  return updateJsonObject(value, (field, fieldValue) => {
    if (field === "stringValue" && Predicate.isString(fieldValue)) {
      return redactAttributeText(fieldValue, key);
    }

    if (field === "arrayValue" && isJsonObject(fieldValue)) {
      const items = fieldValue["values"];

      return isJsonArray(items)
        ? { values: items.map((item) => redactOtlpAnyValue(item)) }
        : { values: [] };
    }

    if (field === "kvlistValue" && isJsonObject(fieldValue)) {
      const items = fieldValue["values"];

      return isJsonArray(items) ? { values: redactOtlpKeyValues(items) } : { values: [] };
    }

    return fieldValue;
  });
};

const redactOtlpKeyValues = (entries: readonly Schema.Json[]): Schema.Json[] =>
  entries.map((entry) => {
    if (!isJsonObject(entry)) {
      return REDACTED;
    }

    const rawKey = entry["key"];
    const key = Predicate.isString(rawKey) ? rawKey : undefined;
    const rawValue = entry["value"];

    return {
      key: key ?? "",
      value: rawValue !== undefined ? redactOtlpAnyValue(rawValue, key) : { stringValue: "" },
    };
  });

const redactOtlpResource = (resource: Schema.Json): Schema.Json =>
  isJsonObject(resource)
    ? updateJsonObject(resource, (key, value) =>
        key === "attributes" && isJsonArray(value) ? redactOtlpKeyValues(value) : value,
      )
    : resource;

const redactOtlpSpanEvents = (events: readonly Schema.Json[]): Schema.Json[] =>
  events.map((event) =>
    isJsonObject(event)
      ? updateJsonObject(event, (key, value) => {
          if (key === "name" && Predicate.isString(value)) {
            return redactTelemetryText(value);
          }

          if (key === "attributes" && isJsonArray(value)) {
            return redactOtlpKeyValues(value);
          }

          return value;
        })
      : event,
  );

const redactOtlpSpanLinks = (links: readonly Schema.Json[]): Schema.Json[] =>
  links.map((link) =>
    isJsonObject(link)
      ? updateJsonObject(link, (key, value) =>
          key === "attributes" && isJsonArray(value) ? redactOtlpKeyValues(value) : value,
        )
      : link,
  );

const redactOtlpSpan = (span: Schema.Json): Schema.Json =>
  isJsonObject(span)
    ? updateJsonObject(span, (key, value) => {
        if (key === "name" && Predicate.isString(value)) {
          return redactTelemetryText(value);
        }

        if (key === "attributes" && isJsonArray(value)) {
          return redactOtlpKeyValues(value);
        }

        if (key === "events" && isJsonArray(value)) {
          return redactOtlpSpanEvents(value);
        }

        if (key === "links" && isJsonArray(value)) {
          return redactOtlpSpanLinks(value);
        }

        if (key === "status" && isJsonObject(value)) {
          return updateJsonObject(value, (statusKey, statusValue) =>
            statusKey === "message" && Predicate.isString(statusValue)
              ? redactTelemetryText(statusValue)
              : statusValue,
          );
        }

        return value;
      })
    : span;

const redactOtlpLogRecord = (record: Schema.Json): Schema.Json =>
  isJsonObject(record)
    ? updateJsonObject(record, (key, value) => {
        if (key === "body") {
          return redactOtlpAnyValue(value);
        }

        if (key === "attributes" && isJsonArray(value)) {
          return redactOtlpKeyValues(value);
        }

        return value;
      })
    : record;

const redactOtlpDataPoints = (points: readonly Schema.Json[]): Schema.Json[] =>
  points.map((point) =>
    isJsonObject(point)
      ? updateJsonObject(point, (key, value) => {
          if (key === "attributes" && isJsonArray(value)) {
            return redactOtlpKeyValues(value);
          }

          if (key === "exemplars" && isJsonArray(value)) {
            return value.map((exemplar) =>
              isJsonObject(exemplar)
                ? updateJsonObject(exemplar, (exKey, exValue) =>
                    exKey === "filteredAttributes" && isJsonArray(exValue)
                      ? redactOtlpKeyValues(exValue)
                      : exValue,
                  )
                : exemplar,
            );
          }

          return value;
        })
      : point,
  );

const METRIC_CONTAINERS = new Set(["sum", "gauge", "histogram", "exponentialHistogram", "summary"]);

const redactOtlpMetric = (metric: Schema.Json): Schema.Json =>
  isJsonObject(metric)
    ? updateJsonObject(metric, (key, value) =>
        METRIC_CONTAINERS.has(key) && isJsonObject(value)
          ? updateJsonObject(value, (innerKey, innerValue) =>
              innerKey === "dataPoints" && isJsonArray(innerValue)
                ? redactOtlpDataPoints(innerValue)
                : innerValue,
            )
          : value,
      )
    : metric;

const JsonStringSchema = Schema.fromJsonString(Schema.Json);
const decodeJsonStringOption = Schema.decodeUnknownOption(JsonStringSchema);
const encodeJsonStringOption = Schema.encodeOption(JsonStringSchema);

const redactOtlpSignalSection = (
  section: Schema.Json,
  scopeListKey: "scopeSpans" | "scopeLogs" | "scopeMetrics",
  itemListKey: "spans" | "logRecords" | "metrics",
  redactItem: (item: Schema.Json) => Schema.Json,
): Schema.Json =>
  isJsonArray(section)
    ? section.map((entry) =>
        isJsonObject(entry)
          ? updateJsonObject(entry, (entryKey, entryValue) => {
              if (entryKey === "resource") {
                return redactOtlpResource(entryValue);
              }

              if (entryKey === scopeListKey && isJsonArray(entryValue)) {
                return entryValue.map((scopeEntry) =>
                  isJsonObject(scopeEntry)
                    ? updateJsonObject(scopeEntry, (scopeKey, scopeValue) =>
                        scopeKey === itemListKey && isJsonArray(scopeValue)
                          ? scopeValue.map(redactItem)
                          : scopeValue,
                      )
                    : scopeEntry,
                );
              }

              return entryValue;
            })
          : entry,
      )
    : section;

/**
 * Redacts a complete OTLP/HTTP JSON batch across `resourceSpans` (both `span` and `spanevent`
 * contexts, including `exception.message` and `exception.stacktrace`), `resourceLogs`, and
 * `resourceMetrics`. Returns `Option.none()` on malformed JSON so exporters fail closed.
 */
export const redactOtlpPayloadJson = (rawJson: string): Option.Option<string> => {
  const decoded = decodeJsonStringOption(rawJson);

  if (Option.isNone(decoded) || !isJsonObject(decoded.value)) {
    return Option.none();
  }

  const redacted = updateJsonObject(decoded.value, (key, value) => {
    if (key === "resourceSpans") {
      return redactOtlpSignalSection(value, "scopeSpans", "spans", redactOtlpSpan);
    }

    if (key === "resourceLogs") {
      return redactOtlpSignalSection(value, "scopeLogs", "logRecords", redactOtlpLogRecord);
    }

    if (key === "resourceMetrics") {
      return redactOtlpSignalSection(value, "scopeMetrics", "metrics", redactOtlpMetric);
    }

    return value;
  });

  return encodeJsonStringOption(redacted);
};

const redactStructuredLogJson = (rawJson: string): string => {
  const decoded = decodeJsonStringOption(rawJson);

  if (Option.isNone(decoded) || !isJsonObject(decoded.value)) {
    return redactTelemetryText(rawJson);
  }

  const redactedRecord = updateJsonObject(decoded.value, (key, value) => {
    if (key === "spans" && isJsonObject(value)) {
      const nextSpans = new Map<string, Schema.Json>();

      for (const [spanLabel, elapsed] of Object.entries(value)) {
        nextSpans.set(redactTelemetryText(spanLabel), redactTelemetryValue(elapsed));
      }

      return Object.fromEntries(nextSpans);
    }

    return redactTelemetryValue(value, key);
  });

  return Option.getOrElse(encodeJsonStringOption(redactedRecord), () =>
    redactTelemetryText(rawJson),
  );
};

/**
 * Redacting console logger that scrubs messages, formatted causes, log span labels, and
 * structured log annotations with the same deterministic rules applied to Axiom OTLP batches,
 * preventing raw secrets or PII from reaching container stdout logs on disk.
 */
export const redactingConsoleLogger: Logger.Logger<unknown, void> = Logger.make<unknown, void>(
  (options) => {
    const redactedLine = redactStructuredLogJson(Logger.formatJson.log(options));
    const consoleService = options.fiber.getRef(Console.Console);

    if (options.fiber.getRef(Logger.LogToStderr)) {
      consoleService.error(redactedLine);
    } else {
      consoleService.log(redactedLine);
    }
  },
);

/**
 * Replaces Effect's unredacted `Logger.defaultLogger` with `redactingConsoleLogger` while
 * preserving `Logger.tracerLogger` and any non-default loggers (such as test capture loggers).
 */
export const RedactingConsoleLoggerLayer: Layer.Layer<never> = Layer.effect(
  Logger.CurrentLoggers,
  Effect.map(Effect.service(Logger.CurrentLoggers), (currentLoggers) => {
    if (!currentLoggers.has(Logger.defaultLogger)) {
      return currentLoggers;
    }

    const next = new Set(currentLoggers);
    next.delete(Logger.defaultLogger);
    next.add(redactingConsoleLogger);

    return next;
  }),
);

const utf8Decoder = new TextDecoder();

const extractJsonBodyText = (body: HttpBody.HttpBody): Option.Option<string> => {
  if (body._tag === "Uint8Array") {
    return Option.some(body.text ?? utf8Decoder.decode(body.body));
  }

  return Option.none();
};

/**
 * Wraps an `HttpClient` so every outgoing OTLP/JSON batch is deterministically redacted before
 * leaving the process. Fails closed if a batch cannot be decoded or parsed as OTLP/JSON.
 */
export const makeRedactingOtlpHttpClient = (
  baseClient: HttpClient.HttpClient,
): HttpClient.HttpClient =>
  HttpClient.make(
    Effect.fn(function* (request) {
      const rawText = extractJsonBodyText(request.body);

      if (Option.isNone(rawText)) {
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            description: "OTLP export blocked (fail-closed): unsupported non-JSON body",
            request,
          }),
        });
      }

      const redactedJson = redactOtlpPayloadJson(rawText.value);

      if (Option.isNone(redactedJson)) {
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            description: "OTLP export blocked (fail-closed): malformed OTLP/JSON payload",
            request,
          }),
        });
      }

      const scrubbedRequest = HttpClientRequest.setBody(
        request,
        HttpBody.text(redactedJson.value, "application/json"),
      );

      return yield* baseClient.execute(scrubbedRequest);
    }),
  );

/**
 * Derives OTLP `service.version` from `PEAL_SERVER_IMAGE` (preferring an immutable `@sha256:`
 * digest, then an explicit `:tag`, then the trimmed value). Returns `undefined` when unset so
 * deployments never emit a hardcoded bogus version.
 */
export const resolveServiceVersion = (
  config: Pick<ServerConfigValues, "serverImage">,
): string | undefined => {
  if (Option.isNone(config.serverImage)) {
    return undefined;
  }

  const trimmed = config.serverImage.value.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  const atIndex = trimmed.indexOf("@");

  if (atIndex !== -1) {
    const digest = trimmed.slice(atIndex + 1).trim();

    if (digest.length > 0) {
      return digest;
    }
  }

  const lastSlash = trimmed.lastIndexOf("/");
  const tagColon = trimmed.indexOf(":", lastSlash + 1);

  if (tagColon !== -1) {
    const tag = trimmed.slice(tagColon + 1).trim();

    if (tag.length > 0) {
      return tag;
    }
  }

  return trimmed;
};

/**
 * Builds the EU Axiom OTLP layer (traces, logs, and metrics) from `ServerConfigValues`.
 * Returns a zero-network, zero-timer no-op flusher layer when Axiom env vars are unset so
 * self-hosted 2-container Docker Compose stays 100% zero-telemetry. Logs a single startup
 * warning when disabled under `NODE_ENV=production` so misconfigured cloud deploys are visible.
 *
 * Per Axiom's OTLP contract, traces and logs send `X-Axiom-Dataset`, while metrics sends
 * `X-Axiom-Metrics-Dataset`.
 */
export const makeObservabilityLayer = (
  config: ServerConfigValues,
): Layer.Layer<OtlpExporter.Flusher, never, PublicHttp> => {
  const resolved = resolveAxiomOtlpConfig(config);

  if (Option.isNone(resolved)) {
    if (config.nodeEnv.trim().toLowerCase() === "production") {
      const hasEndpoint = Option.isSome(config.axiomOtlpEndpoint);
      const hasToken = Option.isSome(config.axiomApiToken);
      let reason = "AXIOM_OTLP_ENDPOINT and AXIOM_API_TOKEN are unset";

      if (hasEndpoint && hasToken) {
        reason = "AXIOM_OTLP_ENDPOINT must be a valid https:// URL without embedded credentials";
      } else if (hasEndpoint !== hasToken) {
        reason = "only one of AXIOM_OTLP_ENDPOINT / AXIOM_API_TOKEN is set";
      }

      return Layer.effectDiscard(
        Effect.logWarning(
          `Observability telemetry disabled in production (${reason}); using no-op OTLP flusher.`,
        ),
      ).pipe(
        Layer.provideMerge(Layer.mergeAll(RedactingConsoleLoggerLayer, OtlpExporter.layerFlusher)),
      );
    }

    return Layer.mergeAll(RedactingConsoleLoggerLayer, OtlpExporter.layerFlusher);
  }

  const axiom = resolved.value;
  const authHeader = `Bearer ${Redacted.value(axiom.apiToken)}`;
  const serviceVersion = resolveServiceVersion(config);
  const resource = {
    attributes: {
      "deployment.environment": config.nodeEnv,
    },
    serviceName: "peal-server",
    ...(serviceVersion !== undefined ? { serviceVersion } : {}),
  };

  const redactingHttpLayer = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(PublicHttp, (publicHttp) => makeRedactingOtlpHttpClient(publicHttp.client)),
  );

  const exportLayer = Layer.mergeAll(
    OtlpTracer.layer({
      compression: "none",
      exportInterval: Duration.seconds(5),
      headers: {
        Authorization: authHeader,
        "X-Axiom-Dataset": axiom.tracesDataset,
      },
      resource,
      shutdownTimeout: Duration.seconds(3),
      url: `${axiom.baseUrl}/v1/traces`,
    }),
    OtlpLogger.layer({
      compression: "none",
      exportInterval: Duration.seconds(2),
      headers: {
        Authorization: authHeader,
        "X-Axiom-Dataset": axiom.logsDataset,
      },
      mergeWithExisting: true,
      resource,
      shutdownTimeout: Duration.seconds(3),
      url: `${axiom.baseUrl}/v1/logs`,
    }),
    OtlpMetrics.layer({
      compression: "none",
      exportInterval: Duration.seconds(15),
      headers: {
        Authorization: authHeader,
        "X-Axiom-Metrics-Dataset": axiom.metricsDataset,
      },
      resource,
      shutdownTimeout: Duration.seconds(3),
      temporality: "cumulative",
      url: `${axiom.baseUrl}/v1/metrics`,
    }),
  ).pipe(
    Layer.provide(OtlpSerialization.layerJson),
    Layer.provide(redactingHttpLayer),
    Layer.provide(RedactingConsoleLoggerLayer),
  );

  return exportLayer;
};

/**
 * Live observability layer reading optional EU Axiom OTLP configuration from `ServerConfig`
 * and routing all exports through SSRF-guarded `PublicHttp` with fail-closed redaction.
 */
export const ObservabilityLive: Layer.Layer<
  OtlpExporter.Flusher,
  never,
  ServerConfig | PublicHttp
> = Layer.unwrap(Effect.map(ServerConfig, makeObservabilityLayer));
