import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { App } from "../src/App.ts";
import { AppMessage } from "../src/app/handlers/shared.ts";
import { buildAppCommandItems } from "../src/app/views/AppCommandItems.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SamplePost } from "../src/state/WorkspaceData.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const firstOf = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`first(${locator.description})`, (root) => Locator.all(root, locator).slice(0, 1));

const postStatusFor = (index: number): SamplePost["status"] => {
  if (index === 1950) {
    return "failed";
  }

  return index % 2 === 0 ? "scheduled" : "published";
};

const scheduledAtLabelFor = (index: number): string => {
  if (index === 1950) {
    return "Wed, Dec 16 · 09:30";
  }

  if (index === 1949) {
    return "StaleLabelOnly";
  }

  return "Thu, Jan 1 · 19:00";
};

const makeManyPosts = (count: number): readonly SamplePost[] =>
  Array.from({ length: count }, (_, index) => ({
    dayOfWeek: "Wed",
    draftPreservedOnFailure: true,
    failureReason: null,
    firstComment: "",
    id: `post_scale_${String(index)}`,
    instagramFormat: "feed",
    linkedAdCampaignId: null,
    liveVerified: false,
    liveVerifiedNote: null,
    mediaIds: [],
    platforms: index === 1950 ? ["bluesky"] : ["linkedin", "threads"],
    scheduledAt:
      index === 1950
        ? "2026-12-16T14:30:00.000Z"
        : new Date(Date.UTC(2026, 0, 1) + (index % 365) * 86_400_000).toISOString(),
    scheduledAtLabel: scheduledAtLabelFor(index),
    sortOrder: index,
    status: postStatusFor(index),
    text: `Synthetic campaign copy for post ${String(index)}`,
    threadFollowUp: "",
    tiktokMode: "directPost",
    title: index === 1950 ? "Milestone post 1950 launch recap" : `Campaign update ${String(index)}`,
    xOverrideText: "",
  }));

const makeLargePrimaryWorkspace = (postCount: number) => {
  const base = makeInitialWorkspaceSnapshot();
  const primary = base.workspaces[0];
  assert.isDefined(primary);

  return {
    ...primary,
    posts: makeManyPosts(postCount),
    timezone: "America/New_York",
  };
};

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

describe("App Cmd+K Command Palette with large post counts", () => {
  it.live(
    "bounds rendered post options on open with 2,000 posts while preserving navigation and finding post #1,950 on search",
    () =>
      Effect.gen(function* () {
        const largePrimary = makeLargePrimaryWorkspace(2000);
        const play = yield* HtmlPlay.make(App, {
          route: AppRoute.WorkspaceIndex({ params: { workspace: "northstar" } }),
        });

        play.root.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 0,
            syncDrafts: false,
            workspace: largePrimary,
          }),
        );

        const closedModel = play.root.model();
        assert.isDefined(closedModel);
        assert.isFalse(closedModel.commandPaletteOpen);
        assert.deepStrictEqual(buildAppCommandItems(closedModel, largePrimary, false, 0), []);

        const searchTrigger = firstOf(HtmlLocator.role("button", { name: /^Search$/u }));
        yield* play.click(searchTrigger);

        const searchBox = HtmlLocator.role("combobox", { name: "Search commands and posts" });
        yield* play.expect(searchBox).toExist();

        // 21 static (7 Navigation + 10 Settings + 4 Actions) + 1 other workspace + 25 capped posts = 47 options (not 2,022)
        const allOptions = HtmlLocator.role("option");
        yield* play.expect(allOptions).toHaveCount(47);

        // Navigation, settings, actions, and top posts remain present; post #1,950 is outside the initial slice
        yield* play.expect(HtmlLocator.role("option", { name: /^Overview/u })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: /^New post/u })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: /Manage connections/u })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: /Share review link/u })).toExist();
        yield* play.expect(HtmlLocator.role("option", { name: /Campaign update 0/u })).toExist();
        yield* play
          .expect(HtmlLocator.role("option", { name: /Milestone post 1950 launch recap/u }))
          .toBeAbsent();

        // Typing a query matching post #1,950 searches across ALL 2,000 posts and formats its timezone label
        yield* play.type(searchBox, "1950");
        const post1950Option = HtmlLocator.role("option", {
          name: /Milestone post 1950 launch recap/u,
        });
        yield* play.expect(allOptions).toHaveCount(1);
        yield* play.expect(post1950Option).toExist();
        yield* play.expect(post1950Option).toHaveAttribute("aria-selected", "true");
        yield* play.expect(HtmlLocator.role("option", { name: /Wed, Dec 16 · 09:30/u })).toExist();

        // Pressing Enter opens post #1,950 in the composer and closes the palette
        yield* play.keydown(searchBox, "Enter");
        assert.isFalse(play.root.model()?.commandPaletteOpen);
        assert.strictEqual(play.root.model()?.composerDraft.editingPostId, "post_scale_1950");
        assert.strictEqual(
          play.root.model()?.composerDraft.title,
          "Milestone post 1950 launch recap",
        );
      }).pipe(Effect.provide([TestHost.layer(), makeTestAppLayer("/northstar")])),
  );

  it.live(
    "finds deep posts by platform or status and navigates bounded options cleanly with ArrowDown/ArrowUp/Home/End",
    () =>
      Effect.gen(function* () {
        const largePrimary = makeLargePrimaryWorkspace(2000);
        const play = yield* HtmlPlay.make(App, {
          route: AppRoute.WorkspaceIndex({ params: { workspace: "northstar" } }),
        });

        play.root.send(
          AppMessage.WorkspaceHydratedRemote({
            hydrationSeq: 0,
            syncDrafts: false,
            workspace: largePrimary,
          }),
        );

        yield* play.click(firstOf(HtmlLocator.role("button", { name: /^Search$/u })));
        const searchBox = HtmlLocator.role("combobox", { name: "Search commands and posts" });
        const overviewOpt = HtmlLocator.role("option", { name: /^Overview/u });
        const lastBoundedPostOpt = HtmlLocator.role("option", { name: /Campaign update 24/u });

        // First option starts active; End jumps to last bounded post (#24); ArrowDown wraps back to Overview
        yield* play.expect(overviewOpt).toHaveAttribute("aria-selected", "true");
        yield* play.keydown(searchBox, "End");
        yield* play.expect(lastBoundedPostOpt).toHaveAttribute("aria-selected", "true");

        yield* play.keydown(searchBox, "ArrowDown");
        yield* play.expect(overviewOpt).toHaveAttribute("aria-selected", "true");

        // ArrowUp from first wraps cleanly to last bounded post (#24)
        yield* play.keydown(searchBox, "ArrowUp");
        yield* play.expect(lastBoundedPostOpt).toHaveAttribute("aria-selected", "true");

        // Home returns to first option
        yield* play.keydown(searchBox, "Home");
        yield* play.expect(overviewOpt).toHaveAttribute("aria-selected", "true");

        // Searching by platform unique to post #1,950 finds it across all 2,000 posts
        yield* play.type(searchBox, "bluesky");
        const post1950Opt = HtmlLocator.role("option", {
          name: /Milestone post 1950 launch recap/u,
        });
        yield* play.expect(post1950Opt).toExist();
        yield* play.expect(post1950Opt).toHaveAttribute("aria-selected", "true");

        // Searching by status unique to post #1,950 also finds it
        yield* play.type(searchBox, "failed");
        yield* play.expect(post1950Opt).toExist();
        yield* play.expect(post1950Opt).toHaveAttribute("aria-selected", "true");

        // Searching by formatted date label exercises the label verification branch
        yield* play.type(searchBox, "dec 16");
        yield* play.expect(HtmlLocator.role("option")).toHaveCount(1);
        yield* play.expect(post1950Opt).toExist();
        yield* play.expect(post1950Opt).toHaveAttribute("aria-selected", "true");

        // Searching with cross-field multi-word queries exercises the combined haystack branch
        yield* play.type(searchBox, "failed bluesky");
        yield* play.expect(HtmlLocator.role("option")).toHaveCount(1);
        yield* play.expect(post1950Opt).toExist();

        yield* play.type(searchBox, "recap posts");
        yield* play.expect(HtmlLocator.role("option")).toHaveCount(1);
        yield* play.expect(post1950Opt).toExist();

        // A stale scheduledAtLabel that differs from the workspace-timezone formatted meta is rejected
        yield* play.type(searchBox, "stalelabelonly");
        yield* play.expect(HtmlLocator.role("option")).toHaveCount(0);

        // Searching for a query matching all 2,000 posts stays capped at 25 post matches
        yield* play.type(searchBox, "campaign update");
        yield* play.expect(HtmlLocator.role("option")).toHaveCount(25);
        yield* play.keydown(searchBox, "End");
        yield* play.expect(lastBoundedPostOpt).toHaveAttribute("aria-selected", "true");
        yield* play.keydown(searchBox, "Enter");
        assert.strictEqual(play.root.model()?.composerDraft.editingPostId, "post_scale_24");
      }).pipe(Effect.provide([TestHost.layer(), makeTestAppLayer("/northstar")])),
  );
});
