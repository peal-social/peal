import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import {
  forgetAdSignInEffect,
  pendingAdWorkspaceEffect,
  rememberAdSignInEffect,
} from "#ads/sign-in.ts";
import {
  dropWorkspaceKeyEffect,
  forgetPersonKeysEffect,
  personKeyOf,
} from "#auth/person-storage.ts";
import { sessionNewsKey, tellOtherTabsEffect } from "#auth/session-news.ts";
import { keepSignedOutNoticeEffect, takeSignedOutNoticeEffect } from "#auth/signed-out-notice.ts";
import { BrowserStorage, makeMemoryBrowserStorage } from "#browser/storage.ts";
import {
  forgetConnectionEffect,
  pendingWorkspaceEffect,
  rememberConnectionEffect,
} from "#channels/pending-connection.ts";
import { pendingLinkEffect, rememberLinkEffect } from "#connect-link/pending-link.ts";
import { clearMeasurementStorageEffect } from "#measurement/sdk.ts";
import { tabsKey, tellTabsEffect } from "#measurement/tabs.ts";
import { clearDraftEffect, draftKeyOf, readDraftEffect, writeDraftEffect } from "#studio/draft.ts";
import type { StudioEdit } from "#studio/edit-document.ts";

const sampleEdit: StudioEdit = {
  output: { format: "mp4" },
  timeline: { tracks: [{ clips: [] }] },
};

describe("BrowserStorage Effect service", () => {
  it.effect("isolates per-person keys and forgets only the signed-out person", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* Effect.gen(function* () {
        const { local } = yield* BrowserStorage;

        yield* local.set(personKeyOf("studio-draft", { userId: "ada", workspaceId: "ws_1" }), "a1");
        yield* local.set(personKeyOf("agent-panel", { userId: "ada", workspaceId: "ws_2" }), "a2");
        yield* local.set(personKeyOf("studio-draft", { userId: "bob", workspaceId: "ws_1" }), "b1");
        yield* local.set("peal.studio-draft.ws_1", "legacy");

        yield* dropWorkspaceKeyEffect("studio-draft", "ws_1");
        yield* forgetPersonKeysEffect("ada");
      }).pipe(Effect.provide(mem.layer));

      assert.strictEqual(mem.localMap.has("peal.studio-draft.ws_1"), false);
      assert.strictEqual(
        mem.localMap.has(personKeyOf("studio-draft", { userId: "ada", workspaceId: "ws_1" })),
        false,
      );
      assert.strictEqual(
        mem.localMap.has(personKeyOf("agent-panel", { userId: "ada", workspaceId: "ws_2" })),
        false,
      );
      assert.strictEqual(
        mem.localMap.get(personKeyOf("studio-draft", { userId: "bob", workspaceId: "ws_1" })),
        "b1",
      );
    }),
  );

  it.effect("keeps and consumes signed-out notices once via session storage", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      const [first, second] = yield* Effect.gen(function* () {
        yield* keepSignedOutNoticeEffect("accountDeleted");

        const taken = yield* takeSignedOutNoticeEffect;
        const again = yield* takeSignedOutNoticeEffect;

        return [taken, again] as const;
      }).pipe(Effect.provide(mem.layer));

      assert.deepStrictEqual(first, Option.some("accountDeleted"));
      assert.deepStrictEqual(second, Option.none());
    }),
  );

  it.effect("writes and removes cross-tab session and measurement notices", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* Effect.gen(function* () {
        yield* tellOtherTabsEffect({ kind: "signedOut" });
        yield* tellTabsEffect({ kind: "signedOut" });
      }).pipe(Effect.provide(mem.layer));

      assert.strictEqual(mem.localMap.has(sessionNewsKey), false);
      assert.strictEqual(mem.localMap.has(tabsKey), false);
    }),
  );

  it.effect(
    "tracks pending ad sign-in, channel connection, and connect link in session storage",
    () =>
      Effect.gen(function* () {
        const mem = makeMemoryBrowserStorage();

        yield* Effect.gen(function* () {
          yield* rememberAdSignInEffect({ network: "meta", workspaceId: "ws_ads" });
          assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), "ws_ads");
          assert.strictEqual(yield* pendingAdWorkspaceEffect("google"), null);
          yield* forgetAdSignInEffect;
          assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), null);

          yield* rememberLinkEffect({ platform: "mastodon", token: "tok_link" });
          assert.strictEqual(yield* pendingLinkEffect("mastodon"), "tok_link");

          // Starting a member connection forgets any pending hosted connect link.
          yield* rememberConnectionEffect({ platform: "mastodon", workspaceId: "ws_ch" });
          assert.strictEqual(yield* pendingLinkEffect("mastodon"), null);
          assert.strictEqual(yield* pendingWorkspaceEffect("mastodon"), "ws_ch");

          yield* forgetConnectionEffect;
          assert.strictEqual(yield* pendingWorkspaceEffect("mastodon"), null);
        }).pipe(Effect.provide(mem.layer));
      }),
  );

  it.effect("round-trips Studio drafts and clears legacy workspace keys", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();
      const owner = { userId: "ada", workspaceId: "ws_studio" };

      yield* Effect.gen(function* () {
        const { local } = yield* BrowserStorage;

        yield* local.set("peal.studio-draft.ws_studio", "old-shared-draft");
        yield* writeDraftEffect(owner, sampleEdit);

        const loaded = yield* readDraftEffect(owner);

        assert.strictEqual(Option.isSome(loaded), true);
        assert.strictEqual(mem.localMap.has("peal.studio-draft.ws_studio"), false);

        yield* clearDraftEffect(owner);
        assert.strictEqual(Option.isNone(yield* readDraftEffect(owner)), true);
        assert.strictEqual(mem.localMap.has(draftKeyOf(owner)), false);
      }).pipe(Effect.provide(mem.layer));
    }),
  );

  it.effect("clears only PostHog SDK keys from local and session storage", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();

      yield* Effect.gen(function* () {
        const { local, session } = yield* BrowserStorage;

        yield* local.set("ph_proj_posthog", "1");
        yield* local.set("__ph_opt_in_out_proj", "1");
        yield* local.set("peal.keep", "keep");
        yield* session.set("ph_proj_session", "1");
        yield* session.set("peal.tab", "keep");

        yield* clearMeasurementStorageEffect;
      }).pipe(Effect.provide(mem.layer));

      assert.deepStrictEqual([...mem.localMap.keys()], ["peal.keep"]);
      assert.deepStrictEqual([...mem.sessionMap.keys()], ["peal.tab"]);
    }),
  );

  it.effect("ssrLayer stays empty and ignores writes without throwing", () =>
    Effect.gen(function* () {
      yield* keepSignedOutNoticeEffect("accountDeleted");
      assert.deepStrictEqual(yield* takeSignedOutNoticeEffect, Option.none());
      yield* rememberAdSignInEffect({ network: "meta", workspaceId: "ws_ssr" });
      assert.strictEqual(yield* pendingAdWorkspaceEffect("meta"), null);
    }).pipe(Effect.provide(BrowserStorage.ssrLayer)),
  );
});
