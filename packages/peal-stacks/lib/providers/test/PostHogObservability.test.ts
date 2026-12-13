import { credentials } from "@distilled.cloud/posthog/Credentials";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import {
  pealDashboardSpecs,
  pealPostHogBlueprint,
  pealProjectPrivacySettings,
  pealWarehouseViewSpecs,
} from "../src/PostHog/PealAnalytics.ts";
import { providers } from "../src/PostHog/Providers.ts";
import { engine } from "./Engine.ts";
import { type Answer, fakeApi, type Received } from "./FakeApi.ts";

const organizationId = "00000000-0000-4000-8000-000000000001";
const projectId = 4242;

const forbiddenPiiTokens = [
  "email",
  ".name",
  "billing_address",
  "address_line",
  "phone",
  "card_number",
  "ip_address",
] as const;

interface FakeCohort {
  id: number;
  name: unknown;
  description: unknown;
  filters: unknown;
  is_static: unknown;
  deleted: boolean;
}

interface FakeDashboard {
  id: number;
  name: unknown;
  description: unknown;
  pinned: unknown;
  tags: unknown;
  deleted: boolean;
  last_accessed_at: null;
}

interface FakeInsightTile {
  readonly id: number;
  readonly dashboard_id: number;
  readonly deleted: boolean;
}

interface FakeInsight {
  id: number;
  short_id: string;
  name: unknown;
  description: unknown;
  query: unknown;
  dashboards: ReadonlyArray<number>;
  dashboard_tiles: ReadonlyArray<FakeInsightTile>;
  tags: unknown;
  deleted: boolean;
}

interface FakeWarehouseView {
  id: string;
  name: unknown;
  description: unknown;
  query: unknown;
  sync_frequency: unknown;
  deleted: boolean;
}

/** In-memory PostHog API fake covering ProjectSettings, Cohorts, Dashboards, Insights, and Warehouse Saved Queries. */
const fakePostHogServer = () => {
  const project = {
    id: projectId,
    organization: organizationId,
    name: "Peal EU Synthetic",
    is_ai_data_processing_approved: null,
    realtime_cohorts: { access: "off", cohorts_used: null, max_cohorts: null },
    available_error_tracking_ai_features: [],
    flag_calls_only_in_flag_evaluations: false,
    api_host: "https://eu.i.posthog.com",
    anonymize_ips: false,
    cookieless_server_hash_mode: 0,
    autocapture_opt_out: false,
    autocapture_web_vitals_opt_in: true,
    heatmaps_opt_in: true,
    capture_console_log_opt_in: true,
    capture_performance_opt_in: true,
    session_recording_opt_in: false,
    session_recording_sample_rate: null,
    session_recording_minimum_duration_milliseconds: null,
    session_recording_retention_period: "90d",
    recording_domains: [],
  };

  let nextCohortId = 10;
  let nextDashboardId = 100;
  let nextInsightId = 1000;
  let nextViewNum = 1;

  const cohorts = new Map<number, FakeCohort>();
  const dashboards = new Map<number, FakeDashboard>();
  const insights = new Map<number, FakeInsight>();
  const views = new Map<string, FakeWarehouseView>();

  const notFound: Answer = {
    status: 404,
    body: { type: "invalid_request", code: "not_found", detail: "Not found." },
  };

  const handle = ({ method, path: rawPath, body }: Received): Answer => {
    const pathname = rawPath.split("?")[0] ?? rawPath;
    const payload = (body ?? {}) as Readonly<Record<string, Schema.Json | undefined>>;

    // ProjectSettings
    if (pathname === `/api/organizations/${organizationId}/projects/${projectId}/`) {
      if (method === "PATCH") Object.assign(project, payload);
      return { status: 200, body: project };
    }

    // Cohorts
    if (pathname === `/api/projects/${projectId}/cohorts/` && method === "POST") {
      const id = nextCohortId++;
      const record: FakeCohort = {
        id,
        name: payload["name"] ?? "",
        description: payload["description"] ?? "",
        filters: payload["filters"] ?? null,
        is_static: payload["is_static"] ?? false,
        deleted: false,
      };
      cohorts.set(id, record);
      return { status: 201, body: record };
    }
    const cohortMatch = new RegExp(`^/api/projects/${projectId}/cohorts/(?<id>\\d+)/$`).exec(
      pathname,
    );
    if (cohortMatch?.groups?.["id"] !== undefined) {
      const id = Number(cohortMatch.groups["id"]);
      const existing = cohorts.get(id);
      if (existing === undefined) return notFound;
      if (method === "PATCH") Object.assign(existing, payload);
      return { status: 200, body: existing };
    }

    // Dashboards
    if (pathname === `/api/projects/${projectId}/dashboards/` && method === "POST") {
      const id = nextDashboardId++;
      const record: FakeDashboard = {
        id,
        name: payload["name"] ?? "",
        description: payload["description"] ?? "",
        pinned: payload["pinned"] ?? false,
        tags: payload["tags"] ?? [],
        deleted: false,
        last_accessed_at: null,
      };
      dashboards.set(id, record);
      return { status: 201, body: record };
    }
    const dashboardMatch = new RegExp(`^/api/projects/${projectId}/dashboards/(?<id>\\d+)/$`).exec(
      pathname,
    );
    if (dashboardMatch?.groups?.["id"] !== undefined) {
      const id = Number(dashboardMatch.groups["id"]);
      const existing = dashboards.get(id);
      if (existing === undefined) return notFound;
      if (method === "DELETE") {
        existing["deleted"] = true;
        return { status: 204, body: {} };
      }
      if (method === "PATCH") Object.assign(existing, payload);
      return { status: 200, body: existing };
    }

    // Insights
    if (pathname === `/api/projects/${projectId}/insights/` && method === "POST") {
      const id = nextInsightId++;
      const dashboardIds = Array.isArray(payload["dashboards"])
        ? (payload["dashboards"] as ReadonlyArray<number>)
        : [];
      const record: FakeInsight = {
        id,
        short_id: `sh_${id}`,
        name: payload["name"] ?? "",
        description: payload["description"] ?? "",
        query: payload["query"] ?? null,
        dashboards: dashboardIds,
        dashboard_tiles: dashboardIds.map((dashboard_id, i) => ({
          id: i + 1,
          dashboard_id,
          deleted: false,
        })),
        tags: payload["tags"] ?? [],
        deleted: false,
      };
      insights.set(id, record);
      return { status: 201, body: record };
    }
    const insightMatch = new RegExp(`^/api/projects/${projectId}/insights/(?<id>[^/]+)/$`).exec(
      pathname,
    );
    if (insightMatch?.groups?.["id"] !== undefined) {
      const id = Number(insightMatch.groups["id"]);
      const existing = insights.get(id);
      if (existing === undefined) return notFound;
      if (method === "PATCH") {
        Object.assign(existing, payload);
        if (Array.isArray(payload["dashboards"])) {
          existing["dashboard_tiles"] = (payload["dashboards"] as ReadonlyArray<number>).map(
            (dashboard_id, i) => ({ id: i + 1, dashboard_id, deleted: false }),
          );
        }
      }
      return { status: 200, body: existing };
    }

    // Warehouse Saved Queries
    if (pathname === `/api/projects/${projectId}/warehouse_saved_queries/` && method === "POST") {
      const id = `00000000-0000-4000-8000-${String(nextViewNum++).padStart(12, "0")}`;
      const record: FakeWarehouseView = {
        id,
        name: payload["name"] ?? "",
        description: payload["description"] ?? "",
        query: payload["query"] ?? null,
        sync_frequency: payload["sync_frequency"] ?? null,
        deleted: false,
      };
      views.set(id, record);
      return { status: 201, body: record };
    }
    const viewMatch = new RegExp(
      `^/api/projects/${projectId}/warehouse_saved_queries/(?<id>[^/]+)/$`,
    ).exec(pathname);
    if (viewMatch?.groups?.["id"] !== undefined) {
      const id = viewMatch.groups["id"];
      const existing = views.get(id);
      if (existing === undefined) return notFound;
      if (method === "DELETE") {
        views.delete(id);
        return { status: 204, body: {} };
      }
      if (method === "PATCH") Object.assign(existing, payload);
      return { status: 200, body: existing };
    }

    return notFound;
  };

  return { project, cohorts, dashboards, insights, views, handle };
};

describe("PostHog observability as code", () => {
  it.live(
    "deploys Peal's complete PostHog EU blueprint idempotently and cleans up every resource on destroy",
    () =>
      Effect.gen(function* () {
        const fake = fakePostHogServer();
        const api = yield* fakeApi(fake.handle);
        const key = credentials({
          apiKey: Redacted.make("phx_synthetic_observability"),
          apiBaseUrl: api.url,
        });
        const stack = engine(providers().pipe(Layer.provide(key)), {
          stack: "PostHogObservability",
          stage: "production",
        });

        const program = pealPostHogBlueprint({
          stage: "production",
          organizationId,
          projectId,
          includeStripeWarehouseViews: true,
        });

        // 1. Initial deploy creates ProjectSettings + Cohort + 4 WarehouseViews + 4 Dashboards + 8 Insights
        const out = yield* stack.deploy(program);
        assert.deepStrictEqual(out.settings.settings, pealProjectPrivacySettings("production"));
        assert.strictEqual(out.internalCohort.name, "Peal Internal & Synthetic Traffic");
        assert.strictEqual(out.views.length, 4);
        assert.strictEqual(out.dashboards.length, 4);
        assert.strictEqual(
          out.dashboards.reduce((acc, d) => acc + d.insightIds.length, 0),
          8,
        );
        assert.strictEqual(fake.cohorts.size, 1);
        assert.strictEqual(fake.views.size, 4);
        assert.strictEqual(fake.dashboards.size, 4);
        assert.strictEqual(fake.insights.size, 8);

        // 2. Second deploy with no changes performs zero writes (strict idempotency).
        const writesBefore = api.received.filter(
          (r) => r.method === "POST" || r.method === "PATCH" || r.method === "DELETE",
        ).length;
        yield* stack.deploy(program);
        const writesAfter = api.received.filter(
          (r) => r.method === "POST" || r.method === "PATCH" || r.method === "DELETE",
        ).length;
        assert.strictEqual(writesAfter, writesBefore);

        // 3. Destroy soft-deletes dashboards, insights, cohorts, deletes warehouse views, and restores settings.
        yield* stack.destroy();
        assert.strictEqual(fake.views.size, 0);
        for (const cohort of fake.cohorts.values()) assert.strictEqual(cohort["deleted"], true);
        for (const dash of fake.dashboards.values()) assert.strictEqual(dash["deleted"], true);
        for (const ins of fake.insights.values()) assert.strictEqual(ins["deleted"], true);
        assert.strictEqual(fake.project["anonymize_ips"], false);
        assert.deepStrictEqual(stack.resources(), []);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps every PostHog HogQL view and dashboard insight free of PII columns", () =>
    Effect.sync(() => {
      for (const view of pealWarehouseViewSpecs) {
        const lower = view.query.toLowerCase();
        for (const token of forbiddenPiiTokens) {
          assert.isFalse(lower.includes(token), `WarehouseView ${view.name} referenced ${token}`);
        }
      }
      for (const stage of ["sandbox", "production"] as const) {
        const settings = pealProjectPrivacySettings(stage);
        assert.strictEqual(settings.anonymize_ips, true);
        assert.strictEqual(settings.cookieless_server_hash_mode, 2);
        assert.strictEqual(settings.autocapture_opt_out, true);
        assert.strictEqual(settings.session_recording_retention_period, "30d");
        assert.deepStrictEqual(settings.recording_domains, []);

        const dashboards = pealDashboardSpecs(stage);
        assert.strictEqual(dashboards.length, 4);
        const adoption = dashboards
          .flatMap((d) => d.insights)
          .find((i) => i.id === "DomainAdoptionBreakdown");
        assert.isDefined(adoption);
        assert.include(adoption?.hogql ?? "", "workspace.properties.plan");
        for (const dash of dashboards) {
          for (const insight of dash.insights) {
            const lower = insight.hogql.toLowerCase();
            for (const token of forbiddenPiiTokens) {
              assert.isFalse(
                lower.includes(token),
                `Insight ${dash.id}/${insight.id} referenced ${token}`,
              );
            }
          }
        }
      }
    }),
  );
});
