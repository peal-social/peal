import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  forgetAdSignInEffect,
  pendingAdWorkspaceEffect,
  rememberAdSignInEffect,
  signInErrorOf,
} from "#ads/sign-in.ts";
import { RouteRefused } from "#api/server-route.ts";
import { makeMemoryBrowserStorage } from "#browser/storage.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const fbAccountId = SocialAccountId.make("sa_00000000000000000000000000000001");

describe("Route search params and connect helpers", () => {
  it("parses reconnect, inbox view, and callback query params", () => {
    const reconnect = AppRoute.resolve(`/${wsId}/channels/new/facebook?reconnect=${fbAccountId}`);

    assert.strictEqual(Option.isSome(reconnect), true);

    if (Option.isSome(reconnect) && reconnect.value.route._tag === "WorkspaceChannelsNewPlatform") {
      assert.strictEqual(reconnect.value.route.params.platform, "facebook");
      assert.strictEqual(reconnect.value.route.search.reconnect, fbAccountId);
    }

    const messages = AppRoute.resolve(`/${wsId}/inbox?view=messages`);

    assert.strictEqual(Option.isSome(messages), true);

    if (Option.isSome(messages) && messages.value.route._tag === "WorkspaceInbox") {
      assert.strictEqual(messages.value.route.search.view, "messages");
    }

    const callback = AppRoute.resolve(
      "/connect/facebook/callback?code=abc&state=xyz&iss=https%3A%2F%2Fbsky.social",
    );

    assert.strictEqual(Option.isSome(callback), true);

    if (Option.isSome(callback) && callback.value.route._tag === "ConnectPlatformCallback") {
      assert.strictEqual(callback.value.route.search.code, "abc");
      assert.strictEqual(callback.value.route.search.state, "xyz");
      assert.strictEqual(callback.value.route.search.iss, "https://bsky.social");
    }
  });

  it.effect("tracks pending ad sign-ins per network and maps refusals", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* Effect.gen(function* () {
        yield* forgetAdSignInEffect;
        assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), null);

        yield* rememberAdSignInEffect({ network: "meta", workspaceId: wsId });
        assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), wsId);
        assert.strictEqual(yield* pendingAdWorkspaceEffect("google"), null);

        yield* forgetAdSignInEffect;
        assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), null);
      }).pipe(Effect.provide(mem.layer));

      const refused = RouteRefused.make({ kind: "SignInFailed", reason: "refused" });
      const missingPermission = RouteRefused.make({ kind: "MissingPermission" });
      const boostsRunning = RouteRefused.make({ kind: "BoostsRunning" });

      assert.deepStrictEqual(signInErrorOf(refused), { key: "signInFailed", reason: "denied" });
      assert.deepStrictEqual(signInErrorOf(missingPermission), { key: "forbidden" });
      assert.deepStrictEqual(signInErrorOf(boostsRunning), { key: "boostsRunning" });
    }),
  );
});
