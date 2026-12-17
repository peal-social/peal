import { lookup as dnsLookup } from "node:dns/promises";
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
import * as Stream from "effect/Stream";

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
  /**
   * Perform live DNS resolution and verify all returned A/AAAA addresses are public
   * (prevents DNS-rebinding bypasses such as `127.0.0.1.nip.io`). Defaults to `true`
   * in `PublicHttpLive` and `false` in `PublicHttpFake`.
   */
  readonly resolveDns?: boolean;
  /** Optional custom DNS resolver override for deterministic tests. */
  readonly dnsResolver?: (
    hostname: string,
  ) => Promise<readonly { readonly address: string; readonly family: number }[]>;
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
  return a !== undefined && b !== undefined && c !== undefined && d !== undefined
    ? [a, b, c, d]
    : null;
};

type Ipv4Octets = readonly [number, number, number, number];

const BLOCKED_IPV4_RULES: readonly {
  readonly match: (o: Ipv4Octets) => boolean;
  readonly reason: string;
}[] = [
  { match: ([a]) => a === 0, reason: "0.0.0.0/8 unspecified network" },
  { match: ([a]) => a === 10, reason: "10.0.0.0/8 private RFC1918 network" },
  {
    match: ([a, b]) => a === 100 && b >= 64 && b <= 127,
    reason: "100.64.0.0/10 shared CGNAT space",
  },
  { match: ([a]) => a === 127, reason: "127.0.0.0/8 loopback network" },
  {
    match: ([a, b]) => a === 169 && b === 254,
    reason: "169.254.0.0/16 link-local and cloud metadata range",
  },
  {
    match: ([a, b]) => a === 172 && b >= 16 && b <= 31,
    reason: "172.16.0.0/12 private RFC1918 network",
  },
  {
    match: ([a, b, c]) => a === 192 && b === 0 && c === 0,
    reason: "192.0.0.0/24 IETF protocol assignments",
  },
  {
    match: ([a, b, c]) => a === 192 && b === 0 && c === 2,
    reason: "192.0.2.0/24 documentation/test network",
  },
  { match: ([a, b]) => a === 192 && b === 168, reason: "192.168.0.0/16 private RFC1918 network" },
  {
    match: ([a, b]) => a === 198 && (b === 18 || b === 19),
    reason: "198.18.0.0/15 benchmark private range",
  },
  {
    match: ([a, b, c]) => a === 198 && b === 51 && c === 100,
    reason: "198.51.100.0/24 documentation/test network",
  },
  {
    match: ([a, b, c]) => a === 203 && b === 0 && c === 113,
    reason: "203.0.113.0/24 documentation/test network",
  },
  { match: ([a]) => a >= 224, reason: "multicast or reserved IPv4 range" },
];

const isBlockedIpv4 = (octets: Ipv4Octets): string | null =>
  BLOCKED_IPV4_RULES.find((rule) => rule.match(octets))?.reason ?? null;

const stripIpv6Brackets = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

const parseIpv6Groups = (rawHost: string): readonly number[] | null => {
  const withoutZone = stripIpv6Brackets(rawHost).toLowerCase().split("%")[0] ?? "";
  if (!withoutZone.includes(":")) {
    return null;
  }

  // Handle embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254)
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(":");
  const tail = lastColon >= 0 ? normalized.slice(lastColon + 1) : "";

  if (tail.includes(".")) {
    const octets = parseIpv4Octets(tail);
    if (octets === null) {
      return null;
    }

    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) {
    return null;
  }

  const leftParts = (halves[0] ?? "").split(":").filter((part) => part.length > 0);
  const rightParts =
    halves.length === 2 ? (halves[1] ?? "").split(":").filter((part) => part.length > 0) : [];
  const totalExplicit = leftParts.length + rightParts.length;

  if ((halves.length === 1 && totalExplicit !== 8) || (halves.length === 2 && totalExplicit > 7)) {
    return null;
  }

  const zeroFill = halves.length === 2 ? 8 - totalExplicit : 0;
  const allParts = [...leftParts, ...Array.from({ length: zeroFill }, () => "0"), ...rightParts];
  const groups: number[] = [];

  for (const part of allParts) {
    if (!/^[0-9a-f]{1,4}$/u.test(part)) {
      return null;
    }
    groups.push(Number.parseInt(part, 16));
  }

  return groups.length === 8 ? groups : null;
};

const embeddedIpv4FromGroups = (hi: number, lo: number): Ipv4Octets => [
  (hi >> 8) & 0xff,
  hi & 0xff,
  (lo >> 8) & 0xff,
  lo & 0xff,
];

const isBlockedIpv6 = (rawHost: string): string | null => {
  const host = stripIpv6Brackets(rawHost).toLowerCase();
  if (!host.includes(":")) {
    return null;
  }

  const groups = parseIpv6Groups(host);
  if (groups === null) {
    return "Malformed IPv6 address";
  }

  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const allLeadingZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;

  if (allLeadingZero) {
    return g6 === 0 && (g7 === 0 || g7 === 1)
      ? "IPv6 loopback or unspecified address"
      : "::/96 deprecated IPv4-compatible IPv6 range";
  }

  const staticPrefixRules: readonly [boolean, string][] = [
    [g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0, "100::/64 IPv6 discard-only range"],
    [(g0 & 0xffc0) === 0xfe80, "fe80::/10 IPv6 link-local range"],
    [(g0 & 0xffc0) === 0xfec0, "fec0::/10 deprecated IPv6 site-local range"],
    [(g0 & 0xfe00) === 0xfc00, "fc00::/7 IPv6 unique local private range"],
    [(g0 & 0xff00) === 0xff00, "ff00::/8 IPv6 multicast range"],
    [g0 === 0x2001 && g1 === 0x0002 && g2 === 0, "2001:2::/48 IPv6 benchmarking range"],
    [g0 === 0x2001 && g1 === 0x0db8, "2001:db8::/32 IPv6 documentation range"],
    [g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001, "64:ff9b:1::/48 local-use NAT64 IPv6 range"],
  ];
  const staticHit = staticPrefixRules.find(([matched]) => matched);
  if (staticHit !== undefined) {
    return staticHit[1];
  }

  // 2001::/32 Teredo tunneling (RFC 4380 — obfuscated client IPv4 in ~g6:~g7)
  if (g0 === 0x2001 && g1 === 0) {
    const reason = isBlockedIpv4(embeddedIpv4FromGroups(g6 ^ 0xffff, g7 ^ 0xffff));
    return reason !== null ? `Teredo IPv6 (${reason})` : "2001::/32 Teredo tunneling IPv6 range";
  }

  const embeddedChecks: readonly [boolean, string, number, number][] = [
    [
      g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff,
      "IPv4-mapped IPv6",
      g6,
      g7,
    ],
    [
      g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0,
      "IPv4-translated IPv6",
      g6,
      g7,
    ],
    [
      g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0,
      "NAT64 IPv6",
      g6,
      g7,
    ],
    [g0 === 0x2002, "6to4 IPv6", g1, g2],
  ];
  for (const [matched, label, hi, lo] of embeddedChecks) {
    if (matched) {
      const reason = isBlockedIpv4(embeddedIpv4FromGroups(hi, lo));
      if (reason !== null) {
        return `${label} (${reason})`;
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

    const host = parsed.hostname.toLowerCase().replace(/\.+$/u, "");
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

      const ipReason = checkResolvedIpAddress(host);
      if (ipReason !== null) {
        return Effect.fail(new SsrfBlockedError({ reason: ipReason, url: rawUrl }));
      }
    }

    return Effect.succeed(parsed);
  });

/**
 * Checks a resolved IPv4 or IPv6 address string against every blocked private/reserved range.
 */
export const checkResolvedIpAddress = (address: string): string | null => {
  const ipv4 = parseIpv4Octets(address);
  return ipv4 !== null ? isBlockedIpv4(ipv4) : isBlockedIpv6(address);
};

/**
 * Validates an outbound URL syntactically AND resolves its DNS records (when `resolveDns`
 * is enabled) to block DNS-rebinding bypasses such as `127.0.0.1.nip.io`.
 */
export const resolveAndValidateOutboundUrl = (
  rawUrl: string,
  options?: Pick<OutboundUrlPolicy, "allowInsecureLocalhost" | "dnsResolver" | "resolveDns">,
): Effect.Effect<URL, SsrfBlockedError> =>
  Effect.gen(function* () {
    const parsed = yield* validateOutboundUrl(rawUrl, options);

    if (options?.allowInsecureLocalhost === true || options?.resolveDns === false) {
      return parsed;
    }

    const host = parsed.hostname.toLowerCase().replace(/\.+$/u, "");
    if (parseIpv4Octets(host) !== null || stripIpv6Brackets(host).includes(":")) {
      return parsed;
    }

    const resolver =
      options?.dnsResolver ?? ((name: string) => dnsLookup(name, { all: true, verbatim: true }));
    const records = yield* Effect.tryPromise({
      catch: (err) =>
        new SsrfBlockedError({
          reason: `DNS lookup failed for "${host}": ${String(err)}`,
          url: rawUrl,
        }),
      try: () => resolver(host),
    });

    if (records.length === 0) {
      return yield* new SsrfBlockedError({
        reason: `DNS lookup returned no addresses for "${host}"`,
        url: rawUrl,
      });
    }

    for (const record of records) {
      const blockedReason = checkResolvedIpAddress(record.address);
      if (blockedReason !== null) {
        return yield* new SsrfBlockedError({
          reason: `DNS resolved "${host}" to blocked address ${record.address} (${blockedReason})`,
          url: rawUrl,
        });
      }
    }

    return parsed;
  });

export interface PublicHttpShape {
  /** Underlying SSRF-guarded `HttpClient` ready to inject into `@distilled.cloud/*` SDK calls. */
  readonly client: HttpClient.HttpClient;
  /** Returns an SSRF-guarded `HttpClient` with custom `maxBytes` / `timeoutMs` (e.g. for large video downloads). */
  readonly clientWithPolicy: (policy: OutboundUrlPolicy) => HttpClient.HttpClient;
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

const readBoundedResponse = (
  request: HttpClientRequest.HttpClientRequest,
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
): Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  HttpClientError.HttpClientError | OutboundResponseTooLargeError
> =>
  Effect.gen(function* () {
    let totalBytes = 0;
    const chunks: Uint8Array[] = [];

    yield* Stream.runForEach(response.stream, (chunk) =>
      Effect.suspend(() => {
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          return Effect.fail(
            new OutboundResponseTooLargeError({
              maxBytes,
              receivedBytes: totalBytes,
              url: request.url,
            }),
          );
        }

        chunks.push(chunk);
        return Effect.void;
      }),
    );

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const headersInit: Record<string, string> = {};
    for (const [key, value] of Object.entries(response.headers)) {
      headersInit[key] = value;
    }

    return HttpClientResponse.fromWeb(
      request,
      new Response(combined, { headers: headersInit, status: response.status }),
    );
  });

/**
 * Single authoritative outbound execution path: performs ONE DNS/SSRF validation pass,
 * enforces timeout, validates manual redirect targets, and caps response body bytes.
 */
const executeGuarded = (
  base: HttpClient.HttpClient,
  policy: OutboundUrlPolicy,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  HttpClientError.HttpClientError | SsrfBlockedError | OutboundResponseTooLargeError
> =>
  Effect.gen(function* () {
    const maxBytes = policy.maxBytes ?? DEFAULT_MAX_BYTES;
    const timeoutMs = policy.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const checked = yield* resolveAndValidateOutboundUrl(request.url, policy);

    const response = yield* base.execute(request).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.flatMap((maybeResponse) =>
        maybeResponse._tag === "Some"
          ? Effect.succeed(maybeResponse.value)
          : Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  description: `Outbound request timed out after ${String(timeoutMs)}ms`,
                  request,
                }),
              }),
            ),
      ),
    );

    // Refuse redirects automatically so redirect targets cannot bypass SSRF checks.
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers["location"];
      if (location !== undefined) {
        const resolvedLocation = yield* Effect.try({
          catch: () =>
            new SsrfBlockedError({
              reason: `Malformed redirect target: ${location}`,
              url: request.url,
            }),
          try: () => new URL(location, checked).toString(),
        });

        yield* resolveAndValidateOutboundUrl(resolvedLocation, policy);
      }
    }

    const contentLengthHeader = response.headers["content-length"];
    if (contentLengthHeader !== undefined) {
      const declaredLength = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        return yield* new OutboundResponseTooLargeError({
          maxBytes,
          receivedBytes: declaredLength,
          url: request.url,
        });
      }
    }

    // Enforce streaming byte ceiling even when Content-Length is omitted or spoofed.
    if (request.method === "HEAD" || response.status === 204 || response.status === 304) {
      return response;
    }

    return yield* readBoundedResponse(request, response, maxBytes);
  });

const buildGuardedClient = (
  base: HttpClient.HttpClient,
  policy: OutboundUrlPolicy,
): HttpClient.HttpClient =>
  HttpClient.make((request) =>
    executeGuarded(base, policy, request).pipe(
      Effect.mapError((err) => {
        if (err._tag === "SsrfBlockedError") {
          return new HttpClientError.HttpClientError({
            reason: new HttpClientError.InvalidUrlError({
              cause: err,
              description: `SSRF blocked: ${err.reason}`,
              request,
            }),
          });
        }
        if (err._tag === "OutboundResponseTooLargeError") {
          return new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              cause: err,
              description: `Response received ${String(err.receivedBytes)} bytes, exceeding ${String(err.maxBytes)} byte limit`,
              request,
            }),
          });
        }
        return err;
      }),
    ),
  );

const makePublicHttpService = (
  base: HttpClient.HttpClient,
  defaultPolicy: OutboundUrlPolicy = {},
): PublicHttpShape => ({
  client: buildGuardedClient(base, defaultPolicy),
  clientWithPolicy: (overridePolicy) =>
    buildGuardedClient(base, { ...defaultPolicy, ...overridePolicy }),
  execute: (request) => executeGuarded(base, defaultPolicy, request),
});

/**
 * Live SSRF-guarded `PublicHttp` backed by `FetchHttpClient` with `redirect: "manual"`
 * and live DNS-rebinding verification enabled by default.
 */
export const PublicHttpLive = (
  policy: OutboundUrlPolicy = {},
): Layer.Layer<PublicHttp | HttpClient.HttpClient> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const baseClient = yield* HttpClient.HttpClient;
      const service = makePublicHttpService(baseClient, {
        resolveDns: true,
        ...policy,
      });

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
    const service = makePublicHttpService(rawFake, {
      resolveDns: false,
      ...policy,
    });
    return Context.make(PublicHttp, service).pipe(
      Context.add(HttpClient.HttpClient, service.client),
    );
  });
