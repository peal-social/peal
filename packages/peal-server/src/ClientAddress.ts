import { getIPFromHeader } from "@better-auth/core/utils/ip";
import * as Config from "effect/Config";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";

/** Where the client's address is read: the headers the edge sets, and the proxies it passes. */
export interface ClientAddressSettings {
  readonly ipAddressHeaders: ReadonlyArray<string>;
  readonly trustedProxies: ReadonlyArray<string>;
}

const listOf = (text: string) =>
  text
    .split(",")
    .map((each) => each.trim())
    .filter((each) => each !== "");

/**
 * `AUTH_IP_HEADERS` (`x-forwarded-for` by default) and `AUTH_TRUSTED_PROXIES`,
 * as sign-in's limits read them: for a route that counts by address
 * without the `Auth` service.
 */
export const clientAddressSettings: Config.Config<ClientAddressSettings> = Config.all({
  ipAddressHeaders: Config.String("AUTH_IP_HEADERS").pipe(
    Config.withDefault("x-forwarded-for"),
    Config.map(listOf),
  ),
  trustedProxies: Config.String("AUTH_TRUSTED_PROXIES").pipe(
    Config.withDefault(""),
    Config.map(listOf),
  ),
});

/**
 * The client's address as Better Auth reads it for its rate limits: from
 * the headers the edge sets (`AUTH_IP_HEADERS`), past the trusted proxies
 * (`AUTH_TRUSTED_PROXIES`). In full, IPv6 included. Null when no header
 * names one. Only the HTTP request's own headers are given here, never a
 * Domain-protocol message's, which the client writes.
 */
export const clientAddressOf = (
  headers: Headers.Headers,
  settings: ClientAddressSettings,
): string | null => {
  for (const name of settings.ipAddressHeaders) {
    const value = Headers.get(headers, name.toLowerCase());
    if (Option.isNone(value)) continue;
    const address = getIPFromHeader(value.value, {
      ipv6Subnet: 128,
      trustedProxies: [...settings.trustedProxies],
    });
    if (address !== null) return address;
  }
  return null;
};
