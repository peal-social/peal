import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { ProductAnalytics } from "../src/ProductAnalytics/ProductAnalytics.ts";
import { ProductAnalyticsErasureFailed } from "../src/ProductAnalytics/ProductAnalyticsErasureFailed.ts";
import { workspaceSubject } from "../src/ProductAnalytics/ProductEvent.ts";
import { browser, join, signUp } from "./accounts.ts";
import { ports } from "./support.ts";

const servedWith = (productAnalytics: Layer.Layer<ProductAnalytics>) => {
  const host = pealInMemory({ productAnalytics });
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
        }),
      ),
    ),
  );
};

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean, times = 100) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("25 millis"), until: done, times }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

describe("ErasureLive product analytics wiring", () => {
  it.live("invokes ProductAnalytics.forget on workspace erasure", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const spy = Layer.succeed(
        ProductAnalytics,
        ProductAnalytics.of({
          enabled: true,
          capture: () => Effect.void,
          identifyGroup: () => Effect.void,
          forget: (distinctIds) =>
            Effect.sync(() => {
              calls.push([...distinctIds]);
              return "deleted" as const;
            }),
        }),
      );

      yield* Effect.gen(function* () {
        const owner = yield* signUp("owner-ws-pa");
        const workspaceId = WorkspaceId.make("ws-pa-erase");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("ws-pa-erase") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);

        yield* access
          .DeleteWorkspace(
            { workspaceId, name: "Synthetic workspace" },
            { headers: browser(owner, workspaceId), consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const internal = yield* AccessInternalApi.Client;
        yield* waitFor(
          internal.Standing.get(workspaceId, { atLeast: [] }),
          (roster) => Object.keys(roster?.members ?? {}).length === 0,
        );
        yield* waitFor(
          Effect.sync(() => calls.length),
          (count) => count > 0,
          40,
        );
        assert.isTrue(
          calls.some(
            (ids) => ids.includes(workspaceId) && ids.includes(workspaceSubject(workspaceId)),
          ),
          `expected workspaceId and workspace:<id> to be forgotten, got ${JSON.stringify(calls)}`,
        );
      }).pipe(Effect.provide(servedWith(spy)));
    }),
  );

  it.live("invokes ProductAnalytics.forget on account erasure", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const spy = Layer.succeed(
        ProductAnalytics,
        ProductAnalytics.of({
          enabled: true,
          capture: () => Effect.void,
          identifyGroup: () => Effect.void,
          forget: (distinctIds) =>
            Effect.sync(() => {
              calls.push([...distinctIds]);
              return "deleted" as const;
            }),
        }),
      );

      yield* Effect.gen(function* () {
        const owner = yield* signUp("owner-acct-pa");
        const workspaceId = WorkspaceId.make("ws-acct-pa");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("ws-acct-pa") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const member = yield* join(workspaceId, "editor", "editor-acct-pa");

        yield* access
          .CloseAccount(
            { userId: UserId.make(member.userId) },
            { headers: browser(member), consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const internal = yield* AccessInternalApi.Client;
        yield* waitFor(
          internal.Standing.get(workspaceId, { atLeast: [] }),
          (roster) => roster?.members[member.userId] === undefined,
        );
        yield* waitFor(
          Effect.sync(() => calls.some((ids) => ids.includes(member.userId))),
          (found) => found,
          40,
        );
        assert.isTrue(
          calls.some((ids) => ids.includes(member.userId)),
          `expected userId ${member.userId} to be forgotten, got ${JSON.stringify(calls)}`,
        );
      }).pipe(Effect.provide(servedWith(spy)));
    }),
  );

  it.live(
    "completes workspace and account erasure resiliently when ProductAnalytics.forget fails",
    () =>
      Effect.gen(function* () {
        const calls: Array<ReadonlyArray<string>> = [];
        const failing = Layer.succeed(
          ProductAnalytics,
          ProductAnalytics.of({
            enabled: true,
            capture: () => Effect.void,
            identifyGroup: () => Effect.void,
            forget: (distinctIds) =>
              Effect.sync(() => {
                calls.push([...distinctIds]);
              }).pipe(
                Effect.andThen(
                  ProductAnalyticsErasureFailed.make({ cause: { _tag: "Forbidden" } }),
                ),
              ),
          }),
        );

        yield* Effect.gen(function* () {
          const owner = yield* signUp("owner-resilient-pa");
          const workspaceId = WorkspaceId.make("ws-resilient-pa");
          const access = yield* AccessApi.Client;
          yield* access
            .CreateWorkspace(
              { workspaceId, name: "Synthetic workspace", slug: Slug.make("ws-resilient-pa") },
              { headers: browser(owner), consistency: "strong" },
            )
            .pipe(Effect.orDie);

          // Closing sole owner's account deletes the workspace AND closes the account.
          yield* access
            .CloseAccount(
              { userId: UserId.make(owner.userId) },
              { headers: browser(owner), consistency: "strong" },
            )
            .pipe(Effect.orDie);

          yield* waitFor(
            Effect.sync(
              () =>
                calls.some((ids) => ids.includes(owner.userId)) &&
                calls.some(
                  (ids) => ids.includes(workspaceId) && ids.includes(workspaceSubject(workspaceId)),
                ),
            ),
            (both) => both,
            80,
          );
          const internal = yield* AccessInternalApi.Client;
          yield* waitFor(
            internal.Standing.get(workspaceId, { atLeast: [] }),
            (roster) => Object.keys(roster?.members ?? {}).length === 0,
          );
        }).pipe(Effect.provide(servedWith(failing)));
      }),
  );
});
