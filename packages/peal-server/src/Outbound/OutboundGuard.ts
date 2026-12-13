import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { publicUrlConfig } from "../PublicUrl.ts";
import { OutboundRefused } from "./OutboundRefused.ts";
import { isPublicAddress, literalOf } from "./PublicAddress.ts";

/**
 * Where a checked request goes: the address it was checked against, which
 * the transport connects to, so a name that answers differently between
 * the check and the connection cannot lead elsewhere. The URL keeps its
 * host name, for the `Host` header and the TLS server name.
 */
export interface Destination {
  readonly url: URL;
  readonly address: string;
  readonly family: 4 | 6;
}

/** What the guard is built with. */
export interface GuardSettings {
  /** Hosts the operator lets Peal reach although they are not public, lower case. */
  readonly allowedHosts: ReadonlySet<string>;
  /** Peal's own origin (`PUBLIC_URL`): never a destination. */
  readonly ownOrigin: URL;
}

// A host name or an address as URL writes it, lowercase: no scheme, port,
// path or wildcard.
const hostPattern =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$|^\[[0-9a-f:.]+\]$/u;

const AllowedHosts = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Array(
      Schema.String.check(
        Schema.isPattern(hostPattern, {
          expected: "a host name, without a scheme, a port or a wildcard",
        }),
      ),
    ),
    SchemaTransformation.transform({
      decode: (value: string): ReadonlyArray<string> =>
        value
          .split(",")
          .map((host) => host.trim().toLowerCase())
          .filter((host) => host !== ""),
      encode: (hosts: ReadonlyArray<string>) => hosts.join(","),
    }),
  ),
);

/**
 * `PEAL_OUTBOUND_ALLOWED_HOSTS`: the hosts, by name or address, that a
 * self-hoster lets Peal reach although they are not public (a site on
 * their own network), comma-separated. Empty by default, and on Peal's own
 * service. Anything but host names stops the server. `PUBLIC_URL` is
 * Peal's own origin.
 */
export const guardSettings = Config.all({
  allowedHosts: Config.schema(AllowedHosts, "PEAL_OUTBOUND_ALLOWED_HOSTS").pipe(
    Config.withDefault<ReadonlyArray<string>>([]),
    Config.map((hosts): ReadonlySet<string> => new Set(hosts)),
  ),
  ownOrigin: publicUrlConfig.pipe(Config.map((url) => new URL(url))),
});

// A host as DNS and TLS read it, with its port: `peal.example.` names `peal.example`.
const bareHost = (url: URL): string =>
  `${url.hostname.replace(/\.+$/u, "").toLowerCase()}:${url.port}`;

/**
 * Checks an address someone chose (a webhook's receiver, a feed) before
 * Peal sends anything there, and says where to connect:
 *
 * - HTTPS on the default port only;
 * - never Peal's own origin, compared without a trailing dot;
 * - the host resolved, and every address it has public, an IPv4 address
 *   inside IPv6 judged as IPv4, unless the operator allows the host by
 *   name (`PEAL_OUTBOUND_ALLOWED_HOSTS`);
 * - the destination is the first address checked, which the transport
 *   connects to.
 *
 * Its spans are off: the address may hold a secret.
 */
export class OutboundGuard extends Context.Service<
  OutboundGuard,
  {
    readonly check: (url: URL) => Effect.Effect<Destination, OutboundRefused>;
  }
>()("Peal/Outbound/OutboundGuard") {}

const familyOf = (address: NetAddress.IpAddress): 4 | 6 =>
  NetAddress.isIpv6Address(address) ? 6 : 4;

/** The guard with the settings given, resolving names with `Dns`. */
export const outboundGuard = (settings: GuardSettings) =>
  Layer.effect(
    OutboundGuard,
    Effect.gen(function* () {
      const dns = yield* Dns.Dns;
      const own = bareHost(settings.ownOrigin);
      const refused = (url: URL, reason: OutboundRefused["reason"]) =>
        new OutboundRefused({ host: url.host, reason });

      const addressesOf = (
        url: URL,
      ): Effect.Effect<ReadonlyArray<NetAddress.IpAddress>, OutboundRefused> =>
        Option.match(literalOf(url.hostname), {
          onSome: (address) => Effect.succeed([address]),
          onNone: () =>
            dns
              .lookup(url.hostname.replace(/\.+$/u, ""))
              .pipe(
                Effect.mapError((failure) =>
                  refused(
                    url,
                    failure.reason === "NotFound" || failure.reason === "BadName"
                      ? "unknownHost"
                      : "lookupFailed",
                  ),
                ),
              ),
        });

      const check = (url: URL): Effect.Effect<Destination, OutboundRefused> =>
        Effect.gen(function* () {
          if (url.protocol !== "https:" || url.port !== "") return yield* refused(url, "notHttps");
          if (bareHost(url) === own) return yield* refused(url, "ownServer");
          const addresses = yield* addressesOf(url);
          const allowed = settings.allowedHosts.has(
            url.hostname.replace(/\.+$/u, "").toLowerCase(),
          );
          if (!allowed && !addresses.every(isPublicAddress))
            return yield* refused(url, "notPublic");
          const [first] = addresses;
          if (first === undefined) return yield* refused(url, "unknownHost");

          return { url, address: NetAddress.formatIp(first), family: familyOf(first) };
        }).pipe(Effect.withTracerEnabled(false));

      return OutboundGuard.of({ check });
    }),
  );

/** The guard from the server's settings. */
export const OutboundGuardLive = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* guardSettings;

    return outboundGuard(settings);
  }),
);
