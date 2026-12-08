/**
 * Edge Cloudflare Worker for `/pulse/site/e/`: relays cookieless site, docs,
 * and blog PostHog events directly from Cloudflare's edge to PostHog EU with
 * zero Scaleway server or Tunnel dependency.
 *
 * Parity with `packages/peal-web/src/measurement/relay.ts` (`siteRouteOf`):
 * - Gated by `PEAL_POSTHOG_SITE === "on"` (`404` when off).
 * - Only accepts `POST /pulse/site/e/` (`404` other paths, `405` other methods).
 * - Caps request body at 256 KiB (declared `content-length` and streamed read → `413`).
 * - Strips cookies and all other request headers; forwards only `accept`,
 *   `content-type`, `user-agent`, and `x-forwarded-for` from `cf-connecting-ip`.
 * - Enforces a 10s upstream timeout (`504`), `redirect: "manual"`, `502` on
 *   upstream failure, and strips all response headers except `content-type`.
 */

export const defaultPostHogHost = "https://eu.i.posthog.com";
export const siteRelayPrefix = "/pulse/site";
export const maxSiteBodyBytes = 256 * 1024;
export const relayTimeoutMs = 10_000;

export interface SitePulseEnv {
  readonly PEAL_POSTHOG_SITE?: string;
  readonly PEAL_POSTHOG_HOST?: string;
}

export type FetchSend = (url: string, init: RequestInit) => Promise<Response>;

const forwardedHeaders = ["accept", "content-type", "user-agent"] as const;

const isValidIpv4 = (value: string): boolean => {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^(?:0|[1-9]\d{0,2})$/u.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
};

const isValidIpv6 = (value: string): boolean => {
  if (!value.includes(":") || value.length > 45) return false;
  // Reject triple colons or multiple `::` compressions.
  if (value.includes(":::") || value.split("::").length > 2) return false;
  return /^[0-9a-fA-F:.]+$/u.test(value);
};

export const isIpAddress = (value: string): boolean => isValidIpv4(value) || isValidIpv6(value);

const normalizeHost = (raw: string | undefined): string => {
  const candidate = raw?.trim();
  if (candidate === undefined || candidate === "") return defaultPostHogHost;
  try {
    const parsed = new URL(candidate);
    const isAllowed =
      (parsed.protocol === "https:" ||
        (parsed.protocol === "http:" &&
          (parsed.hostname === "localhost" ||
            parsed.hostname === "127.0.0.1" ||
            parsed.hostname === "[::1]"))) &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.search === "" &&
      parsed.hash === "";
    return isAllowed ? parsed.href.replace(/\/+$/u, "") : defaultPostHogHost;
  } catch {
    return defaultPostHogHost;
  }
};

const declaredContentLength = (request: Request): number | undefined => {
  const raw = request.headers.get("content-length");
  if (raw === null || !/^\d+$/u.test(raw.trim())) return undefined;
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

const tooLarge = Symbol("tooLarge");

const readBoundedBody = async (
  request: Request,
  limit: number,
): Promise<ArrayBuffer | typeof tooLarge> => {
  const reader = request.body?.getReader();
  if (reader === undefined) return new ArrayBuffer(0);

  const chunks: Array<Uint8Array> = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > limit) {
      await reader.cancel();
      return tooLarge;
    }
    chunks.push(value);
    total += value.byteLength;
  }

  const buffer = new ArrayBuffer(total);
  const view = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    view.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
};

export const handleSitePulse = async (
  request: Request,
  env: SitePulseEnv,
  send: FetchSend = fetch,
  timeoutMs: number = relayTimeoutMs,
): Promise<Response> => {
  if (env.PEAL_POSTHOG_SITE !== "on") {
    return new Response(null, { status: 404 });
  }

  const url = new URL(request.url);
  if (url.pathname !== `${siteRelayPrefix}/e/`) {
    return new Response(null, { status: 404 });
  }

  if (request.method !== "POST") {
    return new Response(null, { status: 405 });
  }

  const declared = declaredContentLength(request);
  if (declared !== undefined && declared > maxSiteBodyBytes) {
    return new Response(null, { status: 413 });
  }

  const body = await readBoundedBody(request, maxSiteBodyBytes);
  if (body === tooLarge) {
    return new Response(null, { status: 413 });
  }

  const headers = new Headers();
  for (const name of forwardedHeaders) {
    const value = request.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }

  const clientIp = request.headers.get("cf-connecting-ip")?.split(",")[0]?.trim();
  if (clientIp !== undefined && clientIp !== "" && isIpAddress(clientIp)) {
    headers.set("x-forwarded-for", clientIp);
  }

  const upstream = `${normalizeHost(env.PEAL_POSTHOG_HOST)}/e/${url.search}`;
  const signal = AbortSignal.timeout(timeoutMs);

  try {
    const reply = await send(upstream, {
      body,
      headers,
      method: "POST",
      redirect: "manual",
      signal,
    });
    const contentType = reply.headers.get("content-type");
    const responseBody = await reply.arrayBuffer();
    return new Response(responseBody, {
      status: reply.status,
      headers: contentType === null ? {} : { "content-type": contentType },
    });
  } catch {
    return new Response(null, { status: signal.aborted ? 504 : 502 });
  }
};

export default {
  fetch: (request: Request, env: SitePulseEnv): Promise<Response> => handleSitePulse(request, env),
};
