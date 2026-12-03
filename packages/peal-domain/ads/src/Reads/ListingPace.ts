import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ConnectionId } from "../AdAccount/Connection.id.ts";
import type { Network } from "../Network.ts";

/** How many listings of what a connection reaches one connection, and one workspace, may make in an hour. */
export const listingsPerConnectionHour = 10;
export const listingsPerWorkspaceHour = 30;

/**
 * Google Ads' daily operations, which every workspace of a server shares
 * (they count against the server's own Cloud project): how many listings
 * may spend in a day, for the server and for one workspace.
 */
export const operationsPerDay = 300;
export const operationsPerWorkspaceDay = 100;

/**
 * The pace of listings of what a connection reaches, which a member asks
 * for while picking accounts: counters, so a plain store, never events. The
 * old server kept them in one process's memory, which a pool of runners
 * cannot share: the server keeps them in Postgres (one row per counter and
 * window, upserted) beside its API rate limit, and keeps a listing five
 * minutes so a member paging through it does not list again.
 */
export class ListingPace extends Context.Service<
  ListingPace,
  {
    /** Take one listing for a connection, or answer when the next is allowed. */
    readonly take: (
      workspaceId: WorkspaceId,
      connectionId: ConnectionId,
      network: Network,
      now: Date,
    ) => Effect.Effect<
      { readonly _tag: "Taken" } | { readonly _tag: "Limited"; readonly until: Date }
    >;
  }
>()("Peal/Ads/ListingPace") {}

const hour = 3_600_000;
const day = 24 * hour;

/** The pace in one process's memory: for stories and the local entry. */
export const MemoryListingPace = Layer.sync(ListingPace, () => {
  const taken: Array<{
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly network: Network;
    readonly at: number;
  }> = [];
  return ListingPace.of({
    take: (workspaceId, connectionId, network, now) =>
      Effect.sync(() => {
        const at = now.getTime();
        const inHour = taken.filter((each) => at - each.at < hour);
        const inDay = taken.filter((each) => each.network === "google" && at - each.at < day);
        const limits: ReadonlyArray<
          readonly [boolean, ReadonlyArray<{ readonly at: number }>, number]
        > = [
          [true, inHour.filter((each) => each.connectionId === connectionId), hour],
          [true, inHour.filter((each) => each.workspaceId === workspaceId), hour],
          [network === "google", inDay, day],
          [network === "google", inDay.filter((each) => each.workspaceId === workspaceId), day],
        ];
        const caps = [
          listingsPerConnectionHour,
          listingsPerWorkspaceHour,
          operationsPerDay,
          operationsPerWorkspaceDay,
        ];
        for (const [index, [applies, counted, window]] of limits.entries()) {
          const first = counted[0];
          if (applies && first !== undefined && counted.length >= (caps[index] ?? 0)) {
            return {
              _tag: "Limited" as const,
              until: DateTime.toDate(DateTime.makeUnsafe(first.at + window)),
            };
          }
        }
        taken.push({ workspaceId, connectionId, network, at });
        return { _tag: "Taken" as const };
      }),
  });
});
