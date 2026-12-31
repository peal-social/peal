import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import type { TrustedProxyHeader } from "../config/ServerConfig.ts";

const ADDRESS_WITH_PORT = /^(?:\[(?<v6>[^\]]+)\]|(?<v4>[\d.]+))(?::\d+)?$/u;

/** An address without the port or brackets some proxies write around it. */
export const withoutPort = (address: string): string => {
  const { v4, v6 } = ADDRESS_WITH_PORT.exec(address)?.groups ?? {};

  return v6 ?? v4 ?? address;
};

const addressInHeader = (
  { headers }: HttpServerRequest.HttpServerRequest,
  trustedHeader: TrustedProxyHeader,
): string | undefined => {
  if (trustedHeader === "none") {
    return undefined;
  }

  // A proxy adds the address it saw at the end. What comes before it was sent by the visitor.
  const address = headers[trustedHeader]
    ?.split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .at(-1);

  return address === "" ? undefined : address;
};

/**
 * The address a request came from: what the trusted proxy says, or else the other end of the
 * connection. Headers of proxies that aren't trusted are never read.
 */
export const clientAddressOf = (
  request: HttpServerRequest.HttpServerRequest,
  trustedHeader: TrustedProxyHeader,
): Option.Option<string> =>
  Option.fromUndefinedOr(addressInHeader(request, trustedHeader)).pipe(
    Option.orElse(() => request.remoteAddress),
    Option.map(withoutPort),
  );
