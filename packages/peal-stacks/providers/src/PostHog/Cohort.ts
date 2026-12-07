import * as Cohorts from "@distilled.cloud/posthog/cohorts";
import { deepEqual, isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

/**
 * A PostHog cohort managed as code over `@distilled.cloud/posthog/cohorts`
 * (for example, internal/staff traffic exclusion filters). Deleting the
 * resource soft-deletes the cohort in PostHog (`deleted: true`).
 */
type Cohort = Resource<
  "PostHog.Cohort",
  {
    /** PostHog project ID (`project_id` path parameter). Changing it replaces the resource. */
    readonly projectId: number;
    readonly name: string;
    readonly description?: string;
    readonly filters?: Cohorts.CohortFilters;
    readonly isStatic?: boolean;
  },
  {
    readonly projectId: number;
    readonly id: number;
    readonly name: string;
    readonly description: string;
    readonly filters: Cohorts.CohortFilters | null;
    readonly isStatic: boolean;
  },
  never,
  Providers
>;
export const Cohort = Resource<Cohort>("PostHog.Cohort");

type CohortProps = Cohort["Props"];
type CohortAttributes = Cohort["Attributes"];

const toAttributes = (
  projectId: number,
  cohort: Cohorts.CohortOutput,
  fallback: CohortProps,
): CohortAttributes => ({
  projectId,
  id: cohort.id ?? 0,
  name: cohort.name ?? fallback.name,
  description: cohort.description ?? fallback.description ?? "",
  filters: cohort.filters ?? fallback.filters ?? null,
  isStatic: cohort.is_static ?? fallback.isStatic ?? false,
});

export const CohortProvider = () =>
  Provider.succeed(Cohort, {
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
        filters: news.filters ?? null,
      };
      const current = {
        name: output.name,
        description: output.description,
        filters: output.filters,
      };
      return deepEqual(desired, current)
        ? ({ action: "noop" } as const)
        : ({ action: "update" } as const);
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (olds === undefined || output === undefined) return undefined;
      const found = yield* Cohorts.getCohort({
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
        filters: news.filters ?? null,
      };
      const existing =
        output === undefined
          ? undefined
          : yield* Cohorts.getCohort({
              project_id: String(news.projectId),
              id: output.id,
            }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));

      if (existing === undefined || existing.deleted === true || existing.id === undefined) {
        const created = yield* Cohorts.createCohort({
          project_id: String(news.projectId),
          name: desired.name,
          description: desired.description,
          is_static: news.isStatic ?? false,
          ...(news.filters === undefined ? {} : { filters: news.filters }),
        });
        return toAttributes(news.projectId, created, news);
      }

      const observed = toAttributes(news.projectId, existing, news);
      const current = {
        name: observed.name,
        description: observed.description,
        filters: observed.filters,
      };
      if (deepEqual(desired, current)) return observed;
      const updated = yield* Cohorts.updateCohortsPartial({
        project_id: String(news.projectId),
        id: existing.id,
        name: desired.name,
        description: desired.description,
        filters: desired.filters,
      });
      return toAttributes(news.projectId, updated, news);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Cohorts.updateCohortsPartial({
        project_id: String(output.projectId),
        id: output.id,
        deleted: true,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
