import { lookup as dnsLookup } from "node:dns/promises";
import { connect as connectTcp } from "node:net";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { stripTrailingDots } from "../shared/ServerHelpers.ts";

export class SsrfBlockedError extends Schema.TaggedError<
  SsrfBlockedError,
  { readonly brand: unique symbol }
>()("SsrfBlockedError", {
  reason: Schema.String,
  url: Schema.String,
}) {}

export const OutboundDnsLookupPhase = Schema.Literals(["pre_flight", "post_flight", "redirect"]);
export type OutboundDnsLookupPhase = typeof OutboundDnsLookupPhase.Type;

export class OutboundDnsLookupError extends Schema.TaggedError<
  OutboundDnsLookupError,
  { readonly brand: unique symbol }
>()("OutboundDnsLookupError", {
  host: Schema.String,
  phase: Schema.optionalKey(OutboundDnsLookupPhase),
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

export class OutboundConnectError extends Schema.TaggedError<
  OutboundConnectError,
  { readonly brand: unique symbol }
>()("OutboundConnectError", {
  address: Schema.String,
  reason: Schema.String,
}) {}

/** Succeeds once a TCP connection to the address is accepted, and closes it without sending anything. */
export type OutboundAddressProbe = (
  address: string,
  port: number,
) => Effect.Effect<void, OutboundConnectError>;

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
  /** Optional replacement for the TCP probe of a host with several addresses, for deterministic tests. */
  readonly probeAddress?: OutboundAddressProbe;
  /** Request timeout in milliseconds (default 15_000 ms). */
  readonly timeoutMs?: number;
}

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

/** Lowers the response size limit of every client for the requests made while it is provided. */
export const OutboundByteLimit = Context.Reference<number>("Peal/OutboundByteLimit", {
  defaultValue: () => Number.POSITIVE_INFINITY,
});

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

  const [first, second, third, fourth] = octets;
  if (first === undefined || second === undefined || third === undefined || fourth === undefined) {
    return null;
  }

  return [first, second, third, fourth];
};

const isBlockedIpv4 = (octets: readonly [number, number, number, number]): string | null => {
  const [first, second] = octets;
  if (first === 0) {
    return "0.0.0.0/8 unspecified network";
  }

  if (first === 10) {
    return "10.0.0.0/8 private RFC1918 network";
  }

  if (first === 100 && second >= 64 && second <= 127) {
    return "100.64.0.0/10 shared CGNAT space";
  }

  if (first === 127) {
    return "127.0.0.0/8 loopback network";
  }

  if (first === 169 && second === 254) {
    return "169.254.0.0/16 link-local and cloud metadata range";
  }

  if (first === 172 && second >= 16 && second <= 31) {
    return "172.16.0.0/12 private RFC1918 network";
  }

  if (first === 192 && second === 0 && octets[2] === 0) {
    return "192.0.0.0/24 IETF protocol assignments";
  }

  if (first === 192 && second === 0 && octets[2] === 2) {
    return "192.0.2.0/24 documentation/test network";
  }

  if (first === 192 && second === 168) {
    return "192.168.0.0/16 private RFC1918 network";
  }

  if (first === 198 && (second === 18 || second === 19)) {
    return "198.18.0.0/15 benchmark private range";
  }

  if (first === 198 && second === 51 && octets[2] === 100) {
    return "198.51.100.0/24 documentation/test network";
  }

  if (first === 203 && second === 0 && octets[2] === 113) {
    return "203.0.113.0/24 documentation/test network";
  }

  if (first >= 224) {
    return "multicast or reserved IPv4 range";
  }

  return null;
};

const stripIpv6Brackets = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

/** The eight groups of an IPv6 address, or `null` when it is not one. */
export const parseIpv6Groups = (rawHost: string): readonly number[] | null => {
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

  if (halves.length === 1 && totalExplicit !== 8) {
    return null;
  }

  if (halves.length === 2 && totalExplicit > 7) {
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

const embeddedIpv4FromGroups = (
  hi: number,
  lo: number,
): readonly [number, number, number, number] => [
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

  // ::/96 deprecated IPv4-compatible IPv6 (includes :: and ::1)
  if (allLeadingZero) {
    if (g6 === 0 && (g7 === 0 || g7 === 1)) {
      return "IPv6 loopback or unspecified address";
    }

    return "::/96 deprecated IPv4-compatible IPv6 range";
  }

  // 100::/64 discard-only prefix (RFC 6666)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
    return "100::/64 IPv6 discard-only range";
  }

  // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfe80) {
    return "fe80::/10 IPv6 link-local range";
  }

  // fec0::/10 deprecated site-local (RFC 3879)
  if ((g0 & 0xffc0) === 0xfec0) {
    return "fec0::/10 deprecated IPv6 site-local range";
  }

  // fc00::/7 unique local private
  if ((g0 & 0xfe00) === 0xfc00) {
    return "fc00::/7 IPv6 unique local private range";
  }

  // ff00::/8 multicast
  if ((g0 & 0xff00) === 0xff00) {
    return "ff00::/8 IPv6 multicast range";
  }

  // 2001::/32 Teredo tunneling (RFC 4380 — obfuscated client IPv4 in ~g6:~g7)
  if (g0 === 0x2001 && g1 === 0) {
    const clientIpv4 = embeddedIpv4FromGroups(g6 ^ 0xffff, g7 ^ 0xffff);
    const reason = isBlockedIpv4(clientIpv4);

    return reason !== null ? `Teredo IPv6 (${reason})` : "2001::/32 Teredo tunneling IPv6 range";
  }

  // 2001:2::/48 benchmarking (RFC 5180)
  if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0) {
    return "2001:2::/48 IPv6 benchmarking range";
  }

  // 2001:db8::/32 documentation (RFC 3849)
  if (g0 === 0x2001 && g1 === 0x0db8) {
    return "2001:db8::/32 IPv6 documentation range";
  }

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const reason = isBlockedIpv4(embeddedIpv4FromGroups(g6, g7));
    if (reason !== null) {
      return `IPv4-mapped IPv6 (${reason})`;
    }
  }

  // ::ffff:0:0:0/96 IPv4-translated (SIIT)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    const reason = isBlockedIpv4(embeddedIpv4FromGroups(g6, g7));
    if (reason !== null) {
      return `IPv4-translated IPv6 (${reason})`;
    }
  }

  // 64:ff9b::/96 NAT64 well-known prefix & 64:ff9b:1::/48 local-use NAT64 (RFC 8215)
  if (g0 === 0x0064 && g1 === 0xff9b) {
    if (g2 === 0x0001) {
      return "64:ff9b:1::/48 local-use NAT64 IPv6 range";
    }

    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const reason = isBlockedIpv4(embeddedIpv4FromGroups(g6, g7));
      if (reason !== null) {
        return `NAT64 IPv6 (${reason})`;
      }
    }
  }

  // 2002::/16 6to4 prefix (embedded IPv4 in groups 1 and 2)
  if (g0 === 0x2002) {
    const reason = isBlockedIpv4(embeddedIpv4FromGroups(g1, g2));
    if (reason !== null) {
      return `6to4 IPv6 (${reason})`;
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

    const host = stripTrailingDots(parsed.hostname.toLowerCase());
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

    if (host.length === 0) {
      return Effect.fail(new SsrfBlockedError({ reason: "Empty hostname", url: rawUrl }));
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

      // Reject integer / octal / hex IP shorthand such as https://2130706433 or https://0x7f000001
      if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
        return Effect.fail(
          new SsrfBlockedError({ reason: `Ambiguous numeric IP host "${host}"`, url: rawUrl }),
        );
      }

      // Reject single-label non-IPv6 hostnames (e.g. internal Docker/Kubernetes service names).
      if (!host.includes(".") && !stripIpv6Brackets(host).includes(":")) {
        return Effect.fail(
          new SsrfBlockedError({
            reason: `Blocked single-label internal hostname "${host}"`,
            url: rawUrl,
          }),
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

/**
 * Checks a resolved IPv4 or IPv6 address string against every blocked private/reserved range.
 * Fails closed on malformed or empty addresses.
 */
export const checkResolvedIpAddress = (address: string): string | null => {
  const trimmed = address.trim();
  if (trimmed.length === 0) {
    return "Malformed empty resolved IP address";
  }

  const ipv4 = parseIpv4Octets(trimmed);
  if (ipv4 !== null) {
    return isBlockedIpv4(ipv4);
  }

  if (trimmed.includes(":")) {
    return isBlockedIpv6(trimmed);
  }

  return `Malformed resolved IP address "${trimmed}"`;
};

type OutboundResolutionOptions = Pick<
  OutboundUrlPolicy,
  "allowInsecureLocalhost" | "dnsResolver" | "resolveDns"
> & {
  readonly phase?: OutboundDnsLookupPhase;
};

interface OutboundTarget {
  /** The checked addresses to connect to, or `null` when the URL names an address itself or no lookup was asked for. */
  readonly addresses: readonly string[] | null;
  readonly url: URL;
}

const resolveOutboundTarget = (
  rawUrl: string,
  options?: OutboundResolutionOptions,
): Effect.Effect<OutboundTarget, SsrfBlockedError | OutboundDnsLookupError> =>
  Effect.gen(function* () {
    const parsed = yield* validateOutboundUrl(rawUrl, options);

    if (options?.allowInsecureLocalhost === true || options?.resolveDns === false) {
      return { addresses: null, url: parsed };
    }

    const host = stripTrailingDots(parsed.hostname.toLowerCase());
    if (parseIpv4Octets(host) !== null || stripIpv6Brackets(host).includes(":")) {
      return { addresses: null, url: parsed };
    }

    const phaseProp = options?.phase !== undefined ? { phase: options.phase } : {};
    const resolver =
      options?.dnsResolver ?? ((name: string) => dnsLookup(name, { all: true, verbatim: true }));
    const records = yield* Effect.tryPromise({
      catch: (error) =>
        new OutboundDnsLookupError({
          host,
          ...phaseProp,
          reason: `DNS lookup failed for "${host}": ${String(error)}`,
          url: rawUrl,
        }),
      try: () => resolver(host),
    });

    if (records.length === 0) {
      return yield* new OutboundDnsLookupError({
        host,
        ...phaseProp,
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

    return { addresses: records.map((record) => record.address.trim()), url: parsed };
  });

/**
 * Validates an outbound URL syntactically AND resolves its DNS records (when `resolveDns`
 * is enabled) to block DNS-rebinding bypasses such as `127.0.0.1.nip.io`.
 */
export const resolveAndValidateOutboundUrl = (
  rawUrl: string,
  options?: OutboundResolutionOptions,
): Effect.Effect<URL, SsrfBlockedError | OutboundDnsLookupError> =>
  Effect.map(resolveOutboundTarget(rawUrl, options), (target) => target.url);

export const probeTcpAddress: OutboundAddressProbe = (address, port) =>
  Effect.callback((resume) => {
    const socket = connectTcp({ host: address, port });
    socket.once("connect", () => {
      socket.destroy();
      resume(Effect.void);
    });
    // Stays registered, so an error that arrives after the socket is destroyed is not thrown.
    socket.on("error", (error) => {
      resume(Effect.fail(new OutboundConnectError({ address, reason: error.message })));
    });

    return Effect.sync(() => {
      socket.destroy();
    });
  });

/** How long one address may stay silent before the next one is tried beside it. */
const PROBE_STAGGER_MS = 250;

/** Most addresses probed for one request, so a DNS answer cannot open many connections at once. */
const MAX_PROBED_ADDRESSES = 8;

/** Alternates the two families. IPv4 comes first because containers often have no IPv6 route. */
const orderForProbing = (addresses: readonly string[]): readonly string[] => {
  const unique = [...new Set(addresses)];
  const ipv6 = unique.filter((address) => address.includes(":"));
  const ipv4 = unique.filter((address) => !address.includes(":"));
  const pairs = Array.from({ length: Math.max(ipv4.length, ipv6.length) }, (_, index) => [
    ...ipv4.slice(index, index + 1),
    ...ipv6.slice(index, index + 1),
  ]);

  return pairs.flat().slice(0, MAX_PROBED_ADDRESSES);
};

/**
 * Chooses which checked address to connect to: the first that accepts a TCP connection. An address
 * that drops packets gives no error, so waiting for it alone would use up the whole deadline. The
 * request itself is only ever sent once, to the address chosen here.
 */
const chooseReachableAddress = (
  addresses: readonly string[],
  port: number,
  probe: OutboundAddressProbe,
): Effect.Effect<string, OutboundConnectError> => {
  const [first, ...others] = orderForProbing(addresses);
  if (first === undefined) {
    return Effect.fail(new OutboundConnectError({ address: "", reason: "No address to try" }));
  }

  return others.length === 0
    ? Effect.succeed(first)
    : Effect.raceAll(
        [first, ...others].map((address, index) =>
          probe(address, port).pipe(
            Effect.as(address),
            Effect.delay(Duration.millis(index * PROBE_STAGGER_MS)),
          ),
        ),
      );
};

/**
 * Wraps `fetch` so it connects to an `address` already checked, and never looks the host name up
 * again: a DNS server that changes its answer cannot move the connection. The host name stays in
 * the `Host` header, in the TLS server name (SNI), and in the certificate check.
 */
const makePinnedFetch = (
  baseFetch: typeof globalThis.fetch,
  address: string,
): typeof globalThis.fetch => {
  const pinnedFetch = (
    input: string | URL | Request,
    init?: BunFetchRequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    headers.set("host", url.host);

    const pinnedInit: BunFetchRequestInit = {
      ...init,
      headers,
      tls: { serverName: stripTrailingDots(url.hostname) },
    };
    url.hostname = address.includes(":") ? `[${address}]` : address;

    return baseFetch(url, pinnedInit);
  };

  return Object.assign(pinnedFetch, { preconnect: baseFetch.preconnect });
};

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
  /** Execute an outbound request with a per-request policy override (e.g. larger media body cap). */
  readonly executeWithPolicy: (
    request: HttpClientRequest.HttpClientRequest,
    policy: OutboundUrlPolicy,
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

/**
 * Sends a request to an address a customer gave. The path or query of such an address can be the
 * credential, as for the webhooks of chat apps, so its trace names the host and nothing after it.
 */
export const tracedByHost = <E extends { readonly _tag: string }>(
  request: HttpClientRequest.HttpClientRequest,
  send: Effect.Effect<HttpClientResponse.HttpClientResponse, E>,
  attributes: Readonly<Record<string, string>> = {},
): Effect.Effect<HttpClientResponse.HttpClientResponse, E> =>
  send.pipe(
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    // The span ends with a result, because a failure would add its message, which has the address.
    Effect.result,
    Effect.tap((result) =>
      Effect.annotateCurrentSpan(
        Result.isSuccess(result)
          ? { "http.response.status_code": result.success.status }
          : { "error.type": result.failure._tag },
      ),
    ),
    Effect.withSpan(request.method, {
      attributes: {
        ...attributes,
        "http.request.method": request.method,
        "server.address": URL.parse(request.url)?.hostname ?? "",
      },
      kind: "client",
    }),
    Effect.flatMap(Effect.fromResult),
  );

const isNullBodyStatus = (status: number): boolean =>
  status === 204 || status === 205 || status === 304;

const buildWebResponseSafe = (
  request: HttpClientRequest.HttpClientRequest,
  body: Uint8Array<ArrayBuffer> | null,
  headers: Readonly<Record<string, string>>,
  status: number,
): Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError> => {
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    return Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          description: `Upstream returned out-of-range HTTP status ${String(status)}`,
          request,
        }),
      }),
    );
  }

  return Effect.try({
    catch: (error) =>
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          cause: error,
          description: `Failed to construct HTTP response for status ${String(status)}: ${String(error)}`,
          request,
        }),
      }),
    try: () =>
      HttpClientResponse.fromWeb(
        request,
        new Response(isNullBodyStatus(status) ? null : body, {
          headers,
          status,
        }),
      ),
  });
};

const readBoundedResponse = (
  request: HttpClientRequest.HttpClientRequest,
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
): Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError> =>
  Effect.gen(function* () {
    if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599) {
      return yield* new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          description: `Upstream returned out-of-range HTTP status ${String(response.status)}`,
          request,
        }),
      });
    }

    let totalBytes = 0;
    const chunks: Uint8Array[] = [];

    yield* Stream.runForEach(response.stream, (chunk) =>
      Effect.suspend(() => {
        totalBytes += chunk.byteLength;

        if (totalBytes > maxBytes) {
          return Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                description: `Response streamed ${String(totalBytes)} bytes, exceeding ${String(maxBytes)} byte limit`,
                request,
              }),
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

    return yield* buildWebResponseSafe(request, combined, headersInit, response.status);
  });

const refuseDeclaredLength = (
  request: HttpClientRequest.HttpClientRequest,
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
): Effect.Effect<void, HttpClientError.HttpClientError> => {
  const declaredLength = Number.parseInt(response.headers["content-length"] ?? "", 10);

  return Number.isFinite(declaredLength) && declaredLength > maxBytes
    ? Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            description: `Response declared ${String(declaredLength)} bytes, exceeding ${String(maxBytes)} byte limit`,
            request,
          }),
        }),
      )
    : Effect.void;
};

const buildGuardedClient = (
  base: HttpClient.HttpClient,
  policy: OutboundUrlPolicy,
): HttpClient.HttpClient => {
  const policyMaxBytes = policy.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = policy.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const scopedBase = HttpClient.withScope(base);

  const mapOutboundValidationError =
    (request: HttpClientRequest.HttpClientRequest, prefix: string) =>
    (error: SsrfBlockedError | OutboundDnsLookupError): HttpClientError.HttpClientError => {
      if (error._tag === "OutboundDnsLookupError") {
        return new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            cause: error,
            description: error.reason,
            request,
          }),
        });
      }

      return new HttpClientError.HttpClientError({
        reason: new HttpClientError.InvalidUrlError({
          cause: error,
          description: `${prefix}: ${error.reason}`,
          request,
        }),
      });
    };

  const executeAtCheckedAddress = Effect.fnUntraced(function* (
    request: HttpClientRequest.HttpClientRequest,
    target: Effect.Success<ReturnType<typeof resolveOutboundTarget>>,
  ) {
    if (target.addresses === null) {
      return yield* scopedBase.execute(request);
    }

    const address = yield* chooseReachableAddress(
      target.addresses,
      Number(target.url.port || "443"),
      policy.probeAddress ?? probeTcpAddress,
    ).pipe(
      Effect.mapError(
        (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              cause,
              description: `Could not connect to any address of "${target.url.hostname}": ${cause.reason}`,
              request,
            }),
          }),
      ),
    );
    const baseFetch = yield* FetchHttpClient.Fetch;

    return yield* scopedBase
      .execute(request)
      .pipe(Effect.provideService(FetchHttpClient.Fetch, makePinnedFetch(baseFetch, address)));
  });

  /** Refuses a redirect to an address that isn't public, so it cannot bypass the SSRF checks. */
  const refuseBlockedRedirect = Effect.fnUntraced(function* (
    request: HttpClientRequest.HttpClientRequest,
    response: HttpClientResponse.HttpClientResponse,
    requestedUrl: URL,
  ) {
    const location = response.headers["location"];
    if (response.status < 300 || response.status >= 400 || location === undefined) {
      return;
    }

    const resolvedLocation = yield* Effect.try({
      catch: () =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.InvalidUrlError({
            description: `SSRF blocked malformed redirect target: ${location}`,
            request,
          }),
        }),
      try: () => new URL(location, requestedUrl).toString(),
    });

    yield* resolveAndValidateOutboundUrl(resolvedLocation, {
      ...policy,
      phase: "redirect",
    }).pipe(Effect.mapError(mapOutboundValidationError(request, "SSRF blocked redirect target")));
  });

  return HttpClient.make(
    Effect.fn(function* (request) {
      const requestMaxBytes = yield* OutboundByteLimit;
      const maxBytes = Math.min(policyMaxBytes, requestMaxBytes);
      const executeAndRead = Effect.scoped(
        Effect.gen(function* () {
          // Bind a local HttpClient scope so interrupting on timeout, size cap, or DNS rebinding
          // immediately triggers FetchHttpClient's AbortController and tears down the socket.
          const target = yield* resolveOutboundTarget(request.url, {
            ...policy,
            phase: "pre_flight",
          }).pipe(Effect.mapError(mapOutboundValidationError(request, "SSRF blocked")));

          const response = yield* executeAtCheckedAddress(request, target);

          // The connection went to a checked address. Check the name once more, so a host whose
          // DNS answer turned private meanwhile gets no response body through either.
          if (policy.allowInsecureLocalhost !== true && policy.resolveDns !== false) {
            yield* resolveAndValidateOutboundUrl(request.url, {
              ...policy,
              phase: "post_flight",
            }).pipe(
              Effect.mapError(
                mapOutboundValidationError(request, "SSRF blocked (post-flight DNS check)"),
              ),
            );
          }

          yield* refuseBlockedRedirect(request, response, target.url);
          yield* refuseDeclaredLength(request, response, maxBytes);

          // Enforce streaming byte ceiling even when Content-Length is omitted or spoofed.
          if (request.method === "HEAD" || isNullBodyStatus(response.status)) {
            const headersInit: Record<string, string> = {};
            for (const [key, value] of Object.entries(response.headers)) {
              headersInit[key] = value;
            }

            return yield* buildWebResponseSafe(request, null, headersInit, response.status);
          }

          return yield* readBoundedResponse(request, response, maxBytes);
        }),
      );

      // Single unified deadline spanning DNS resolution, transport headers, and full body read
      // so slowloris responses cannot hang worker slots indefinitely.
      const maybeResponse = yield* executeAndRead.pipe(
        Effect.timeoutOption(Duration.millis(timeoutMs)),
      );

      if (maybeResponse._tag === "None") {
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({
            description: `Outbound request timed out after ${String(timeoutMs)}ms`,
            request,
          }),
        });
      }

      return maybeResponse.value;
    }),
  );
};

const TOO_LARGE_RESPONSE =
  /^Response (?:declared|streamed) (\d+) bytes, exceeding \d+ byte limit$/u;

/** Whether a guarded client refused a response because of its size. */
export const isResponseTooLarge = (error: HttpClientError.HttpClientError): boolean =>
  TOO_LARGE_RESPONSE.test(error.reason.description ?? "");

const mapSizeError = (
  error: HttpClientError.HttpClientError,
  url: string,
  maxBytes: number,
): HttpClientError.HttpClientError | OutboundResponseTooLargeError => {
  const description = error.reason.description ?? "";
  const match = TOO_LARGE_RESPONSE.exec(description);

  if (match !== null) {
    const receivedBytes = Number.parseInt(match[1] ?? "0", 10);

    return new OutboundResponseTooLargeError({
      maxBytes,
      receivedBytes: Number.isFinite(receivedBytes) ? receivedBytes : maxBytes + 1,
      url,
    });
  }

  return error;
};

const mapExecutionError = (
  error: HttpClientError.HttpClientError,
  url: string,
  maxBytes: number,
): HttpClientError.HttpClientError | OutboundResponseTooLargeError | SsrfBlockedError => {
  if (error.reason._tag === "InvalidUrlError" && Schema.is(SsrfBlockedError)(error.reason.cause)) {
    return error.reason.cause;
  }

  return mapSizeError(error, url, maxBytes);
};

const isPolicyEmpty = (policy: OutboundUrlPolicy): boolean =>
  policy.allowInsecureLocalhost === undefined &&
  policy.dnsResolver === undefined &&
  policy.maxBytes === undefined &&
  policy.probeAddress === undefined &&
  policy.resolveDns === undefined &&
  policy.timeoutMs === undefined;

const makePublicHttpService = (
  base: HttpClient.HttpClient,
  defaultPolicy: OutboundUrlPolicy = {},
): PublicHttpShape => {
  const guardedClient = buildGuardedClient(base, defaultPolicy);
  const defaultMaxBytes = defaultPolicy.maxBytes ?? DEFAULT_MAX_BYTES;

  const clientWithPolicy: PublicHttpShape["clientWithPolicy"] = (overridePolicy) =>
    isPolicyEmpty(overridePolicy)
      ? guardedClient
      : buildGuardedClient(base, { ...defaultPolicy, ...overridePolicy });

  const executeWithPolicy: PublicHttpShape["executeWithPolicy"] = Effect.fn(
    function* (request, overridePolicy) {
      const useDefault = isPolicyEmpty(overridePolicy);
      const maxBytes = useDefault ? defaultMaxBytes : (overridePolicy.maxBytes ?? defaultMaxBytes);
      const client = useDefault
        ? guardedClient
        : buildGuardedClient(base, { ...defaultPolicy, ...overridePolicy });

      return yield* client
        .execute(request)
        .pipe(Effect.mapError((error) => mapExecutionError(error, request.url, maxBytes)));
    },
  );

  const execute: PublicHttpShape["execute"] = (request) =>
    guardedClient
      .execute(request)
      .pipe(Effect.mapError((error) => mapExecutionError(error, request.url, defaultMaxBytes)));

  return {
    client: guardedClient,
    clientWithPolicy,
    execute,
    executeWithPolicy,
  };
};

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
  readonly body?: string | Uint8Array<ArrayBuffer>;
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
        const webResponse = new Response(
          isNullBodyStatus(reply.status) ? null : (reply.body ?? ""),
          {
            headers: reply.headers ?? { "content-type": "application/json" },
            status: reply.status,
          },
        );

        return HttpClientResponse.fromWeb(request, webResponse);
      }),
    );
    const service = makePublicHttpService(rawFake, {
      probeAddress: () => Effect.void,
      resolveDns: false,
      ...policy,
    });
    return Context.make(PublicHttp, service).pipe(
      Context.add(HttpClient.HttpClient, service.client),
    );
  });
