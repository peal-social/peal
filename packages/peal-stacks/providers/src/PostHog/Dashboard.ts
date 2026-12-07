import * as Dashboards from "@distilled.cloud/posthog/dashboards";
import { deepEqual, isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

/**
 * A PostHog dashboard managed as code over `@distilled.cloud/posthog/dashboards`.
 * Deleting the resource soft-deletes the dashboard in PostHog (`deleted: true`).
 */
type Dashboard = Resource<
  "PostHog.Dashboard",
  {
    /** PostHog project ID (`project_id` path parameter). Changing it replaces the resource. */
    readonly projectId: number;
    readonly name: string;
    readonly description?: string;
    readonly pinned?: boolean;
    readonly tags?: ReadonlyArray<string>;
  },
  {
    readonly projectId: number;
    readonly id: number;
    readonly name: string;
    readonly description: string;
    readonly pinned: boolean;
    readonly tags: ReadonlyArray<string>;
  },
  never,
  Providers
>;
export const Dashboard = Resource<Dashboard>("PostHog.Dashboard");

type DashboardProps = Dashboard["Props"];
type DashboardAttributes = Dashboard["Attributes"];

const toAttributes = (
  projectId: number,
  dashboard: Dashboards.DashboardOutput,
  fallback: DashboardProps,
): DashboardAttributes => ({
  projectId,
  id: dashboard.id ?? 0,
  name: dashboard.name ?? fallback.name,
  description: dashboard.description ?? fallback.description ?? "",
  pinned: dashboard.pinned ?? fallback.pinned ?? false,
  tags: (dashboard.tags ?? fallback.tags ?? []).filter((t): t is string => typeof t === "string"),
});

export const DashboardProvider = () =>
  Provider.succeed(Dashboard, {
    stables: ["projectId", "id"],

    list: () => Effect.succeed([]),

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news) || output === undefined) return undefined;
      if (news.projectId !== output.projectId) {
        return { action: "replace" } as const;
      }
      const desired = {
        name: news.name,
        description: news.description ?? "",
        pinned: news.pinned ?? false,
        tags: [...(news.tags ?? [])],
      };
      const current = {
        name: output.name,
        description: output.description,
        pinned: output.pinned,
        tags: [...output.tags],
      };
      return deepEqual(desired, current)
        ? ({ action: "noop" } as const)
        : ({ action: "update" } as const);
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (olds === undefined || output === undefined) return undefined;
      const found = yield* Dashboards.getDashboard({
        project_id: String(olds.projectId),
        id: output.id,
      }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      if (found === undefined || found.deleted === true) return undefined;
      return toAttributes(olds.projectId, found, olds);
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const desired = {
        name: news.name,
        description: news.description ?? "",
        pinned: news.pinned ?? false,
        tags: [...(news.tags ?? [])],
      };
      const existing =
        output === undefined
          ? undefined
          : yield* Dashboards.getDashboard({
              project_id: String(news.projectId),
              id: output.id,
            }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));

      if (existing === undefined || existing.deleted === true || existing.id === undefined) {
        const created = yield* Dashboards.createDashboard({
          project_id: String(news.projectId),
          ...desired,
        });
        return toAttributes(news.projectId, created, news);
      }

      const observed = toAttributes(news.projectId, existing, news);
      const current = {
        name: observed.name,
        description: observed.description,
        pinned: observed.pinned,
        tags: [...observed.tags],
      };
      if (deepEqual(desired, current)) return observed;
      const updated = yield* Dashboards.updateDashboardsPartial({
        project_id: String(news.projectId),
        id: existing.id,
        ...desired,
      });
      return toAttributes(news.projectId, updated, news);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Dashboards.dashboardsDestroy({
        project_id: String(output.projectId),
        id: output.id,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
