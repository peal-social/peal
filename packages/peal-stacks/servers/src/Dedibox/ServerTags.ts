import * as Dedibox from "@distilled.cloud/scaleway/dedibox_v1";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

export interface ServerTagsProps {
  /** The server, by the hosting company's id. */
  readonly serverId: number;
  readonly zone: string;
  /** The tags this stack puts on the server. Tags someone else put there are kept. */
  readonly tags: ReadonlyArray<string>;
}

export interface ServerTagsAttributes {
  readonly serverId: number;
  readonly zone: string;
  /** The tags this stack put on the server. */
  readonly tags: ReadonlyArray<string>;
}

/**
 * Tags on a dedicated server at the hosting company, the labels a person
 * sets in its console today. Changing them neither reboots nor reinstalls
 * the server. The resource owns the tags it declares and no others: a tag
 * someone added by hand stays, and destroying the resource removes only its
 * own.
 *
 * @resource
 */
export interface ServerTags extends Resource<
  "Peal.Dedibox.ServerTags",
  ServerTagsProps,
  ServerTagsAttributes,
  never,
  Providers
> {}

export const ServerTags = Resource<ServerTags>("Peal.Dedibox.ServerTags");

/**
 * The tag list to write: what is on the server now, without the tags this
 * resource declared before and no longer does, with the tags it declares.
 * Order is kept, so an unchanged list compares equal.
 */
export const desiredTags = (
  observed: ReadonlyArray<string>,
  previous: ReadonlyArray<string>,
  wanted: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const dropped = new Set(previous.filter((tag) => !wanted.includes(tag)));
  const kept = observed.filter((tag) => !dropped.has(tag));
  return [...kept, ...wanted.filter((tag) => !kept.includes(tag))];
};

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((tag, index) => tag === b[index]);

const observedTags = (zone: string, serverId: number) =>
  Dedibox.getServer({ zone, server_id: serverId }).pipe(Effect.map((server) => server.tags ?? []));

export const ServerTagsProvider = () =>
  Provider.succeed(
    ServerTags,
    ServerTags.Provider.of({
      stables: ["serverId", "zone"],
      diff: Effect.fn(function* ({ news, olds }) {
        if (!isResolved(news)) return undefined;
        // Another server is another resource.
        if (news.serverId !== olds.serverId || news.zone !== olds.zone)
          return { action: "replace" } as const;
        return undefined;
      }),
      reconcile: Effect.fn(function* ({ news, olds, output }) {
        // Observe: the server's tags now, whoever set them.
        const observed = yield* observedTags(news.zone, news.serverId);
        // What this resource put there before: its last output, else its last props.
        const previous = output?.tags ?? olds?.tags ?? [];
        const desired = desiredTags(observed, previous, news.tags);
        // Sync: write only when the list differs.
        if (!sameList(observed, desired)) {
          yield* Dedibox.updateServerTags({
            zone: news.zone,
            server_id: news.serverId,
            tags: [...desired],
          });
        }
        return { serverId: news.serverId, zone: news.zone, tags: [...news.tags] };
      }),
      delete: Effect.fn(function* ({ output }) {
        const observed = yield* observedTags(output.zone, output.serverId).pipe(
          Effect.catchTag("ResourceNotFoundError", () => Effect.succeed(undefined)),
        );
        if (observed === undefined) return;
        const remaining = desiredTags(observed, output.tags, []);
        if (!sameList(observed, remaining)) {
          yield* Dedibox.updateServerTags({
            zone: output.zone,
            server_id: output.serverId,
            tags: [...remaining],
          });
        }
      }),
      // Tags are not resources the account lists: nothing to enumerate.
      list: () => Effect.succeed([]),
    }),
  );
