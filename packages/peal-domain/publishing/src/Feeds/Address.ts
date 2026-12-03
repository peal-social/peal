import * as Schema from "effect/Schema";

// From packages/peal-server/src/publishing/domain/feed-address.ts and
// shared/infrastructure/outbound-guard on main.

/** The longest address a feed keeps. */
export const maxAddressLength = 2048;

/**
 * Where a feed is read: an HTTPS address on the default port, without
 * credentials, whose host is not one of the server's own network as its
 * text says it (`addressProblem`). It may hold a token of the site's, so
 * it is the workspace's own: shown to its members only, never logged but
 * by its host (`hostOf`).
 */
export const FeedAddress = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxAddressLength),
);
export type FeedAddress = typeof FeedAddress.Type;

/** Why an address is not read, as the old server said it. */
export type AddressProblem = "malformed" | "notHttps" | "credentials" | "notPublic";

const octets = (host: string): ReadonlyArray<number> | undefined => {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/u.test(part))) return undefined;
  const numbers = parts.map(Number);
  return numbers.every((n) => n <= 255) ? numbers : undefined;
};

// Unspecified, "this network", private, shared, loopback, link-local,
// protocol assignments, benchmarking, multicast and reserved ranges.
const isPrivateV4 = ([a = 0, b = 0, c = 0]: ReadonlyArray<number>): boolean =>
  a === 0 ||
  a === 10 ||
  a === 127 ||
  (a === 100 && b >= 64 && b <= 127) ||
  (a === 169 && b === 254) ||
  (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) ||
  (a === 192 && b === 0 && c === 0) ||
  (a === 198 && (b === 18 || b === 19)) ||
  a >= 224;

// An IPv6 literal, as the URL parser writes it, compressed, in brackets.
const isPrivateV6 = (host: string): boolean => {
  const address = host.slice(1, -1).toLowerCase();
  if (address === "::" || address === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(address)?.[1];
  if (mapped !== undefined) return isPrivateV4(octets(mapped) ?? [0]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(address);
  if (mappedHex !== null) {
    const high = Number.parseInt(mappedHex[1] ?? "0", 16);
    const low = Number.parseInt(mappedHex[2] ?? "0", 16);
    return isPrivateV4([high >> 8, high & 255, low >> 8, low & 255]);
  }
  const first = Number.parseInt(address.split(":")[0] || "0", 16);
  // Unique local fc00::/7, link-local fe80::/10, multicast ff00::/8.
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
};

const localNames = [".localhost", ".local", ".internal", ".home.arpa"];

/**
 * Whether the host, as its text says it, is one of the server's own
 * network: a private, loopback, link-local or unique-local IP literal,
 * `localhost` or a name under a local suffix, or a single label that only
 * a local resolver answers. A public name that resolves to such an
 * address is the reader's to refuse, when it connects (`Reader`).
 */
export const isLocalHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  if (host.startsWith("[")) return isPrivateV6(host);
  const v4 = octets(host);
  if (v4 !== undefined) return isPrivateV4(v4);
  if (host === "localhost" || localNames.some((suffix) => host.endsWith(suffix))) return true;
  return !host.includes(".");
};

/** Why Peal does not read this address, or nothing when it may. */
export const addressProblem = (address: string): AddressProblem | undefined => {
  const url = URL.parse(address.trim());
  if (url === null || address.trim().length > maxAddressLength) return "malformed";
  if (url.protocol !== "https:" || url.port !== "") return "notHttps";
  if (url.username !== "" || url.password !== "") return "credentials";
  return isLocalHost(url.hostname) ? "notPublic" : undefined;
};

/** The address as a feed keeps it: as given, without spaces around it or its fragment. */
export const keptAddress = (address: string): FeedAddress => {
  const url = URL.parse(address.trim());
  if (url === null) return address.trim();
  url.hash = "";
  return url.href;
};

/** The host a feed is read from: all a log may say of its address. */
export const hostOf = (address: string): string => URL.parse(address)?.host ?? "";
