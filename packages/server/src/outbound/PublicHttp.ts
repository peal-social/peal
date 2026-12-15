import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

export class SsrfBlockedError extends Schema.TaggedError<
  SsrfBlockedError,
  { readonly brand: unique symbol }
>()("SsrfBlockedError", {
  reason: Schema.String,
  url: Schema.String,
}) {}

export class OutboundResponseTooLargeError extends Schema.TaggedError<
  OutboundResponseTooLargeError,
  { readonly brand: unique symbol }
>()("OutboundResponseTooLargeError", {
  maxBytes: Schema.Int,
  receivedBytes: Schema.Int,
  url: Schema.String,
}) {}

export interface OutboundUrlPolicy {
  /** Only enabled in controlled local test harnesses against loopback fake servers. */
  readonly allowInsecureLocalhost?: boolean;
  /** Maximum response payload size in bytes (default 5 MiB). */
  readonly maxBytes?: number;
  /** Request timeout in milliseconds (default 15_000 ms). */
  readonly timeoutMs?: number;
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const parseIpv4Octets = (host: string): readonly [number, number, number, number] | null => {
  const parts = host.split(".");
  if (parts.length !== 4) {
    return null;
  }

  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }

    const value = Number.parseInt(part, 10);
    if (value < 0 || value > 255) {
      return null;
    }

    octets.push(value);
  }

  const [a, b, c, d] = octets;
  if (a === undefined || b === undefined || c === undefined || d === undefined) {
    return null;
  }

  return [a, b, c, d];
};

const isBlockedIpv4 = (octets: readonly [number, number, number, number]): string | null => {
  const [a, b] = octets;
  if (a === 0) {
    return "0.0.0.0/8 unspecified network";
  }

  if (a === 10) {
    return "10.0.0.0/8 private RFC1918 network";
  }

  if (a === 100 && b >= 64 && b <= 127) {
    return "100.64.0.0/10 shared CGNAT space";
  }

  if (a === 127) {
    return "127.0.0.0/8 loopback network";
  }

  if (a === 169 && b === 254) {
    return "169.254.0.0/16 link-local and cloud metadata range";
  }

  if (a === 172 && b >= 16 && b <= 31) {
    return "172.16.0.0/12 private RFC1918 network";
  }

  if (a === 192 && b === 168) {
    return "192.168.0.0/16 private RFC1918 network";
  }

  if (a >= 224) {
    return "multicast or reserved IPv4 range";
  }

  return null;
};

const stripIpv6Brackets = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

const isBlockedIpv6 = (rawHost: string): string | null => {
  const host = stripIpv6Brackets(rawHost).toLowerCase();
  if (!host.includes(":")) {
    return null;
  }

  if (host === "::" || host === "::1" || host === "0:0:0:0:0:0:0:1") {
    return "IPv6 loopback or unspecified address";
  }

  if (
    host.startsWith("fe8") ||
    host.startsWith("fe9") ||
    host.startsWith("fea") ||
    host.startsWith("feb")
  ) {
    return "fe80::/10 IPv6 link-local range";
  }

  if (host.startsWith("fc") || host.startsWith("fd")) {
    return "fc00::/7 IPv6 unique local private range";
  }

  if (host.startsWith("::ffff:")) {
    const mapped = host.slice("::ffff:".length);
    const octets = parseIpv4Octets(mapped);
    if (octets !== null) {
      const reason = isBlockedIpv4(octets);
      if (reason !== null) {
        return `IPv4-mapped IPv6 (${reason})`;
      }
    } else if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(mapped)) {
      // Hex-encoded IPv4-mapped IPv6 (e.g. `::ffff:7f00:1`, `::ffff:a9fe:a9fe`)
      const [hiHex, loHex] = mapped.split(":");
      if (hiHex !== undefined && loHex !== undefined) {
        const hi = Number.parseInt(hiHex, 16);
        const lo = Number.parseInt(loHex, 16);
        const octetsFromHex: readonly [number, number, number, number] = [
          (hi >> 8) & 0xff,
          hi & 0xff,
          (lo >> 8) & 0xff,
          lo & 0xff,
        ];
        const reason = isBlockedIpv4(octetsFromHex);
        if (reason !== null) {
          return `IPv4-mapped IPv6 (${reason})`;
        }
      }
    }
  }

  return null;
};

/**
 * Pure SSRF validator for every outbound URL (social APIs, ads APIs, webhooks, link previews).
 */
export const validateOutboundUrl = (
  rawUrl: string,
  options?: Pick<OutboundUrlPolicy, "allowInsecureLocalhost">,
): Effect.Effect<URL, SsrfBlockedError> =>
  Effect.suspend(() => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return Effect.fail(new SsrfBlockedError({ reason: "Malformed URL", url: rawUrl }));
    }

    if (parsed.username.length > 0 || parsed.password.length > 0) {
      return Effect.fail(
        new SsrfBlockedError({ reason: "Embedded URL credentials are forbidden", url: rawUrl }),
      );
    }

    const host = parsed.hostname.toLowerCase();
    const allowLocal = options?.allowInsecureLocalhost === true;

    if (parsed.protocol !== "https:") {
      if (
        !(
          allowLocal &&
          parsed.protocol === "http:" &&
          (host === "127.0.0.1" || host === "localhost")
        )
      ) {
        return Effect.fail(
          new SsrfBlockedError({
            reason: `Disallowed URL scheme "${parsed.protocol}" (only https: is allowed)`,
            url: rawUrl,
          }),
        );
      }

      return Effect.succeed(parsed);
    }

    if (!allowLocal) {
      if (
        BLOCKED_HOSTNAMES.has(host) ||
        host.endsWith(".localhost") ||
        host.endsWith(".local") ||
        host.endsWith(".internal")
      ) {
        return Effect.fail(
          new SsrfBlockedError({ reason: `Blocked internal hostname "${host}"`, url: rawUrl }),
        );
      }

      // Reject integer / octal / hex IP shorthand such as http://2130706433 or http://0x7f000001
      if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
        return Effect.fail(
          new SsrfBlockedError({ reason: `Ambiguous numeric IP host "${host}"`, url: rawUrl }),
        );
      }

      const ipv4 = parseIpv4Octets(host);
      if (ipv4 !== null) {
        const reason = isBlockedIpv4(ipv4);
        if (reason !== null) {
          return Effect.fail(new SsrfBlockedError({ reason, url: rawUrl }));
        }
      }

      const ipv6Reason = isBlockedIpv6(host);
      if (ipv6Reason !== null) {
        return Effect.fail(new SsrfBlockedError({ reason: ipv6Reason, url: rawUrl }));
      }
    }

    return Effect.succeed(parsed);
  });

export interface PublicHttpShape {
  /** Underlying SSRF-guarded `HttpClient` ready to inject into `@distilled.cloud/*` SDK calls. */
  readonly client: HttpClient.HttpClient;
  /** Execute an outbound request enforcing SSRF host policy, manual redirects, timeout, and response size cap. */
  readonly execute: (
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<
    HttpClientResponse.HttpClientResponse,
    HttpClientError.HttpClientError | SsrfBlockedError | OutboundResponseTooLargeError
  >;
}

/**
 * Single-executor SSRF-guarded outbound HTTP boundary.
 * Only `packages/server/src/outbound/**` may import `effect/http/FetchHttpClient`.
 */
export class PublicHttp extends Context.Service<PublicHttp, PublicHttpShape>()("Peal/PublicHttp") {}

const buildGuardedClient = (
  base: HttpClient.HttpClient,
  policy: OutboundUrlPolicy,
): HttpClient.HttpClient => {
  const maxBytes = policy.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = policy.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return HttpClient.make(
    Effect.fn(function* (request) {
      const checked = yield* validateOutboundUrl(request.url, policy).pipe(
        Effect.mapError(
          (err) =>
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.InvalidUrlError({
                cause: err,
                description: `SSRF blocked: ${err.reason}`,
                request,
              }),
            }),
        ),
      );

      const response = yield* base.execute(request).pipe(
        Effect.timeoutOption(Duration.millis(timeoutMs)),
        Effect.flatMap((maybeResponse) => {
          if (maybeResponse._tag === "None") {
            return Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  description: `Outbound request timed out after ${String(timeoutMs)}ms`,
                  request,
                }),
              }),
            );
          }

          return Effect.succeed(maybeResponse.value);
        }),
      );

      // Refuse redirects automatically so redirect targets cannot bypass SSRF checks.
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers["location"];
        if (location !== undefined) {
          const resolvedLocation = new URL(location, checked).toString();
          yield* validateOutboundUrl(resolvedLocation, policy).pipe(
            Effect.mapError(
              (err) =>
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.InvalidUrlError({
                    cause: err,
                    description: `SSRF blocked redirect target: ${err.reason}`,
                    request,
                  }),
                }),
            ),
          );
        }
      }

      const contentLengthHeader = response.headers["content-length"];
      if (contentLengthHeader !== undefined) {
        const declaredLength = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              description: `Response declared ${String(declaredLength)} bytes, exceeding ${String(maxBytes)} byte limit`,
              request,
            }),
          });
        }
      }

      return response;
    }),
  );
};

const makePublicHttpService = (
  base: HttpClient.HttpClient,
  policy: OutboundUrlPolicy = {},
): PublicHttpShape => {
  const maxBytes = policy.maxBytes ?? DEFAULT_MAX_BYTES;
  const guardedClient = buildGuardedClient(base, policy);

  const execute: PublicHttpShape["execute"] = Effect.fn(function* (request) {
    yield* validateOutboundUrl(request.url, policy);
    const response = yield* guardedClient.execute(request);
    const contentLengthHeader = response.headers["content-length"];
    if (contentLengthHeader !== undefined) {
      const receivedBytes = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(receivedBytes) && receivedBytes > maxBytes) {
        return yield* new OutboundResponseTooLargeError({
          maxBytes,
          receivedBytes,
          url: request.url,
        });
      }
    }

    return response;
  });

  return {
    client: guardedClient,
    execute,
  };
};

/**
 * Live SSRF-guarded `PublicHttp` backed by `FetchHttpClient` with `redirect: "manual"`.
 */
export const PublicHttpLive = (
  policy: OutboundUrlPolicy = {},
): Layer.Layer<PublicHttp | HttpClient.HttpClient> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const baseClient = yield* HttpClient.HttpClient;
      const service = makePublicHttpService(baseClient, policy);

      return Context.make(PublicHttp, service).pipe(
        Context.add(HttpClient.HttpClient, service.client),
      );
    }),
  ).pipe(
    Layer.provide(
      FetchHttpClient.layer.pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
      ),
    ),
  );

export interface FakeHttpExchange {
  readonly method: string;
  readonly url: string;
}

export interface FakeHttpReply {
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly status: number;
}

/**
 * Deterministic in-memory `PublicHttp` + `HttpClient` layer for tests (still runs SSRF policy!).
 */
export const PublicHttpFake = (
  handler: (
    request: HttpClientRequest.HttpClientRequest,
  ) => FakeHttpReply | Effect.Effect<FakeHttpReply, HttpClientError.HttpClientError>,
  policy: OutboundUrlPolicy = {},
): Layer.Layer<PublicHttp | HttpClient.HttpClient> =>
  Layer.syncContext(() => {
    const rawFake = HttpClient.make(
      Effect.fn(function* (request) {
        const result = handler(request);
        const reply = Effect.isEffect(result) ? yield* result : result;
        const webResponse = new Response(reply.body ?? "", {
          headers: reply.headers ?? { "content-type": "application/json" },
          status: reply.status,
        });

        return HttpClientResponse.fromWeb(request, webResponse);
      }),
    );
    const service = makePublicHttpService(rawFake, policy);
    return Context.make(PublicHttp, service).pipe(
      Context.add(HttpClient.HttpClient, service.client),
    );
  });
