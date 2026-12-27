import { describe, expect, it } from "bun:test";
import * as PgClient from "@effect/sql-pg/PgClient";
import {
  ApprovePostResponseDto,
  InitializeBilling,
  PealApi,
  ValidatePostResponseDto,
} from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { withAdvisoryLock } from "../src/auth/AdvisoryLock.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const wsId = WorkspaceId.make("ws_preflight_1");
const ownerId = UserId.make("usr_preflight_owner");

const ValidateEnvelope = Schema.Struct({ data: ValidatePostResponseDto });
const ApproveEnvelope = Schema.Struct({ data: ApprovePostResponseDto });

const makeServerLayer = (billingEnabled?: boolean) => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  const runtimeWithAuth = Layer.mergeAll(
    infra,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );

  const seed = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      if (billingEnabled !== undefined) {
        const peal = yield* PealApi.Client;
        yield* peal.InitializeBilling(
          new InitializeBilling({ billingEnabled, workspaceId: wsId }),
          { headers: yield* auth.internalSystemHeaders("preflight-seed") },
        );
        yield* runtime.control.drain;
      }
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_pf_1"),
        revoked: false,
        role: "owner",
        scopes: ["workspace:read", "workspace:write", "workspace:publish"],
        secret: "sk_pf_1",
        userId: ownerId,
        workspaceId: wsId,
      });
      yield* auth.registerSession({
        role: "owner",
        secondFactor: true,
        token: "human_pf_session",
        userId: ownerId,
        workspaceId: wsId,
      });
    }),
  ).pipe(Layer.provide(runtimeWithAuth));

  return Layer.mergeAll(PealServerRoutes, seed).pipe(Layer.provide(runtimeWithAuth));
};

describe("PR #5 Pre-flight validation, HumanSession YouTube approval & rotating-token mutex", () => {
  it("uses PostgreSQL session advisory locks when driver is pg and skips SQL reserve for pglite", async () => {
    const makeFakeSqlLayer = (driver: "pg" | "pglite") => {
      const statements: string[] = [];
      let reservedCount = 0;

      const unsupportedError = new SqlError.SqlError({
        reason: new SqlError.UnknownError({
          cause: new Error("Unsupported"),
          message: "Unsupported",
        }),
      });
      const unsupported = Effect.fail(unsupportedError);

      const connection: Connection = {
        execute: (query) =>
          Effect.sync(() => {
            statements.push(query);

            return [];
          }),
        executeRaw: (query) =>
          Effect.sync(() => {
            statements.push(query);

            return [];
          }),
        executeStream: () => Stream.fail(unsupportedError),
        executeUnprepared: () => unsupported,
        executeValues: () => unsupported,
        executeValuesUnprepared: () => unsupported,
      };

      const clientEffect = SqlClient.make({
        acquirer: Effect.sync(() => {
          reservedCount += 1;

          return connection;
        }),
        compiler: PgClient.makeCompiler(),
        driver,
        spanAttributes: [],
      }).pipe(Effect.provide(Reactivity.layer));

      return {
        getReservedCount: () => reservedCount,
        layer: Layer.effect(SqlClient.SqlClient, clientEffect),
        statements,
      };
    };

    const pgFake = makeFakeSqlLayer("pg");
    const pgValue = await Effect.runPromise(
      withAdvisoryLock("oauth_refresh:pg_test_1", Effect.succeed("pg_ok")).pipe(
        Effect.provide(pgFake.layer),
      ),
    );
    expect(pgValue).toBe("pg_ok");
    expect(pgFake.getReservedCount()).toBe(1);
    expect(pgFake.statements).toEqual([
      "SELECT pg_advisory_lock(hashtextextended($1, 0))",
      "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
    ]);

    const pgliteFake = makeFakeSqlLayer("pglite");
    const pgliteValue = await Effect.runPromise(
      withAdvisoryLock("oauth_refresh:pglite_test_1", Effect.succeed("pglite_ok")).pipe(
        Effect.provide(pgliteFake.layer),
      ),
    );
    expect(pgliteValue).toBe("pglite_ok");
    expect(pgliteFake.getReservedCount()).toBe(0);
    expect(pgliteFake.statements).toEqual([]);
  });

  it("strictly serializes concurrent rotating-token refreshes per accountRefId with zero overlap", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const activeRef = yield* Ref.make(0);
        const maxActiveRef = yield* Ref.make(0);
        const completedRef = yield* Ref.make(0);

        const task = withAdvisoryLock(
          "oauth_refresh:conn_tiktok_rotating_1",
          Effect.gen(function* () {
            const current = yield* Ref.updateAndGet(activeRef, (count) => count + 1);
            yield* Ref.update(maxActiveRef, (maximum) => Math.max(maximum, current));
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;
            yield* Ref.update(completedRef, (count) => count + 1);
            yield* Ref.update(activeRef, (count) => count - 1);
          }),
        );

        yield* Effect.all(
          Array.from({ length: 10 }, () => task),
          { concurrency: "unbounded" },
        );

        return {
          completed: yield* Ref.get(completedRef),
          maxActive: yield* Ref.get(maxActiveRef),
        };
      }),
    );

    expect(result.completed).toBe(10);
    expect(result.maxActive).toBe(1);
  });

  it("reports X targets as not included for a Free Cloud workspace, and not when self-hosted", async () => {
    const xIssueCodes = async (billingEnabled: boolean) => {
      const { dispose, handler } = HttpRouter.toWebHandler(makeServerLayer(billingEnabled));
      try {
        const response = await handler(
          new Request("https://api.peal.example/v1/posts/validate", {
            body: JSON.stringify({
              parts: [{ text: "No link here" }],
              targets: [
                { platform: "x", targetId: "tgt_x" },
                { platform: "bluesky", targetId: "tgt_bsky" },
              ],
            }),
            headers: { authorization: "Bearer sk_pf_1", "content-type": "application/json" },
            method: "POST",
          }),
        );
        expect(response.status).toBe(200);
        const { data } = Schema.decodeUnknownSync(ValidateEnvelope)(await response.json());
        return data.issues.map((issue) => `${issue.targetId}:${issue.code}`);
      } finally {
        await dispose();
      }
    };

    expect(await xIssueCodes(true)).toEqual(["tgt_x:X_POSTS_NOT_INCLUDED"]);
    expect(await xIssueCodes(false)).toEqual([]);
  });

  it("validates TikTok disclosures, X link cost warnings, YouTube HumanSession approval, and CORS Idempotency-Key", async () => {
    const { dispose, handler } = HttpRouter.toWebHandler(makeServerLayer());

    try {
      // Pre-flight validation detects TikTok branded+SELF_ONLY violation, X link cost warning, and YouTube HumanSession notice
      const response = await handler(
        new Request("https://api.peal.example/v1/posts/validate", {
          body: JSON.stringify({
            parts: [{ text: "Check https://peal.social for the launch!" }],
            targets: [
              {
                options: {
                  brandContent: true,
                  commercialContent: true,
                  platform: "tiktok",
                  privacyLevel: "SELF_ONLY",
                },
                platform: "tiktok",
                targetId: "tgt_tt",
              },
              { platform: "x", targetId: "tgt_x" },
              { platform: "youtube", targetId: "tgt_yt" },
            ],
          }),
          headers: { authorization: "Bearer sk_pf_1", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(response.status).toBe(200);
      const body = Schema.decodeUnknownSync(ValidateEnvelope)(await response.json());
      expect(body.data.valid).toBe(false);
      expect(
        body.data.issues.some((issue) => issue.code === "tiktok_branded_content_cannot_be_private"),
      ).toBe(true);
      expect(
        body.data.warnings.some((warning) => warning.code === "X_LINK_POST_COST_WARNING"),
      ).toBe(true);
      expect(
        body.data.warnings.some((warning) => warning.code === "YOUTUBE_HUMAN_APPROVAL_REQUIRED"),
      ).toBe(true);

      // Create a YouTube draft post so approval acts on a real post aggregate
      const createPostRes = await handler(
        new Request("https://api.peal.example/v1/CreatePost", {
          body: JSON.stringify({
            commandId: "cmd_pf_create_yt_1",
            consistency: "strong",
            input: {
              idempotencyKey: "idem_pf_yt_1",
              parts: [{ mediaIds: [], text: "YouTube launch video" }],
              postId: "post_yt_1",
              targets: [
                {
                  platform: "youtube",
                  socialAccountId: "sa_yt_pf_1",
                  targetId: "tgt_yt_pf_1",
                },
              ],
              workspaceId: wsId,
            },
          }),
          headers: {
            authorization: "Bearer sk_pf_1",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(createPostRes.status).toBe(200);

      // Missing post returns 404 even for an interactive human session
      const missingApprove = await handler(
        new Request("https://api.peal.example/v1/posts/post_does_not_exist/approve", {
          body: JSON.stringify({ revision: 0 }),
          headers: {
            "content-type": "application/json",
            authorization: "Bearer human_pf_session",
            origin: "https://app.peal.example",
          },
          method: "POST",
        }),
      );
      expect(missingApprove.status).toBe(404);

      // API key is rejected with 403 HUMAN_SESSION_REQUIRED on POST /v1/posts/:postId/approve
      const apiKeyApprove = await handler(
        new Request("https://api.peal.example/v1/posts/post_yt_1/approve", {
          body: JSON.stringify({ revision: 0 }),
          headers: { authorization: "Bearer sk_pf_1", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(apiKeyApprove.status).toBe(403);

      // Interactive human session succeeds and commits ReviewPost in domain
      const humanApprove = await handler(
        new Request("https://api.peal.example/v1/posts/post_yt_1/approve", {
          body: JSON.stringify({ revision: 0 }),
          headers: {
            "content-type": "application/json",
            authorization: "Bearer human_pf_session",
            origin: "https://app.peal.example",
          },
          method: "POST",
        }),
      );
      expect(humanApprove.status).toBe(200);
      const approved = Schema.decodeUnknownSync(ApproveEnvelope)(await humanApprove.json());
      expect(approved.data.status).toBe("approved");
      expect(approved.data.approvedBy).toBe("usr_preflight_owner");

      // CORS preflight permits Idempotency-Key header
      const cors = await handler(
        new Request("https://api.peal.example/v1/posts/validate", {
          headers: {
            "access-control-request-headers": "authorization, content-type, idempotency-key",
            "access-control-request-method": "POST",
            origin: "https://app.peal.example",
          },
          method: "OPTIONS",
        }),
      );
      expect(cors.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(
        "idempotency-key",
      );
    } finally {
      await dispose();
    }
  });
});
