import { credentials } from "@distilled.cloud/posthog/Credentials";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { type ManagedSettings, ProjectSettings } from "../src/PostHog/ProjectSettings.ts";
import { providers } from "../src/PostHog/Providers.ts";
import { engine } from "./Engine.ts";
import { type Answer, fakeApi, type Received } from "./FakeApi.ts";

const organizationId = "00000000-0000-4000-8000-000000000001";
const projectId = 4242;
const path = `/api/organizations/${organizationId}/projects/${projectId}/`;

interface FakePostHogProject {
  id: number;
  organization: string;
  name: string;
  is_ai_data_processing_approved: boolean | null;
  realtime_cohorts: { access: string; cohorts_used: number | null; max_cohorts: number | null };
  available_error_tracking_ai_features: ReadonlyArray<string>;
  flag_calls_only_in_flag_evaluations: boolean;
  api_host: string;
  anonymize_ips: boolean;
  autocapture_opt_out: boolean;
  session_recording_opt_in: boolean;
  session_recording_sample_rate: string | null;
  recording_domains: ReadonlyArray<string>;
  heatmaps_opt_in?: boolean;
}

/** A PostHog project as its API answers it, with the settings a project starts with. */
const fakePostHog = () => {
  const project: FakePostHogProject = {
    id: projectId,
    organization: organizationId,
    name: "Peal synthetic",
    is_ai_data_processing_approved: null,
    realtime_cohorts: { access: "off", cohorts_used: null, max_cohorts: null },
    available_error_tracking_ai_features: [],
    flag_calls_only_in_flag_evaluations: false,
    api_host: "https://eu.i.posthog.com",
    anonymize_ips: false,
    autocapture_opt_out: false,
    session_recording_opt_in: false,
    session_recording_sample_rate: null,
    recording_domains: ["https://app.peal.example"],
  };
  const handle = ({ method, path: requested, body }: Received): Answer => {
    if (requested.split("?")[0] !== path) {
      return {
        status: 404,
        body: { type: "invalid_request", code: "not_found", detail: "Not found." },
      };
    }
    if (method === "PATCH") Object.assign(project, body);
    return { status: 200, body: project };
  };
  return { project, handle };
};

const privacy: ManagedSettings = {
  anonymize_ips: true,
  autocapture_opt_out: true,
  session_recording_opt_in: true,
  session_recording_sample_rate: "0.25",
  recording_domains: [],
};

const setup = Effect.gen(function* () {
  const posthog = fakePostHog();
  const api = yield* fakeApi(posthog.handle);

  const key = credentials({ apiKey: Redacted.make("phx_synthetic_deployer"), apiBaseUrl: api.url });
  const stack = engine(providers().pipe(Layer.provide(key)), { stack: "Analytics", stage: "test" });
  const program = (settings: ManagedSettings) =>
    ProjectSettings("Production", { organizationId, projectId, settings });
  return { posthog, api, stack, program };
});

const patches = (received: ReadonlyArray<Received>) =>
  received.filter((request) => request.method === "PATCH");

describe("PostHog.ProjectSettings", () => {
  it.live("writes only the settings that differ, and nothing when none does", () =>
    Effect.gen(function* () {
      const { posthog, api, stack, program } = yield* setup;
      const out = yield* stack.deploy(program(privacy));
      assert.strictEqual(out.name, "Peal synthetic");
      assert.deepStrictEqual(out.settings, privacy);
      const [first] = patches(api.received);
      assert.deepStrictEqual(first?.body, privacy);
      assert.strictEqual(first?.headers.authorization, "Bearer phx_synthetic_deployer");

      // A second deploy with nothing changed writes nothing.
      yield* stack.deploy(program(privacy));
      assert.strictEqual(patches(api.received).length, 1);

      // A setting changed by hand and one changed in code: only what differs is sent.
      posthog.project["anonymize_ips"] = false;
      yield* stack.deploy(program({ ...privacy, session_recording_sample_rate: "0.5" }));
      assert.deepStrictEqual(patches(api.received).at(-1)?.body, {
        anonymize_ips: true,
        session_recording_sample_rate: "0.5",
      });
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  );

  it.live("puts back what it found when deleted", () =>
    Effect.gen(function* () {
      const { posthog, stack, program } = yield* setup;
      yield* stack.deploy(program(privacy));
      // Managed for the first time on a later deploy: its value then is what is put back.
      posthog.project["heatmaps_opt_in"] = true;
      yield* stack.deploy(program({ ...privacy, heatmaps_opt_in: false }));
      yield* stack.destroy();
      assert.strictEqual(posthog.project["anonymize_ips"], false);
      assert.strictEqual(posthog.project["autocapture_opt_out"], false);
      assert.strictEqual(posthog.project["session_recording_opt_in"], false);
      assert.deepStrictEqual(posthog.project["recording_domains"], ["https://app.peal.example"]);
      assert.strictEqual(posthog.project["heatmaps_opt_in"], true);
      assert.deepStrictEqual(stack.resources(), []);
    }).pipe(Effect.scoped),
  );

  it.live("adopts the settings of a project found without state", () =>
    Effect.gen(function* () {
      const { api, stack, program } = yield* setup;
      yield* stack.deploy(program(privacy));
      stack.forget();
      // Every project has settings: nothing to own, so no --adopt is needed.
      const out = yield* stack.deploy(program(privacy));
      assert.deepStrictEqual(out.settings, privacy);
      assert.strictEqual(patches(api.received).length, 1);
    }).pipe(Effect.scoped),
  );

  it.live("fails with PostHog's typed error for a project that does not exist", () =>
    Effect.gen(function* () {
      const { stack } = yield* setup;
      const failure = yield* stack
        .deploy(ProjectSettings("Missing", { organizationId, projectId: 1, settings: privacy }))
        .pipe(Effect.flip);
      assert.include(JSON.stringify(failure), "NotFound");
    }).pipe(Effect.scoped),
  );
});
