import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import {
  HydrateWorkspaceCommand,
  OpenBillingPortalCommand,
  StartSocialOAuthCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import { findWorkspaceByAddress, workspaceAddressOf } from "../src/state/WorkspaceAddress.ts";
import type { SampleWorkspace } from "../src/state/WorkspaceData.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const workspace = (id: string, slug: string): SampleWorkspace => ({
  ...makeEmptyWorkspaceRecord({ id, name: "Acme", slug }),
  summaryOnly: false,
});

const first = workspace("ws_a", "acme");
const second = workspace("ws_b", "acme");

describe("the address of a workspace", () => {
  it("always leads back to it, and stays the same when the person joins another one", () => {
    // A workspace that isn't loaded yet has its ID as its slug.
    const slugs = (id: string) => ["acme", "beta", "demo", id];
    const lists = slugs("ws_a").flatMap((firstSlug) =>
      slugs("ws_b").flatMap((secondSlug) =>
        slugs("ws_c").map((thirdSlug) => [
          workspace("ws_a", firstSlug),
          workspace("ws_b", secondSlug),
          workspace("ws_c", thirdSlug),
        ]),
      ),
    );

    for (const workspaces of lists) {
      const label = workspaces.map(({ slug }) => slug).join(", ");
      const addresses = workspaces.map((item) => workspaceAddressOf({ workspaces }, item));
      assert.deepStrictEqual(
        addresses.map((address) => findWorkspaceByAddress(workspaces, address)?.id),
        ["ws_a", "ws_b", "ws_c"],
        label,
      );
      assert.notInclude(addresses, "demo", label);

      const before = workspaces.slice(0, 2);
      for (const item of before) {
        const address = workspaceAddressOf({ workspaces: before }, item);
        assert.strictEqual(findWorkspaceByAddress(workspaces, address)?.id, item.id, label);
      }
    }
  });

  it("is the slug while that is enough", () => {
    const workspaces = [first, second, workspace("ws_c", "beta")];
    assert.deepStrictEqual(
      workspaces.map((item) => workspaceAddressOf({ workspaces }, item)),
      ["acme", "ws_b", "beta"],
    );
    const named = [workspace("beta", "acme"), workspace("ws_c", "beta")];
    assert.strictEqual(
      workspaceAddressOf({ workspaces: named }, workspace("ws_c", "beta")),
      "ws_c",
    );
    const demo = makeDemoWorkspaceSnapshot();
    assert.deepStrictEqual(
      demo.workspaces.map((item) => workspaceAddressOf(demo, item)),
      ["demo"],
    );
  });
});

describe("two workspaces with the same slug", () => {
  const signedIn = (address: string) =>
    Effect.gen(function* () {
      const route = AppRoute.Publish({ params: { workspace: address }, search: {} });
      const story = yield* Story.make(App, { route }).pipe(
        Effect.provide([
          Router.memory({ routes: AppRoute, url: `/${address}/publish` }),
          WorkspaceSnapshotQuery.layerSample,
          makeAppPersistenceLayer({ userId: "user_1", workspaceId: "ws_a" }),
        ]),
      );
      story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      yield* liveBrowser(`/${address}/publish`);
      story.send(
        AppMessage.BrowserSessionHydrated({
          authenticated: true,
          billingEnabled: false,
          email: "maya@northstar.example",
          githubEnabled: false,
          googleEnabled: false,
          name: "Maya",
          oauthProviders: null,
          sessionEpoch: story.model.sessionEpoch,
          sessions: [],
          twoFactorEnabled: false,
          userId: "user_1",
          workspaces: [first, second],
        }),
      );
      story.loaded("persistedWorkspace", story.model.snapshot);

      return story;
    });

  it.effect("stay apart when switching, paying and connecting an account", () =>
    Effect.gen(function* () {
      const story = yield* signedIn("acme");
      assert.strictEqual(story.model.snapshot.activeWorkspaceId, "ws_a");

      story.send(AppMessage.SelectedWorkspace({ workspaceId: "ws_b" }));
      const chosen = { params: { workspace: "ws_b" } };
      story.resolve(AppNavigation.WorkspaceIndex.push(chosen), "navigated");
      const hydrated = () =>
        story.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: [],
          workspace: second,
        });
      hydrated();
      story.loaded("persistedWorkspace", story.model.snapshot);
      story.send(AppMessage.ChangedRoute({ route: AppRoute.Publish(chosen) }));
      assert.strictEqual(story.model.snapshot.activeWorkspaceId, "ws_b");

      story.send(AppMessage.OpenedBillingPortal());
      story.resolve(
        OpenBillingPortalCommand.make({ workspaceAddress: "ws_b", workspaceId: "ws_b" }),
        { error: "Stop here.", ok: false },
      );
      hydrated();
      story.send(AppMessage.ConnectedClientPlatform({ platform: "threads" }));
      story.resolve(
        StartSocialOAuthCommand.make({
          platform: "threads",
          returnTo: "https://app.peal.example/ws_b/settings/connections?connected=threads",
          workspaceId: "ws_b",
        }),
        { error: "Stop here.", ok: false },
      );
      hydrated();
    }).pipe(Effect.scoped),
  );

  it.effect("open again from their own address", () =>
    Effect.gen(function* () {
      const story = yield* signedIn("ws_b");
      assert.strictEqual(story.model.snapshot.activeWorkspaceId, "ws_b");
    }).pipe(Effect.scoped),
  );
});
