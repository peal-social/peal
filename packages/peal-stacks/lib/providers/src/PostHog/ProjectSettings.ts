import * as Organizations from "@distilled.cloud/posthog/organizations";
import { deepEqual, isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type { Providers } from "./Providers.ts";

/**
 * The project settings this resource manages, under PostHog's own names:
 * what decides what the project collects and keeps about people. A setting
 * left out is neither read nor written.
 */
export interface ManagedSettings {
  /** Drop the client's IP address from every event. */
  readonly anonymize_ips?: boolean;
  /** Cookieless counting: 0 off, 1 stateless, 2 stateful (needed to count visitors without a cookie). */
  readonly cookieless_server_hash_mode?: 0 | 1 | 2;
  /** Turn the browser SDK's autocapture of clicks and inputs off. */
  readonly autocapture_opt_out?: boolean;
  /** Let the browser SDK send web vitals. */
  readonly autocapture_web_vitals_opt_in?: boolean;
  /** Let the browser SDK send heatmap data. */
  readonly heatmaps_opt_in?: boolean;
  /** Keep the browser console in recordings. */
  readonly capture_console_log_opt_in?: boolean;
  /** Keep network requests in recordings. */
  readonly capture_performance_opt_in?: boolean;
  /** Record sessions at all. */
  readonly session_recording_opt_in?: boolean;
  /** The share of sessions recorded, a decimal from `0.00` to `1.00`. */
  readonly session_recording_sample_rate?: string;
  /** Recordings shorter than this are dropped. */
  readonly session_recording_minimum_duration_milliseconds?: number;
  /** How long recordings are kept. */
  readonly session_recording_retention_period?: "30d" | "90d" | "1y" | "5y";
  /** The sites allowed to record; empty for any that sends the project's token. */
  readonly recording_domains?: ReadonlyArray<string>;
}

type Key = keyof ManagedSettings;

export interface ProjectSettingsProps {
  /** The organization's id (a UUID). */
  readonly organizationId: string;
  /** The project's numeric id. The identity: changing it replaces the resource. */
  readonly projectId: number;
  readonly settings: ManagedSettings;
}

export interface ProjectSettingsAttributes {
  readonly organizationId: string;
  readonly projectId: number;
  /** The project's name, as PostHog shows it. */
  readonly name: string;
  /** The managed settings as PostHog holds them now. */
  readonly settings: ManagedSettings;
  /**
   * What the managed settings were before Alchemy first wrote them:
   * written back when the resource is deleted.
   */
  readonly initial: ManagedSettings;
}

/**
 * The privacy settings of a PostHog project that already exists, through
 * `@distilled.cloud/posthog` (`getOrganizationsProject`,
 * `updateOrganizationsProjectsPartial`). The project itself is not this
 * resource's: it is made once by hand, holds the data, and is never
 * created or deleted here. Deleting the resource writes back what the
 * managed settings were before Alchemy first touched them.
 *
 * Every project has these settings, so a cold read adopts them without
 * `--adopt`, as a zone setting does.
 *
 * @example Peal's production project
 * ```typescript
 * yield* PostHog.ProjectSettings("Production", {
 *   organizationId,
 *   projectId,
 *   settings: {
 *     anonymize_ips: true,
 *     cookieless_server_hash_mode: 2,
 *     autocapture_opt_out: true,
 *     heatmaps_opt_in: false,
 *     capture_console_log_opt_in: false,
 *     capture_performance_opt_in: false,
 *     session_recording_opt_in: true,
 *     session_recording_sample_rate: "0.25",
 *     session_recording_minimum_duration_milliseconds: 10_000,
 *     session_recording_retention_period: "30d",
 *     recording_domains: [],
 *   },
 * });
 * ```
 */
export type ProjectSettings = Resource<
  "PostHog.ProjectSettings",
  ProjectSettingsProps,
  ProjectSettingsAttributes,
  never,
  Providers
>;
export const ProjectSettings = Resource<ProjectSettings>("PostHog.ProjectSettings");

type Project = Organizations.ProjectBackwardCompat;

/** The value of each managed key the project holds now. */
const observedOf = (project: Project, keys: ReadonlyArray<Key>): ManagedSettings =>
  Object.fromEntries(keys.map((key) => [key, project[key] ?? null])) as ManagedSettings;

const keysOf = (settings: ManagedSettings) => Object.keys(settings) as Key[];

const toAttributes = (
  props: ProjectSettingsProps,
  project: Project,
  initial: ManagedSettings,
): ProjectSettingsAttributes => ({
  organizationId: props.organizationId,
  projectId: props.projectId,
  name: project.name ?? "",
  settings: observedOf(project, keysOf(props.settings)),
  initial,
});

export const ProjectSettingsProvider = () =>
  Provider.succeed(ProjectSettings, {
    nuke: { singleton: true },
    stables: ["projectId", "organizationId"],

    // The settings of one project the stack names: there is nothing to enumerate.
    list: () => Effect.succeed([]),

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news)) return undefined;
      if (
        output !== undefined &&
        (news.projectId !== output.projectId || news.organizationId !== output.organizationId)
      ) {
        return { action: "replace" } as const;
      }
      return undefined;
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (olds === undefined) return undefined;
      const project = yield* Organizations.getOrganizationsProject({
        organization_id: olds.organizationId,
        id: olds.projectId,
      }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));

      if (project === undefined) return undefined;
      return toAttributes(
        olds,
        project,
        output?.initial ?? observedOf(project, keysOf(olds.settings)),
      );
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const ids = { organization_id: news.organizationId, id: news.projectId };
      const keys = keysOf(news.settings);

      // Observe: the project always has these settings.
      const project = yield* Organizations.getOrganizationsProject(ids);
      const observed = observedOf(project, keys);

      // What they were before Alchemy: kept from the first touch, and
      // extended with a setting managed for the first time now.
      const initial: ManagedSettings = { ...observed, ...output?.initial };

      // Sync: write only the settings that drifted.
      const drifted = Object.fromEntries(
        keys
          .filter((key) => !deepEqual(observed[key], news.settings[key]))
          .map((key) => [key, news.settings[key]]),
      );
      if (Object.keys(drifted).length === 0) return toAttributes(news, project, initial);
      const updated = yield* Organizations.updateOrganizationsProjectsPartial({
        ...ids,
        ...drifted,
      });

      return toAttributes(news, updated, initial);
    }),

    delete: Effect.fn(function* ({ output }) {
      // Puts back what Alchemy found; a project deleted meanwhile has nothing to restore.
      const restore = Record.fromEntries(
        keysOf(output.initial).flatMap((key) => {
          const value = output.initial[key];
          return Predicate.isNotNull(value) ? [[key, value] as const] : [];
        }),
      ) as Pick<Organizations.UpdateOrganizationsProjectsPartialRequest, Key>;
      if (Object.keys(restore).length === 0) return;
      yield* Organizations.updateOrganizationsProjectsPartial({
        organization_id: output.organizationId,
        id: output.projectId,
        ...restore,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
