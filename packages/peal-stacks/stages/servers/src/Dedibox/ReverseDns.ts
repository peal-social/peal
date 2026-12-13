import * as Dedibox from "@distilled.cloud/scaleway/dedibox_v1";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

export interface ReverseDnsProps {
  /** The server the address belongs to, by the hosting company's id. */
  readonly serverId: number;
  readonly zone: string;
  /** The address, by the hosting company's id (`Server`'s `ipv4Id`). */
  readonly ipId: number;
  /** The host name the address answers a reverse lookup with. Its forward record must point back at the address. */
  readonly reverse: string;
}

export interface ReverseDnsAttributes {
  readonly serverId: number;
  readonly zone: string;
  readonly ipId: number;
  readonly reverse: string;
}

/**
 * The reverse DNS of a dedicated server's address, set by hand in the
 * hosting company's console today. Changing it neither reboots nor
 * reinstalls the server. Destroying the resource gives the address back
 * its default reverse, the hosting company's own name for it.
 *
 * @resource
 */
export interface ReverseDns extends Resource<
  "Peal.Dedibox.ReverseDns",
  ReverseDnsProps,
  ReverseDnsAttributes,
  never,
  Providers
> {}

export const ReverseDns = Resource<ReverseDns>("Peal.Dedibox.ReverseDns");

/** The address's reverse now, read from its server's interfaces; `undefined` if the server no longer has it. */
const observedReverse = (zone: string, serverId: number, ipId: number) =>
  Dedibox.getServer({ zone, server_id: serverId }).pipe(
    Effect.map((server) =>
      (server.interfaces ?? []).flatMap((card) => card.ips ?? []).find((ip) => ip.ip_id === ipId),
    ),
    Effect.map((ip) => (ip === undefined ? undefined : (ip.reverse ?? ""))),
  );

export const ReverseDnsProvider = () =>
  Provider.succeed(
    ReverseDns,
    ReverseDns.Provider.of({
      stables: ["serverId", "zone", "ipId"],
      diff: Effect.fn(function* ({ news, olds }) {
        if (!isResolved(news)) return undefined;
        if (news.serverId !== olds.serverId || news.zone !== olds.zone || news.ipId !== olds.ipId) {
          return { action: "replace" } as const;
        }
        return undefined;
      }),
      reconcile: Effect.fn(function* ({ news }) {
        const observed = yield* observedReverse(news.zone, news.serverId, news.ipId);
        if (observed === undefined) {
          return yield* Effect.die(
            new Error(`Server ${news.serverId} has no address ${news.ipId}.`),
          );
        }
        if (observed !== news.reverse) {
          yield* Dedibox.updateReverse({
            zone: news.zone,
            ip_id: news.ipId,
            reverse: news.reverse,
          });
        }

        return { serverId: news.serverId, zone: news.zone, ipId: news.ipId, reverse: news.reverse };
      }),
      delete: Effect.fn(function* ({ output }) {
        // An empty reverse is the hosting company's default name.
        yield* Dedibox.updateReverse({ zone: output.zone, ip_id: output.ipId, reverse: "" }).pipe(
          Effect.catchTag("ResourceNotFoundError", () => Effect.void),
        );
      }),
      list: () => Effect.succeed([]),
    }),
  );
