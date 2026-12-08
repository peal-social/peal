import { Retry as PostHogRetry } from "@distilled.cloud/posthog/Retry";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as DeployRetry from "alchemy/DeployRetry";
import * as Provider from "alchemy/Provider";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { PostHogAuth } from "./AuthProvider.ts";
import { Cohort, CohortProvider } from "./Cohort.ts";
import * as Credentials from "./Credentials.ts";
import { Dashboard, DashboardProvider } from "./Dashboard.ts";
import { Insight, InsightProvider } from "./Insight.ts";
import { ProjectSettings, ProjectSettingsProvider } from "./ProjectSettings.ts";
import { WarehouseView, WarehouseViewProvider } from "./WarehouseView.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("PostHog") {}

/**
 * PostHog's providers, with the credentials of the Alchemy profile that
 * deploys (`alchemy profile edit --add PostHog`), or `POSTHOG_API_KEY` and
 * `POSTHOG_HOST` in CI. A `Credentials` provided from outside wins.
 */
export const providers = () =>
  Layer.effect(
    Providers,
    Provider.collection([Cohort, Dashboard, Insight, ProjectSettings, WarehouseView]),
  ).pipe(
    Layer.provide(CohortProvider()),
    Layer.provide(DashboardProvider()),
    Layer.provide(InsightProvider()),
    Layer.provide(ProjectSettingsProvider()),
    Layer.provide(WarehouseViewProvider()),
    Layer.provideMerge(Layer.succeed(PostHogRetry, DeployRetry.policy)),
    Layer.provideMerge(Credentials.providedOrDefault()),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(PostHogAuth),
    Layer.provideMerge(ProfileStoreLive),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.orDie,
  );
