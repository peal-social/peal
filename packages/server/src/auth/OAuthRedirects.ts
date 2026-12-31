import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { checkResolvedIpAddress } from "../outbound/PublicHttp.ts";

const RedirectsSchema = Schema.Struct({
  post_logout_redirect_uris: Schema.optional(Schema.Array(Schema.String)),
  redirect_uris: Schema.optional(Schema.Array(Schema.String)),
});

const decodeRedirects = Schema.decodeUnknownOption(
  Schema.Struct({ ...RedirectsSchema.fields, update: Schema.optional(RedirectsSchema) }),
);

const IP_LITERAL = /^(?:\[.+\]|[\d.]+)$/u;
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "[::1]", "localhost"]);

const BLOCKED_INTERNAL_HOSTS: ReadonlySet<string> = new Set([
  "instance-data",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.goog",
  "metadata.google.internal",
]);

/** Whether an address sends people to a machine inside a private, link-local, or internal network. */
const isPrivateNetworkRedirect = (redirectUri: string): boolean => {
  const url = URL.parse(redirectUri);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return false;
  }

  const host = url.hostname.toLowerCase().replace(/\.+$/u, "");

  // Apps on the visitor's own computer listen on loopback, where RFC 8252 allows http.
  if (LOOPBACK_HOSTS.has(host)) {
    return false;
  }

  if (
    BLOCKED_INTERNAL_HOSTS.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    (!host.includes(".") && !host.startsWith("["))
  ) {
    return true;
  }

  return IP_LITERAL.test(host) && checkResolvedIpAddress(host.replace(/^\[|\]$/gu, "")) !== null;
};

/**
 * The first address in an app registration that points inside a private network. Better Auth itself
 * refuses script and data URLs, and plain http anywhere but on loopback.
 */
export const findPrivateNetworkRedirect = (
  body: Parameters<typeof decodeRedirects>[0],
): string | undefined => {
  const maybeRedirects = decodeRedirects(body);
  if (Option.isNone(maybeRedirects)) {
    return undefined;
  }

  const { update, ...registration } = maybeRedirects.value;

  return [registration, update]
    .flatMap((given) => [
      ...(given?.redirect_uris ?? []),
      ...(given?.post_logout_redirect_uris ?? []),
    ])
    .find(isPrivateNetworkRedirect);
};
