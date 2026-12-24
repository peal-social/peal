import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as TestClock from "effect/testing/TestClock";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  scheduleDueXPost,
  seedConnectionWorkspace,
  seedXAccount,
  xConfig,
} from "./connection-harness.ts";

const workspaceId = WorkspaceId.make("ws_lapsed");
const ACCOUNT = "soc_lapsed";
const POST = "post_lapsed";
const TEN_MINUTES_MS = 600_000;

const renewed = jsonReply({
  access_token: "tok_new",
  expires_in: 7200,
  refresh_token: "ref_new",
});

/**
 * A due post on an X account whose token expired while the server was down. X renews the login as
 * `renewal` says, and takes posts with the new token only.
 */
const withLapsedAccount = <E, R>(
  input: { readonly expiresInMs?: number; readonly renewal: () => FakeHttpReply },
  use: (server: {
    readonly calls: readonly string[];
    readonly drain: Effect.Effect<unknown>;
    readonly expectState: (wanted: {
      readonly account: string;
      readonly post: string;
    }) => Effect.Effect<void, never, typeof PealApi.Client.Identifier>;
  }) => Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_800_000_000_000);
    const calls: string[] = [];
    const { runtime, sharedLayer } = yield* makeConnectionHarness({
      config: { billingEnabled: false, ...xConfig },
      onOutbound: (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/2/oauth2/token") {
          calls.push("renew");

          return input.renewal();
        }
        if (pathname !== "/2/tweets") {
          return jsonReply({});
        }
        const authorization = request.headers["authorization"] ?? "";
        calls.push(authorization);

        return authorization === "Bearer tok_new"
          ? jsonReply({ data: { id: "1", text: "x" } })
          : jsonReply({ status: 401, title: "Unauthorized" }, 401);
      },
    });
    const headers = Headers.fromInput({ authorization: "Bearer lapsed_owner" });

    return yield* Effect.gen(function* () {
      yield* seedConnectionWorkspace({ prefix: "lapsed", tier: "pro", workspaceId });
      const socialAccountId = yield* seedXAccount({
        accountId: ACCOUNT,
        expiresInMs: input.expiresInMs ?? -TEN_MINUTES_MS,
        oauthClientId: "x_peal_client",
        prefix: "lapsed",
        workspaceId,
      });
      yield* scheduleDueXPost({
        postId: POST,
        prefix: "lapsed",
        socialAccountId,
        text: "Hello",
        workspaceId,
      });
      yield* runtime.control.drain;

      yield* use({
        calls,
        drain: runtime.control.drain,
        expectState: (wanted) =>
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const posts = yield* peal.WorkspacePosts.get(workspaceId, { headers });
            const accounts = yield* peal.WorkspaceConnections.get(workspaceId, { headers });

            expect({
              account: accounts?.connections[ACCOUNT]?.status,
              post: posts?.posts[POST]?.status,
            }).toEqual(wanted);
          }).pipe(Effect.orDie),
      });
    }).pipe(Effect.provide(sharedLayer));
  }).pipe(Effect.scoped);

describe("a post that is due after its account's token has expired", () => {
  it.effect("goes out with a renewed login", () =>
    withLapsedAccount({ renewal: () => renewed }, ({ calls, drain, expectState }) =>
      Effect.gen(function* () {
        // What the server does when it starts: every loop runs its first round at once.
        yield* Effect.all([runPostDispatchOnce(), runTokenHealthOnce()], { concurrency: 2 });
        yield* drain;

        expect(calls).toEqual(["renew", "Bearer tok_new"]);
        yield* expectState({ account: "active", post: "published" });
      }),
    ),
  );

  it.effect("renews a token that ends within the minutes publishing can take", () =>
    withLapsedAccount(
      { expiresInMs: 60_000, renewal: () => renewed },
      ({ calls, drain, expectState }) =>
        Effect.gen(function* () {
          yield* runPostDispatchOnce();
          yield* drain;

          expect(calls).toEqual(["renew", "Bearer tok_new"]);
          yield* expectState({ account: "active", post: "published" });
        }),
    ),
  );

  it.effect("waits when the network can't renew the login for now", () => {
    let isDown = true;

    return withLapsedAccount(
      { renewal: () => (isDown ? { body: "", status: 503 } : renewed) },
      ({ calls, drain, expectState }) =>
        Effect.gen(function* () {
          yield* runPostDispatchOnce();
          yield* drain;
          expect(calls).toEqual(["renew"]);
          yield* expectState({ account: "active", post: "publishing" });

          isDown = false;
          yield* TestClock.adjust("2 minutes");
          yield* runPostDispatchOnce();
          yield* drain;
          expect(calls).toEqual(["renew", "renew", "Bearer tok_new"]);
          yield* expectState({ account: "active", post: "published" });
        }),
    );
  });

  it.effect("fails, and asks for a reconnect, when the network refuses to renew the login", () =>
    withLapsedAccount(
      { renewal: () => jsonReply({ error: "invalid_grant" }, 400) },
      ({ calls, drain, expectState }) =>
        Effect.gen(function* () {
          yield* runPostDispatchOnce();
          yield* drain;

          expect(calls).toEqual(["renew", `Bearer tok_${ACCOUNT}`]);
          yield* expectState({ account: "needsReconnect", post: "failed" });
        }),
    ),
  );
});
