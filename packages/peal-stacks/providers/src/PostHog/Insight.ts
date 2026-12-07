import * as Insights from "@distilled.cloud/posthog/insights";
import { deepEqual, isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

/**
 * A PostHog HogQL insight managed as code over `@distilled.cloud/posthog/insights`,
 * optionally pinned to one or more `PostHog.Dashboard` resources. Deleting the
 * resource soft-deletes the insight in PostHog (`deleted: true`).
 */
type Insight = Resource<
  "PostHog.Insight",
  {
    /** PostHog project ID (`project_id` path parameter). Changing it replaces the resource. */
    readonly projectId: number;
    readonly name: string;
    readonly description?: string;
    /** HogQL SQL query rendered via a `DataVisualizationNode` insight. */
    readonly hogql: string;
    /** PostHog chart display type (e.g., `ActionsTable`, `ActionsLineGraph`, `BoldNumber`). */
    readonly display?: string;
    /** Numeric PostHog dashboard IDs where this insight appears. */
    readonly dashboards?: ReadonlyArray<number>;
    readonly tags?: ReadonlyArray<string>;
  },
  {
    readonly projectId: number;
    readonly id: number;
    readonly shortId: string;
    readonly name: string;
    readonly description: string;
    readonly hogql: string;
    readonly display: string;
    readonly dashboards: ReadonlyArray<number>;
    readonly tags: ReadonlyArray<string>;
  },
  never,
  Providers
>;
export const Insight = Resource<Insight>("PostHog.Insight");

type InsightProps = Insight["Props"];
type InsightAttributes = Insight["Attributes"];

const toQuery = (hogql: string, display: string): Insights.DataVisualizationNode => ({
  kind: "DataVisualizationNode",
  display,
  source: {
    kind: "HogQLQuery",
    query: hogql,
  },
});

const extractHogql = (
  query: Insights.InsightQuerySchema | null | undefined,
): string | undefined => {
  if (query === null || query === undefined) return undefined;
  if ("source" in query && query.source !== undefined && "query" in query.source) {
    const raw = (query.source as { readonly query?: unknown }).query;
    return typeof raw === "string" ? raw : undefined;
  }
  return undefined;
};

const extractDisplay = (
  query: Insights.InsightQuerySchema | null | undefined,
): string | undefined => {
  if (query === null || query === undefined) return undefined;
  if ("display" in query && typeof query.display === "string") return query.display;
  return undefined;
};

const toAttributes = (
  projectId: number,
  insight: Insights.InsightOutput,
  fallback: InsightProps,
): InsightAttributes => ({
  projectId,
  id: insight.id ?? 0,
  shortId: insight.short_id ?? "",
  name: insight.name ?? fallback.name,
  description: insight.description ?? fallback.description ?? "",
  hogql: extractHogql(insight.query) ?? fallback.hogql,
  display: extractDisplay(insight.query) ?? fallback.display ?? "ActionsTable",
  dashboards:
    insight.dashboard_tiles
      ?.filter((tile) => tile.deleted !== true && typeof tile.dashboard_id === "number")
      .map((tile) => tile.dashboard_id as number) ??
    insight.dashboards ??
    fallback.dashboards ??
    [],
  tags: (insight.tags ?? fallback.tags ?? []).filter((t): t is string => typeof t === "string"),
});

export const InsightProvider = () =>
  Provider.succeed(Insight, {
    stables: ["projectId", "id", "shortId"],

    list: () => Effect.succeed([]),

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news) || output === undefined) return undefined;
      if (news.projectId !== output.projectId) {
        return { action: "replace" } as const;
      }
      const display = news.display ?? "ActionsTable";
      const desired = {
        name: news.name,
        description: news.description ?? "",
        hogql: news.hogql,
        display,
        dashboards: [...(news.dashboards ?? [])],
        tags: [...(news.tags ?? [])],
      };
      const current = {
        name: output.name,
        description: output.description,
        hogql: output.hogql,
        display: output.display,
        dashboards: [...output.dashboards],
        tags: [...output.tags],
      };
      return deepEqual(desired, current)
        ? ({ action: "noop" } as const)
        : ({ action: "update" } as const);
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (olds === undefined || output === undefined) return undefined;
      const found = yield* Insights.getInsight({
        project_id: String(olds.projectId),
        id: String(output.id),
        include_dashboards: true,
      }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      if (found === undefined || found.deleted === true) return undefined;
      return toAttributes(olds.projectId, found, olds);
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const display = news.display ?? "ActionsTable";
      const desired = {
        name: news.name,
        description: news.description ?? "",
        hogql: news.hogql,
        display,
        dashboards: [...(news.dashboards ?? [])],
        tags: [...(news.tags ?? [])],
      };
      const existing =
        output === undefined
          ? undefined
          : yield* Insights.getInsight({
              project_id: String(news.projectId),
              id: String(output.id),
              include_dashboards: true,
            }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));

      if (existing === undefined || existing.deleted === true || existing.id === undefined) {
        const created = yield* Insights.createInsight({
          project_id: String(news.projectId),
          name: desired.name,
          description: desired.description,
          query: toQuery(desired.hogql, desired.display),
          dashboards: desired.dashboards,
          tags: desired.tags,
          include_dashboards: true,
        });
        return toAttributes(news.projectId, created, news);
      }

      const observed = toAttributes(news.projectId, existing, news);
      const current = {
        name: observed.name,
        description: observed.description,
        hogql: observed.hogql,
        display: observed.display,
        dashboards: [...observed.dashboards],
        tags: [...observed.tags],
      };
      if (deepEqual(desired, current)) return observed;
      const updated = yield* Insights.updateInsightsPartial({
        project_id: String(news.projectId),
        id: String(existing.id),
        name: desired.name,
        description: desired.description,
        query: toQuery(desired.hogql, desired.display),
        dashboards: desired.dashboards,
        tags: desired.tags,
        include_dashboards: true,
      });
      return toAttributes(news.projectId, updated, news);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Insights.updateInsightsPartial({
        project_id: String(output.projectId),
        id: String(output.id),
        deleted: true,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
