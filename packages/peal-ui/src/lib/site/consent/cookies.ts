import { DateTime, Effect } from "effect";
import { answerCookieName, consentDays } from "./answer";

// The cookies the consent notice and measurement write, apart from
// answer.ts so the script layouts load up front reads without writing.

/** A cookie's attributes for native `document.cookie` writes. */
export interface CookieAttributes {
  readonly domain?: string | undefined;
  /** Days from now; negative expires it at once. */
  readonly expires?: number;
  readonly path?: string;
  readonly sameSite?: "lax" | "strict" | "none";
  readonly secure?: boolean;
}

const decodePart = (part: string): string =>
  part.replaceAll(/(%[\da-f]{2})+/giu, decodeURIComponent);

const encodeName = (name: string): string =>
  encodeURIComponent(name)
    .replaceAll(/%(2[346B]|5E|60|7C)/gu, decodeURIComponent)
    .replaceAll(/[()]/gu, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

const encodeValue = (value: string): string =>
  encodeURIComponent(value).replaceAll(
    /%(2[346BF]|3[AC-F]|40|5[BDE]|60|7[BCD])/gu,
    decodeURIComponent,
  );

/** Read every decodable cookie from `document.cookie`, keyed by decoded name. */
export const readAllCookies = (): Readonly<Record<string, string>> => {
  const raw = document.cookie;

  if (raw === "") {
    return {};
  }

  const jar: Record<string, string> = {};

  for (const entry of raw.split("; ")) {
    const splitAt = entry.indexOf("=");

    if (splitAt <= 0) {
      continue;
    }

    const rawName = entry.slice(0, splitAt);
    let rawValue = entry.slice(splitAt + 1);

    if (rawValue.startsWith('"') && rawValue.endsWith('"')) {
      rawValue = rawValue.slice(1, -1);
    }

    try {
      const name = decodePart(rawName);
      const value = decodePart(rawValue);

      if (!(name in jar)) {
        jar[name] = value;
      }
    } catch {
      // Skip cookies whose percent-encoding cannot be decoded.
    }
  }

  return jar;
};

/** Read a single decodable cookie by name. */
export const readCookie = (name: string): string | undefined => readAllCookies()[name];

/** Write a cookie to `document.cookie` with optional attributes. */
export const writeCookie = (
  name: string,
  value: string,
  attributes: CookieAttributes = {},
  nowMs?: number,
): void => {
  const parts = [`${encodeName(name)}=${encodeValue(value)}`];

  if (attributes.expires !== undefined) {
    const base = nowMs === undefined ? Effect.runSync(DateTime.now) : DateTime.makeUnsafe(nowMs);
    const expiresAt = DateTime.add(base, { days: attributes.expires });

    parts.push(`expires=${DateTime.toDateUtc(expiresAt).toUTCString()}`);
  }

  if (attributes.path !== undefined) {
    parts.push(`path=${attributes.path}`);
  }

  if (attributes.domain !== undefined) {
    parts.push(`domain=${attributes.domain}`);
  }

  if (attributes.sameSite !== undefined) {
    parts.push(`sameSite=${attributes.sameSite}`);
  }

  if (attributes.secure === true) {
    parts.push("secure");
  }

  document.cookie = parts.join("; ");
};

/** Expire a cookie immediately on the given path/domain attributes. */
export const removeCookie = (
  name: string,
  attributes: CookieAttributes = {},
  nowMs?: number,
): void => {
  writeCookie(name, "", { ...attributes, expires: -1 }, nowMs);
};

/** A cookie to write: its name, value and attributes. */
export interface CookieWrite {
  readonly attributes: CookieAttributes;
  readonly name: string;
  readonly value: string;
}

/**
 * The answer cookie, `1.<a|r>.<day>`: 183 days, on the parent domain when
 * one is configured, `Secure` on https.
 */
export const answerCookie = (
  answer: "allowed" | "refused",
  today: number,
  domain: string | undefined,
  secure = true,
): CookieWrite => ({
  attributes: {
    domain,
    expires: consentDays,
    path: "/",
    sameSite: "lax",
    secure,
  },
  name: answerCookieName,
  value: `1.${answer === "allowed" ? "a" : "r"}.${String(today)}`,
});

/** A cookie expired at once, on the same domain it was set on. */
export const forgottenCookie = (
  name: string,
  domain: string | undefined,
  secure = true,
): CookieWrite => ({
  attributes: { domain, expires: -1, path: "/", sameSite: "lax", secure },
  name,
  value: "",
});

/**
 * The name PostHog's own copy of the answer goes by on the site, the docs
 * and the blog: not the SDK's default (`__ph_opt_in_out_<token>`), which
 * the web app's SDK, on the same project, would read on the parent domain
 * and take for its own answer.
 */
export const siteConsentCookieName = "peal_site_consent";

/**
 * The visitor a sign-up retired, which the server names after linking it
 * (or not, for a known address) and expiring its cookie: a page left open
 * still names it in memory, and saves it again with its next event, so a
 * page compares its visitor with this one before anything leaves.
 */
export const retiredVisitorCookieName = "peal_site_retired";

/** The cookie PostHog follows a visitor who allowed it in. */
export const visitorCookieName = (key: string): string => `ph_${key}_posthog`;

const ipAddress = /^(?:\d{1,3}\.){3}\d{1,3}$|^\[?[\da-f:]+\]?$/iu;

/**
 * Every domain a cookie of a page at `hostname` may have been set on: the
 * host itself (`undefined`, a host-only cookie) and each parent domain
 * but the top level, so a cookie is forgotten wherever the SDK set it,
 * whichever parent it picked.
 */
export const cookieDomainsOf = (hostname: string): readonly (string | undefined)[] => {
  if (ipAddress.test(hostname) || !hostname.includes(".")) {
    return [undefined];
  }

  const labels = hostname.split(".");

  return [undefined, ...labels.slice(0, -1).map((_, index) => labels.slice(index).join("."))];
};
