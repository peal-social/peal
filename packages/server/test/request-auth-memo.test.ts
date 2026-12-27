import { describe, expect, it } from "@effect/vitest";
import { humanMember, NotSignedIn } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";
import { RequestAuthMemo, resolveOncePerTurn } from "../src/auth/AuthContext.ts";
import { AuthService, AuthServiceMemory } from "../src/auth/AuthService.ts";
import { startMemoryServer } from "./support/memory-server.ts";

type AuthMemo = NonNullable<Context.Service.Shape<typeof RequestAuthMemo>>;

const makeMemo = (): AuthMemo => new Map();

const memberOf = (workspaceId: string, userId: string) =>
  humanMember(WorkspaceId.make(workspaceId), UserId.make(userId), "owner", true, {
    email: `${userId}@peal.example`,
    emailVerified: true,
  });

const headersOf = (authorization: string, workspaceId?: string) =>
  Headers.fromInput({
    authorization,
    ...(workspaceId === undefined ? {} : { "x-peal-workspace-id": workspaceId }),
  });

const rpcRequest = (tag: string, payload: Schema.JsonObject, id: string): Schema.JsonObject => ({
  _tag: "Request",
  headers: [],
  id,
  payload,
  tag,
});

describe("RequestAuthMemo in-flight coalescing", () => {
  it.live("coalesces 10 concurrent reads in one request turn into 1 auth lookup", () =>
    Effect.gen(function* () {
      const lookups = yield* Ref.make(0);
      const started = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const expected = memberOf("ws_batch", "usr_owner");

      const resolve = resolveOncePerTurn(() =>
        Effect.gen(function* () {
          yield* Ref.update(lookups, (count) => count + 1);
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(gate);

          return expected;
        }),
      );

      const memo = makeMemo();
      const headers = headersOf("Bearer session_synthetic_batch", "ws_batch");

      const fibers = yield* Effect.forEach(
        Array.from({ length: 10 }, (_, index) => index),
        () =>
          Effect.forkScoped(resolve(headers).pipe(Effect.provideService(RequestAuthMemo, memo)), {
            startImmediately: true,
          }),
        { concurrency: 1 },
      );

      yield* Deferred.await(started);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);

      const actors = yield* Effect.forEach(fibers, Fiber.join, { concurrency: "unbounded" });
      const lookupCount = yield* Ref.get(lookups);

      expect(lookupCount).toBe(1);
      expect(actors).toHaveLength(10);
      for (const actor of actors) {
        expect(actor).toEqual(expected);
      }
    }).pipe(Effect.scoped),
  );

  it.live("keeps the other 9 callers succeeding with 1 lookup when the first caller cancels", () =>
    Effect.gen(function* () {
      const lookups = yield* Ref.make(0);
      const started = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const expected = memberOf("ws_cancel_first", "usr_owner");

      const resolve = resolveOncePerTurn(() =>
        Effect.gen(function* () {
          yield* Ref.update(lookups, (count) => count + 1);
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(gate);

          return expected;
        }),
      );

      const memo = makeMemo();
      const headers = headersOf("Bearer session_synthetic_cancel_first", "ws_cancel_first");

      const first = yield* Effect.forkScoped(
        resolve(headers).pipe(Effect.provideService(RequestAuthMemo, memo)),
        { startImmediately: true },
      );
      yield* Deferred.await(started);

      const rest = yield* Effect.forEach(
        Array.from({ length: 9 }, (_, index) => index),
        () =>
          Effect.forkScoped(resolve(headers).pipe(Effect.provideService(RequestAuthMemo, memo)), {
            startImmediately: true,
          }),
        { concurrency: 1 },
      );
      yield* Effect.yieldNow;

      yield* Fiber.interrupt(first);
      yield* Deferred.succeed(gate, undefined);

      const actors = yield* Effect.forEach(rest, Fiber.join, { concurrency: "unbounded" });
      const lookupCount = yield* Ref.get(lookups);

      expect(lookupCount).toBe(1);
      expect(actors).toHaveLength(9);
      for (const actor of actors) {
        expect(actor).toEqual(expected);
      }
    }).pipe(Effect.scoped),
  );

  it.live(
    "abandons the in-flight lookup when every caller cancels without poisoning the memo",
    () =>
      Effect.gen(function* () {
        const lookups = yield* Ref.make(0);
        const hang = yield* Ref.make(true);
        const started = yield* Deferred.make<void>();
        const abandoned = yield* Deferred.make<void>();
        const expected = memberOf("ws_cancel_all", "usr_owner");

        const resolve = resolveOncePerTurn(() =>
          Effect.gen(function* () {
            yield* Ref.update(lookups, (count) => count + 1);
            if (yield* Ref.get(hang)) {
              yield* Deferred.succeed(started, undefined);

              return yield* Effect.never.pipe(
                Effect.onInterrupt(() => Deferred.succeed(abandoned, undefined)),
              );
            }

            return expected;
          }),
        );

        const memo = makeMemo();
        const headers = headersOf("Bearer session_synthetic_cancel_all", "ws_cancel_all");

        const callers = yield* Effect.forEach(
          Array.from({ length: 10 }, (_, index) => index),
          () =>
            Effect.forkScoped(resolve(headers).pipe(Effect.provideService(RequestAuthMemo, memo)), {
              startImmediately: true,
            }),
          { concurrency: 1 },
        );

        yield* Deferred.await(started);
        yield* Effect.yieldNow;
        yield* Effect.forEach(callers, Fiber.interrupt, { concurrency: "unbounded" });
        yield* Deferred.await(abandoned);
        const abandonedLookups = yield* Ref.get(lookups);
        expect(abandonedLookups).toBe(1);

        yield* Ref.set(hang, false);
        const recovered = yield* resolve(headers).pipe(
          Effect.provideService(RequestAuthMemo, memo),
        );
        const totalLookups = yield* Ref.get(lookups);

        expect(recovered).toEqual(expected);
        expect(totalLookups).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.live("keeps lookups isolated across different workspaces and credentials", () =>
    Effect.gen(function* () {
      const lookups = yield* Ref.make(0);
      const resolve = resolveOncePerTurn((headers) =>
        Effect.gen(function* () {
          yield* Ref.update(lookups, (count) => count + 1);
          const workspaceId = headers["x-peal-workspace-id"] ?? "ws_default";
          const userId =
            headers["authorization"] === "Bearer session_synthetic_b" ? "usr_b" : "usr_a";

          return memberOf(workspaceId, userId);
        }),
      );

      const memo = makeMemo();
      const wsAUserA = headersOf("Bearer session_synthetic_a", "ws_a");
      const wsBUserA = headersOf("Bearer session_synthetic_a", "ws_b");
      const wsAUserB = headersOf("Bearer session_synthetic_b", "ws_a");

      const [first, second, third, repeatFirst] = yield* Effect.all(
        [resolve(wsAUserA), resolve(wsBUserA), resolve(wsAUserB), resolve(wsAUserA)],
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(RequestAuthMemo, memo));

      const lookupCount = yield* Ref.get(lookups);

      expect(lookupCount).toBe(3);
      expect(first).toEqual(memberOf("ws_a", "usr_a"));
      expect(second).toEqual(memberOf("ws_b", "usr_a"));
      expect(third).toEqual(memberOf("ws_a", "usr_b"));
      expect(repeatFirst).toEqual(first);
    }),
  );

  it.live("runs fresh after memo.clear() and when RequestAuthMemo is undefined", () =>
    Effect.gen(function* () {
      const lookups = yield* Ref.make(0);
      const revoked = yield* Ref.make(false);
      const expected = memberOf("ws_clear", "usr_owner");

      const resolve = resolveOncePerTurn(() =>
        Effect.gen(function* () {
          yield* Ref.update(lookups, (count) => count + 1);
          if (yield* Ref.get(revoked)) {
            return yield* new NotSignedIn();
          }

          return expected;
        }),
      );

      const memo = makeMemo();
      const headers = headersOf("Bearer key_synthetic_clear", "ws_clear");

      const first = yield* resolve(headers).pipe(Effect.provideService(RequestAuthMemo, memo));
      const second = yield* resolve(headers).pipe(Effect.provideService(RequestAuthMemo, memo));
      const memoizedLookups = yield* Ref.get(lookups);
      expect(first).toEqual(expected);
      expect(second).toEqual(expected);
      expect(memoizedLookups).toBe(1);

      // Clearing the memo (as RequestLimits `askingAnew` does) forces a fresh lookup.
      yield* Ref.set(revoked, true);
      memo.clear();
      const afterClear = yield* resolve(headers).pipe(
        Effect.provideService(RequestAuthMemo, memo),
        Effect.exit,
      );
      const afterClearLookups = yield* Ref.get(lookups);
      expect(Exit.isFailure(afterClear)).toBe(true);
      expect(afterClearLookups).toBe(2);

      // Without RequestAuthMemo (as live-read rechecks run), every lookup goes straight through.
      yield* Ref.set(revoked, false);
      const uncachedFirst = yield* resolve(headers).pipe(
        Effect.provideService(RequestAuthMemo, undefined),
      );
      const uncachedSecond = yield* resolve(headers).pipe(
        Effect.provideService(RequestAuthMemo, undefined),
      );
      const totalLookups = yield* Ref.get(lookups);
      expect(uncachedFirst).toEqual(expected);
      expect(uncachedSecond).toEqual(expected);
      expect(totalLookups).toBe(4);
    }),
  );

  it.live("resolves auth once inside a batched 10-read /rpc HTTP turn", () =>
    Effect.gen(function* () {
      const lookups = yield* Ref.make(0);
      const workspace = "ws_rpc_coalesce";

      const countingAuthLayer = Layer.effect(
        AuthService,
        Effect.map(AuthService, (inner) => ({
          ...inner,
          resolveHeaders: resolveOncePerTurn((headers) =>
            Ref.update(lookups, (count) => count + 1).pipe(
              Effect.andThen(Effect.sleep("10 millis")),
              Effect.andThen(inner.resolveHeaders(headers)),
            ),
          ),
        })),
      ).pipe(Layer.provide(AuthServiceMemory));

      const server = yield* startMemoryServer({ authLayer: countingAuthLayer });
      yield* server.signIn("person", "usr_owner");
      yield* server.signIn("owner", "usr_owner", { id: workspace, role: "owner" });
      yield* server.createWorkspace("person", {
        id: workspace,
        name: "Coalesce",
        ownerId: "usr_owner",
      });

      // Reset counter after workspace setup.
      yield* Ref.set(lookups, 0);

      const batch = Array.from({ length: 10 }, (_, index) =>
        rpcRequest("WorkspaceMembers.get", { key: workspace }, String(index)),
      );
      const response = yield* server.rpc("owner", batch);

      const lookupCount = yield* Ref.get(lookups);

      expect(response.status).toBe(200);
      expect(response.text.match(/"_tag":"Success"/gu)).toHaveLength(10);
      // 1 lookup in RequestLimits admission + 1 shared lookup across all 10 RPC reads after askingAnew clears the memo.
      expect(lookupCount).toBe(2);
    }).pipe(Effect.scoped),
  );
});
