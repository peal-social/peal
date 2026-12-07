import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { makeMemoryBrowserStorage } from "#browser/storage.ts";
import {
  forgetConnectionEffect,
  pendingWorkspaceEffect,
  rememberConnectionEffect,
} from "#channels/pending-connection.ts";

const workspaceId = "5b1c5f7e-3d2a-4c1b-9e8f-7a6b5c4d3e2f";

describe("the connection a tab started", () => {
  it.effect("is remembered for its platform until forgotten", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* Effect.gen(function* () {
        yield* rememberConnectionEffect({ platform: "mastodon", workspaceId });

        expect(yield* pendingWorkspaceEffect("mastodon")).toBe(workspaceId);
        expect(yield* pendingWorkspaceEffect("bluesky")).toBeNull();

        yield* forgetConnectionEffect;

        expect(yield* pendingWorkspaceEffect("mastodon")).toBeNull();
      }).pipe(Effect.provide(mem.layer));
    }),
  );

  it.effect("reads as none when the tab stored something else", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* mem.session.set("peal.channels.pending-connection", "{not json");

      const workspace = yield* pendingWorkspaceEffect("mastodon").pipe(Effect.provide(mem.layer));

      expect(workspace).toBeNull();
    }),
  );
});
