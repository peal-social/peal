import { describe, expect, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { LiveReadRecheckInterval, SessionLive } from "../src/auth/AuthService.ts";
import { startMemoryServer } from "./support/memory-server.ts";

interface ChunkWaiter {
  readonly done: Deferred.Deferred<void>;
  readonly needle: string;
}

const ws = "ws_live";
const recheck = Duration.millis(40);

const sessionLayer = SessionLive.pipe(
  Layer.provide(Layer.succeed(LiveReadRecheckInterval, recheck)),
);

/** Opens `GET /v1/WorkspacePosts/{ws}/watch` and gathers what it sends until it ends. */
const startWatching = Effect.gen(function* () {
  const server = yield* startMemoryServer({ sessionLayer });
  yield* server.signIn("person", "usr_owner");
  yield* server.signIn("owner", "usr_owner", { id: ws, role: "owner" });
  yield* server.auth.registerApiKey({
    apiKeyId: ApiKeyId.make("key_live"),
    revoked: false,
    role: "editor",
    scopes: ["workspace:read"],
    secret: "live_key",
    userId: UserId.make("usr_editor"),
    workspaceId: WorkspaceId.make(ws),
  });
  yield* server.createWorkspace("person", { id: ws, name: "Live", ownerId: "usr_owner" });

  const watch = (token: string) =>
    Effect.gen(function* () {
      const received = { text: "" };
      const waiters: ChunkWaiter[] = [];

      const response = yield* Effect.promise((signal) =>
        server.handler(
          new Request(`https://api.peal.example/v1/WorkspacePosts/${ws}/watch`, {
            headers: { authorization: `Bearer ${token}` },
            signal,
          }),
        ),
      );

      expect(response.status).toBe(200);
      const { body } = response;

      if (body === null) {
        return yield* Effect.die("the stream has no body");
      }

      const fiber = yield* Stream.fromReadableStream({
        evaluate: () => body,
        onError: (cause) => cause,
      }).pipe(
        Stream.decodeText(),
        Stream.runForEach((chunk) =>
          Effect.gen(function* () {
            received.text += chunk;

            for (let i = waiters.length - 1; i >= 0; i -= 1) {
              const waiter = waiters[i];

              if (waiter !== undefined && received.text.includes(waiter.needle)) {
                waiters.splice(i, 1);
                yield* Deferred.succeed(waiter.done, undefined);
              }
            }
          }),
        ),
        Effect.forkScoped,
      );

      const waitFor = (needle: string) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<void>();

          if (received.text.includes(needle)) {
            return Option.some(undefined);
          }

          waiters.push({ done, needle });

          return yield* Deferred.await(done).pipe(Effect.timeoutOption("2 seconds"));
        });

      return {
        ended: Fiber.await(fiber).pipe(Effect.timeoutOption("2 seconds")),
        received,
        waitFor,
      };
    });

  const createPost = (postId: string) =>
    server.send("owner", "CreatePost", {
      idempotencyKey: postId,
      parts: [{ mediaIds: [], text: `Text of ${postId}` }],
      postId,
      targets: [{ platform: "linkedin", socialAccountId: "soc_1", targetId: `tgt_${postId}` }],
      workspaceId: ws,
    });

  return { ...server, createPost, watch };
});

describe("a live read", () => {
  it.live("keeps going while its caller has access", () =>
    Effect.gen(function* () {
      const server = yield* startWatching;
      const { received, waitFor } = yield* server.watch("live_key");
      yield* Effect.sleep(Duration.times(recheck, 5));
      expect((yield* server.createPost("post_later")).status).toBe(200);
      expect((yield* waitFor("post_later"))._tag).toBe("Some");

      expect(received.text).toContain("post_later");
      expect(received.text).not.toContain("NotSignedIn");
    }).pipe(Effect.scoped),
  );

  it.live("ends once its API key is revoked, before it sends anything newer", () =>
    Effect.gen(function* () {
      const server = yield* startWatching;
      const { ended, received } = yield* server.watch("live_key");
      yield* server.auth.revokeApiKey(WorkspaceId.make(ws), ApiKeyId.make("key_live"));

      expect((yield* ended)._tag).toBe("Some");
      expect((yield* server.createPost("post_secret")).status).toBe(200);
      yield* Effect.sleep(Duration.times(recheck, 2));
      expect(received.text).toContain("NotSignedIn");
      expect(received.text).not.toContain("post_secret");
    }).pipe(Effect.scoped),
  );

  it.live("ends once its member has another role", () =>
    Effect.gen(function* () {
      const server = yield* startWatching;
      yield* server.signIn("member", "usr_member", { id: ws, role: "editor" });
      const { ended } = yield* server.watch("member");
      yield* server.signIn("member", "usr_member", { id: ws, role: "approver" });

      expect((yield* ended)._tag).toBe("Some");
    }).pipe(Effect.scoped),
  );
});
