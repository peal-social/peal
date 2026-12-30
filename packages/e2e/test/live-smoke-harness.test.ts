import { describe, expect, it } from "@effect/vitest";
import {
  AdAdapterRegistryLive,
  AuthService,
  AuthServiceLive,
  ErasureCascadeLive,
  MailerMemory,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  MediaStorageMemory,
  OperationalStoreMemory,
  PealBetterAuthLive,
  PealFullServerRoutes,
  PostHogServiceMemory,
  PublicHttpFake,
  ReconnectAlertsLive,
  ServerConfigTest,
  SessionLive,
  SocialAdapterRegistryLive,
  TokenVaultLive,
} from "@peal/server";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";

import {
  parseSmokeFlags,
  planSmokeChecks,
  runLiveSmokeSuite,
} from "../src/check-live-connectors.ts";

interface RecordedRequest {
  readonly headers: Record<string, string>;
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
}

interface FakeStagingOptions {
  readonly failMalformedBody?: boolean;
  readonly missingMcpCors?: boolean;
  readonly nativeDryRunTrue?: boolean;
}

interface FakeStagingState {
  createdReviewBatchId: string;
  createdReviewToken: string;
  publishedPostId: string;
  publishedText: string;
  recordedDecision: {
    readonly comment: string | null;
    readonly decision: string;
    readonly reviewerName: string;
  } | null;
}

interface JsonReply {
  readonly body: Schema.Json;
  readonly headers?: Record<string, string>;
  readonly status?: number;
}

const buildCapabilitiesPayload = (nativeDryRunTrue: boolean): Schema.Json => {
  const socialEntries: Record<string, Schema.Json> = {};

  for (const platform of allSocialPlatforms) {
    const credentialsModesSupported =
      platform === "x"
        ? ["managed_oauth", "byo_credentials"]
        : ["managed_oauth"];

    socialEntries[platform] =
      platform === "tiktok"
        ? {
            configured: true,
            credentialsModesSupported,
            requiresHumanApprovalOnApiPublish: true,
          }
        : {
            configured: true,
            credentialsModesSupported,
          };
  }

  return {
    data: {
      ads: {
        google: {
          developerTokenRequired: false,
          nativeDryRun: nativeDryRunTrue,
          pausedByDefault: true,
        },
        meta: {
          nativeDryRun: false,
          pausedByDefault: true,
        },
      },
      social: socialEntries,
    },
  };
};

const readBodyText = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array"
    ? new TextDecoder().decode(request.body.body)
    : "";

const handlePublicBlueskyRoute = (input: {
  readonly parsedUrl: URL;
  readonly state: FakeStagingState;
}): JsonReply | null => {
  const { parsedUrl, state } = input;

  if (parsedUrl.hostname !== "public.api.bsky.app") {
    return null;
  }

  if (parsedUrl.pathname.endsWith("resolveHandle")) {
    return { body: { did: "did:plc:pealsandbox" } };
  }

  if (parsedUrl.pathname.endsWith("getPosts")) {
    return { body: { posts: [{ record: { text: state.publishedText } }] } };
  }

  return null;
};

const handleReadOnlyRoute = (input: {
  readonly headerEntries: Record<string, string>;
  readonly options: FakeStagingOptions;
  readonly parsedUrl: URL;
  readonly request: HttpClientRequest.HttpClientRequest;
}): JsonReply | null => {
  const { headerEntries, options, parsedUrl, request } = input;

  if (parsedUrl.pathname === "/healthz" || parsedUrl.pathname === "/readyz") {
    return { body: { ok: true } };
  }

  if (parsedUrl.pathname === "/v1/capabilities") {
    return {
      body: buildCapabilitiesPayload(options.nativeDryRunTrue === true),
    };
  }

  if (
    parsedUrl.pathname === "/v1/profiles" &&
    (request.method === "POST" || parsedUrl.search === "?limit=abc")
  ) {
    return {
      body: {
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid request payload or query parameter.",
        },
      },
      status: 400,
    };
  }

  if (parsedUrl.pathname === "/api/mcp" && request.method === "POST") {
    const protocolVersion =
      headerEntries["mcp-protocol-version"] ?? "2025-11-25";

    const headers: Record<string, string> = {};

    if (options.missingMcpCors !== true) {
      headers["access-control-allow-origin"] = "https://claude.ai";
    }

    return {
      body: { id: 1, jsonrpc: "2.0", result: { protocolVersion } },
      headers,
    };
  }

  if (parsedUrl.pathname === "/v1/usage") {
    return { body: { data: { workspaceId: "ws_staging" } } };
  }

  if (parsedUrl.pathname === "/api/oauth/providers") {
    const socialProviders: Record<string, Schema.Json> = {};

    for (const platform of allSocialPlatforms) {
      socialProviders[platform] = { configured: true };
    }

    return { body: { social: socialProviders } };
  }

  return null;
};

const handleWorkspaceReadRoute = (input: {
  readonly parsedUrl: URL;
  readonly state: FakeStagingState;
}): JsonReply | null => {
  const { parsedUrl, state } = input;

  if (parsedUrl.pathname === "/v1/WorkspaceConnections/ws_staging") {
    return {
      body: {
        connections: {
          conn_bsky: {
            handle: "pealsandbox.bsky.social",
            platform: "bluesky",
            status: "active",
          },
        },
      },
    };
  }

  if (parsedUrl.pathname === "/v1/WorkspaceAds/ws_staging") {
    return {
      body: {
        accounts: {
          ad_meta_1: {
            currency: "USD",
            network: "meta",
            status: "active",
            writesEnabled: false,
          },
        },
        proposals: {
          prop_paused_1: {
            kind: "createPausedCampaign",
            status: "verified",
          },
        },
      },
    };
  }

  if (parsedUrl.pathname === "/v1/ads/change-sheets/prop_paused_1") {
    return {
      body: {
        data: {
          estimatedDailySpendDeltaMinorUnits: 0,
          kind: "createPausedCampaign",
          status: "verified",
        },
      },
    };
  }

  if (
    parsedUrl.pathname === "/v1/analytics/posts" ||
    parsedUrl.pathname === "/v1/analytics/accounts" ||
    parsedUrl.pathname === "/v1/analytics/ads"
  ) {
    return { body: { data: [] } };
  }

  if (parsedUrl.pathname === "/v1/analytics/timeseries") {
    const from = parsedUrl.searchParams.get("from");
    const to = parsedUrl.searchParams.get("to");
    const scope = parsedUrl.searchParams.get("scope");

    if (from === null || to === null || scope === null) {
      return {
        body: {
          error: {
            code: "INVALID_REQUEST",
            message: "from, to, and scope are required",
          },
        },
        status: 400,
      };
    }

    return { body: { data: { points: [] } } };
  }

  if (parsedUrl.pathname === "/v1/WorkspacePosts/ws_staging") {
    const posts: Record<string, Schema.Json> = {};

    if (state.publishedPostId.length > 0) {
      posts[state.publishedPostId] = {
        status: "published",
        targets: [
          {
            permalink:
              "https://bsky.app/profile/pealsandbox.bsky.social/post/3smoke123",
          },
        ],
      };
    }

    return { body: { posts } };
  }

  if (parsedUrl.pathname === "/v1/WorkspaceReviews/ws_staging") {
    return {
      body: {
        batches: {
          [state.createdReviewBatchId]: {
            decidedCount: state.recordedDecision === null ? 0 : 1,
            status: "completed",
          },
        },
      },
    };
  }

  if (parsedUrl.pathname === "/v1/WorkspaceWebhooks/ws_staging") {
    return {
      body: {
        endpoints: {
          wh_smoke_1: {
            status: "Active",
            url: "https://hooks.staging.example/peal",
          },
        },
      },
    };
  }

  return null;
};

const handlePublishMutationRoute = (input: {
  readonly parsedUrl: URL;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly state: FakeStagingState;
}): JsonReply | null => {
  const { parsedUrl, request, state } = input;

  if (parsedUrl.pathname === "/v1/CreatePost") {
    const rawBody = readBodyText(request);
    const postIdMatch = /"postId":"(?<id>[^"]+)"/u.exec(rawBody);
    const textMatch = /"text":"(?<text>[^"]+)"/u.exec(rawBody);
    state.publishedPostId = postIdMatch?.groups?.["id"] ?? "";
    state.publishedText = textMatch?.groups?.["text"] ?? "";

    return { body: { ok: true } };
  }

  if (
    parsedUrl.pathname === "/v1/SchedulePost" ||
    parsedUrl.pathname === "/v1/CancelPost" ||
    parsedUrl.pathname === "/v1/RevokeReviewBatch"
  ) {
    return { body: { ok: true } };
  }

  if (parsedUrl.pathname === "/v1/webhooks/endpoints/wh_smoke_1/test") {
    return { body: { data: { delivered: true, status: "delivered" } } };
  }

  return null;
};

const handleReviewMutationRoute = (input: {
  readonly parsedUrl: URL;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly state: FakeStagingState;
}): JsonReply | null => {
  const { parsedUrl, request, state } = input;

  if (parsedUrl.pathname === "/api/workspaces/ws_staging/review-batches") {
    state.createdReviewBatchId = "rvb_smoke_1";
    state.createdReviewToken = "tok_smoke_review_12345678";

    return {
      body: {
        reviewBatchId: state.createdReviewBatchId,
        token: state.createdReviewToken,
      },
      status: 201,
    };
  }

  if (parsedUrl.pathname === `/api/public/review/${state.createdReviewToken}`) {
    return {
      body: {
        posts: [
          {
            contentDigest: "sha256_smoke_digest",
            postId: state.publishedPostId,
          },
        ],
        reviewBatchId: state.createdReviewBatchId,
      },
    };
  }

  if (
    parsedUrl.pathname ===
    `/api/public/review/${state.createdReviewToken}/decisions`
  ) {
    const rawBody = readBodyText(request);
    const commentMatch = /"comment":"(?<comment>[^"]+)"/u.exec(rawBody);
    const reviewerMatch = /"reviewerName":"(?<name>[^"]+)"/u.exec(rawBody);
    const decisionMatch = /"decision":"(?<decision>[^"]+)"/u.exec(rawBody);

    state.recordedDecision = {
      comment: commentMatch?.groups?.["comment"] ?? null,
      decision: decisionMatch?.groups?.["decision"] ?? "approved",
      reviewerName: reviewerMatch?.groups?.["name"] ?? "",
    };

    return { body: { ok: true } };
  }

  if (
    parsedUrl.pathname ===
    `/api/workspaces/ws_staging/review-batches/${state.createdReviewBatchId}`
  ) {
    const decisions: Record<string, Schema.Json> = {};

    if (state.recordedDecision !== null) {
      decisions[state.publishedPostId] = state.recordedDecision;
    }

    return {
      body: {
        decidedCount: state.recordedDecision === null ? 0 : 1,
        decisions,
        reviewBatchId: state.createdReviewBatchId,
      },
    };
  }

  return null;
};

const makeFakeStagingClient = (options: FakeStagingOptions = {}) => {
  const requests: RecordedRequest[] = [];

  const state: FakeStagingState = {
    createdReviewBatchId: "",
    createdReviewToken: "",
    publishedPostId: "",
    publishedText: "",
    recordedDecision: null,
  };

  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const parsedUrl = new URL(request.url);
      const headerEntries: Record<string, string> = {};

      for (const [key, value] of Object.entries(request.headers)) {
        headerEntries[key.toLowerCase()] = value;
      }

      requests.push({
        headers: headerEntries,
        method: request.method,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
      });

      if (
        options.failMalformedBody === true &&
        parsedUrl.pathname === "/v1/profiles" &&
        (request.method === "POST" || parsedUrl.search === "?limit=abc")
      ) {
        return HttpClientResponse.fromWeb(
          request,
          new Response("", { status: 400 })
        );
      }

      const reply: JsonReply = handlePublicBlueskyRoute({ parsedUrl, state }) ??
        handleReadOnlyRoute({ headerEntries, options, parsedUrl, request }) ??
        handleWorkspaceReadRoute({ parsedUrl, state }) ??
        handlePublishMutationRoute({ parsedUrl, request, state }) ??
        handleReviewMutationRoute({ parsedUrl, request, state }) ?? {
          body: { error: `Unhandled route ${parsedUrl.pathname}` },
          status: 404,
        };

      const response = Response.json(reply.body, {
        status: reply.status ?? 200,
      });

      if (reply.headers !== undefined) {
        for (const [key, value] of Object.entries(reply.headers)) {
          response.headers.set(key, value);
        }
      }

      return HttpClientResponse.fromWeb(request, response);
    })
  );

  return { client, requests };
};

describe("16-step live staging smoke harness", () => {
  it.effect(
    "defaults to strictly read-only mode with zero mutating steps",
    () =>
      Effect.gen(function* testDefaultReadOnly() {
        const flags = yield* parseSmokeFlags([]);
        const planned = planSmokeChecks(flags);

        expect(flags.readOnly).toBe(true);
        expect(flags.publish).toBe(false);
        expect(flags.adsPaused).toBe(false);
        expect(flags.review).toBe(false);
        expect(flags.webhooks).toBe(false);
        expect(planned).toHaveLength(11);
        expect(planned.every((step) => !step.mutating)).toBe(true);
      })
  );

  it.effect(
    "rejects --publish without an explicit target handle and rejects --read-only combined with mutations",
    () =>
      Effect.gen(function* testFlagSafetyRejections() {
        const missingTarget = yield* Effect.flip(
          parseSmokeFlags(["--publish"])
        );

        expect(missingTarget.message).toContain("--publish-target");

        const conflicting = yield* Effect.flip(
          parseSmokeFlags(["--read-only", "--webhooks"])
        );

        expect(conflicting.message).toContain("Cannot combine --read-only");

        const missingWebhookId = yield* Effect.flip(
          parseSmokeFlags(["--webhooks"])
        );

        expect(missingWebhookId.message).toContain("--webhook-endpoint");

        const unknownFlag = yield* Effect.flip(parseSmokeFlags(["--bogus"]));

        expect(unknownFlag.message).toContain("Unknown or incomplete flag");
      })
  );

  it.effect(
    "plans all 16 steps when every opt-in flag is explicitly enabled",
    () =>
      Effect.gen(function* testAllSixteenStepsPlanned() {
        const flags = yield* parseSmokeFlags([
          "--publish",
          "--publish-target=bluesky:@PealSandbox.bsky.social",
          "--ads-paused",
          "--review",
          "--webhooks",
          "--webhook-endpoint=wh_smoke_1",
        ]);

        const planned = planSmokeChecks(flags);

        expect(flags.readOnly).toBe(false);
        expect(flags.publishTarget).toBe("bluesky:pealsandbox.bsky.social");
        expect(planned).toHaveLength(16);
        expect(planned.filter((step) => step.mutating)).toHaveLength(5);
      })
  );

  it.effect(
    "executes default read-only checks against a fake HTTP handler with zero write requests",
    () =>
      Effect.gen(function* testReadOnlyWireExecution() {
        const flags = yield* parseSmokeFlags([]);
        const { client, requests } = makeFakeStagingClient();

        const report = yield* runLiveSmokeSuite({
          apiKey: "peal_sk_test",
          flags,
          httpClient: client,
          pollIntervalMs: 0,
        });

        expect(report.results).toHaveLength(11);
        expect(report.results.every((step) => step.verdict === "ok")).toBe(
          true
        );

        const postPaths = requests
          .filter((entry) => entry.method === "POST")
          .map((entry) => entry.pathname);

        // Only the malformed-JSON 400 probe and MCP initialize handshakes use POST in read-only mode.
        expect(postPaths).toStrictEqual([
          "/v1/profiles",
          "/api/mcp",
          "/api/mcp",
        ]);
      })
  );

  it.effect(
    "catches empty 400 bodies, missing MCP CORS headers, and false nativeDryRun capability claims",
    () =>
      Effect.gen(function* testReadOnlyFailureDetection() {
        const flags = yield* parseSmokeFlags([]);

        const { client } = makeFakeStagingClient({
          failMalformedBody: true,
          missingMcpCors: true,
          nativeDryRunTrue: true,
        });

        const report = yield* runLiveSmokeSuite({
          apiKey: "peal_sk_test",
          flags,
          httpClient: client,
          pollIntervalMs: 0,
        });

        const failedIds = report.results
          .filter((step) => step.verdict === "fail")
          .map((step) => step.id);

        expect(failedIds).toStrictEqual([
          "capabilities",
          "malformed-json-400",
          "mcp-handshake-2025-11-25",
          "mcp-handshake-2025-06-18",
        ]);
      })
  );

  it.effect(
    "executes all 16 steps cleanly when opt-in flags are enabled against fake staging endpoints",
    () =>
      Effect.gen(function* testFullSixteenStepOptInExecution() {
        const flags = yield* parseSmokeFlags([
          "--publish",
          "--publish-target=bluesky:pealsandbox.bsky.social",
          "--ads-paused",
          "--review",
          "--webhooks",
          "--webhook-endpoint=wh_smoke_1",
        ]);

        const { client, requests } = makeFakeStagingClient();

        const report = yield* runLiveSmokeSuite({
          apiKey: "peal_sk_test",
          flags,
          httpClient: client,
          pollIntervalMs: 0,
        });

        expect(report.results).toHaveLength(16);
        expect(report.results.every((step) => step.verdict === "ok")).toBe(
          true
        );
        expect(
          requests.some((entry) => entry.pathname === "/v1/RevokeReviewBatch")
        ).toBe(true);
        expect(
          requests.some((entry) => entry.pathname === "/v1/CancelPost")
        ).toBe(true);

        const publicRead = requests.find((entry) =>
          entry.pathname.startsWith("/api/public/review/")
        );

        expect(publicRead?.headers["authorization"]).toBeUndefined();
        expect(
          requests.some(
            (entry) =>
              entry.pathname === "/v1/webhooks/endpoints/wh_smoke_1/test"
          )
        ).toBe(true);
        expect(
          requests.some(
            (entry) => entry.pathname === "/v1/ads/change-sheets/prop_paused_1"
          )
        ).toBe(true);
      })
  );

  it.live(
    "passes all 11 read-only smoke steps against the real PealFullServerRoutes handler (capabilities, JSON 400s, cross-origin Bearer MCP 2025-11-25 & 2025-06-18, analytics timeseries)",
    () =>
      Effect.scoped(
        Effect.gen(function* testRealServerReadOnlySmoke() {
          const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
          const payments = makePaymentProviderMemory();
          const dispatcher = makePublishDispatcherMemory();
          const executor = makeAdExecutorMemory();
          const runtime = makePealRuntimeInMemory();

          const baseInfra = Layer.mergeAll(
            ServerConfigTest({
              apiUrl: "http://127.0.0.1:4000",
              appUrl: "http://127.0.0.1:5173",
              googleClientId: Option.some("syn_google"),
              googleClientSecret: Option.some(Redacted.make("syn_google_sec")),
              linkedinClientId: Option.some("syn_li"),
              linkedinClientSecret: Option.some(Redacted.make("syn_li_sec")),
              metaAppId: Option.some("syn_meta"),
              metaAppSecret: Option.some(Redacted.make("syn_meta_sec")),
              threadsAppId: Option.some("syn_threads"),
              threadsAppSecret: Option.some(Redacted.make("syn_threads_sec")),
              tiktokClientKey: Option.some("syn_tiktok"),
              tiktokClientSecret: Option.some(Redacted.make("syn_tiktok_sec")),
              xClientId: Option.some("syn_x"),
              xClientSecret: Option.some(Redacted.make("syn_x_sec")),
              youtubeClientId: Option.some("syn_yt"),
              youtubeClientSecret: Option.some(Redacted.make("syn_yt_sec")),
            }),
            fakeHttp,
            OperationalStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp))
          );

          const authAndVault = Layer.mergeAll(
            PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
            TokenVaultLive.pipe(Layer.provide(baseInfra))
          );

          const fullInfra = Layer.mergeAll(
            baseInfra,
            authAndVault,
            AuthServiceLive.pipe(
              Layer.provide(Layer.mergeAll(baseInfra, authAndVault))
            )
          );

          const externals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            dispatcher.layer,
            executor.layer
          ).pipe(Layer.provide(fullInfra));

          const appLayer = Layer.mergeAll(
            fullInfra,
            externals,
            runtime.layer.pipe(Layer.provide(externals))
          );

          const sharedContext = yield* Layer.build(appLayer);
          const sharedLayer = Layer.succeedContext(sharedContext);
          const auth = yield* AuthService.pipe(Effect.provide(sharedLayer));
          const workspaceId = WorkspaceId.make("ws_real_smoke");

          yield* auth.registerApiKey({
            apiKeyId: ApiKeyId.make("key_real_smoke"),
            revoked: false,
            role: "editor",
            scopes: ["workspace:read", "ads:read"],
            secret: "peal_sk_real_smoke_key",
            userId: UserId.make("usr_real_smoke"),
            workspaceId,
          });

          const httpLayer = PealFullServerRoutes.pipe(
            Layer.provide(sharedLayer)
          );

          const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
            disableLogger: true,
          });

          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const realClient = HttpClient.make((request, url) =>
            Effect.promise(async () => {
              const headers = new Headers();

              for (const [key, value] of Object.entries(request.headers)) {
                headers.set(key, value);
              }

              const init: RequestInit = {
                headers,
                method: request.method,
              };

              if (request.body._tag === "Uint8Array") {
                init.body = new Uint8Array(request.body.body);
              }

              const webResponse = await handler(
                new Request(url.toString(), init)
              );

              return HttpClientResponse.fromWeb(request, webResponse);
            })
          );

          const flags = yield* parseSmokeFlags(["--read-only"]);

          const report = yield* runLiveSmokeSuite({
            apiKey: "peal_sk_real_smoke_key",
            apiUrl: "http://127.0.0.1:4000",
            flags,
            httpClient: realClient,
            pollIntervalMs: 0,
          });

          expect(report.results).toHaveLength(11);
          expect(
            report.results.filter((step) => step.verdict !== "ok")
          ).toStrictEqual([]);
        })
      )
  );
});
