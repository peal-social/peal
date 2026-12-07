import * as WarehouseSavedQueries from "@distilled.cloud/posthog/warehouse_saved_queries";
import { deepEqual, isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

/**
 * A PostHog Data Warehouse saved HogQL view managed as code over
 * `@distilled.cloud/posthog/warehouse_saved_queries`.
 */
type WarehouseView = Resource<
  "PostHog.WarehouseView",
  {
    /** PostHog project ID (`project_id` path parameter). Changing it replaces the resource. */
    readonly projectId: number;
    /** Unique SQL view name referenced in HogQL queries (changing it replaces the view). */
    readonly name: string;
    readonly description?: string;
    /** Multi-line HogQL SELECT query defining this saved view. */
    readonly query: string;
    readonly syncFrequency?: "never" | "15min" | "30min" | "1hour" | "6hour" | "12hour" | "24hour";
  },
  {
    readonly projectId: number;
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly query: string;
    readonly syncFrequency: string | null;
  },
  never,
  Providers
>;
export const WarehouseView = Resource<WarehouseView>("PostHog.WarehouseView");

type WarehouseViewProps = WarehouseView["Props"];
type WarehouseViewAttributes = WarehouseView["Attributes"];

const toAttributes = (
  projectId: number,
  view: WarehouseSavedQueries.DataWarehouseSavedQueryOutput,
  fallback: WarehouseViewProps,
): WarehouseViewAttributes => ({
  projectId,
  id: view.id ?? "",
  name: view.name ?? fallback.name,
  description: view.description ?? fallback.description ?? "",
  query: view.query?.query ?? fallback.query,
  syncFrequency: view.sync_frequency ?? fallback.syncFrequency ?? null,
});

export const WarehouseViewProvider = () =>
  Provider.succeed(WarehouseView, {
    stables: ["projectId", "id", "name"],

    list: () => Effect.succeed([]),

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news) || output === undefined) return undefined;
      if (news.projectId !== output.projectId || news.name !== output.name) {
        return { action: "replace" } as const;
      }
      const desired = {
        description: news.description ?? "",
        query: news.query,
        syncFrequency: news.syncFrequency ?? null,
      };
      const current = {
        description: output.description,
        query: output.query,
        syncFrequency: output.syncFrequency,
      };
      return deepEqual(desired, current)
        ? ({ action: "noop" } as const)
        : ({ action: "update" } as const);
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (olds === undefined || output === undefined) return undefined;
      const found = yield* WarehouseSavedQueries.getWarehouseSavedQuery({
        project_id: String(olds.projectId),
        id: output.id,
      }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      if (found === undefined || found.deleted === true) return undefined;
      return toAttributes(olds.projectId, found, olds);
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const desired = {
        description: news.description ?? "",
        query: news.query,
        syncFrequency: news.syncFrequency ?? null,
      };
      const existing =
        output === undefined
          ? undefined
          : yield* WarehouseSavedQueries.getWarehouseSavedQuery({
              project_id: String(news.projectId),
              id: output.id,
            }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));

      if (existing === undefined || existing.deleted === true || existing.id === undefined) {
        const created = yield* WarehouseSavedQueries.createWarehouseSavedQuery({
          project_id: String(news.projectId),
          name: news.name,
          description: desired.description,
          query: { kind: "HogQLQuery", query: desired.query },
          ...(news.syncFrequency === undefined ? {} : { sync_frequency: news.syncFrequency }),
        });
        return toAttributes(news.projectId, created, news);
      }

      const observed = toAttributes(news.projectId, existing, news);
      const current = {
        description: observed.description,
        query: observed.query,
        syncFrequency: observed.syncFrequency,
      };
      if (deepEqual(desired, current)) return observed;
      const updated = yield* WarehouseSavedQueries.updateWarehouseSavedQueriesPartial({
        project_id: String(news.projectId),
        id: existing.id,
        description: desired.description,
        query: { kind: "HogQLQuery", query: desired.query },
        sync_frequency: desired.syncFrequency,
        soft_update: true,
      });
      return toAttributes(news.projectId, updated, news);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* WarehouseSavedQueries.warehouseSavedQueriesDestroy({
        project_id: String(output.projectId),
        id: output.id,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
