import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { HydrateWorkspaceCommand, RevokeReviewBatchCommand } from "../src/app/AppCommands.ts";
import { renderMainWorkspaceRoute } from "../src/app/views/AppWorkspaceRouter.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { withLiveBrowser } from "./live-browser.ts";

type BatchStatus = "completed" | "open" | "revoked";

const screens = [
  {
    name: "the queue view",
    path: "/northstar/publish?view=queue",
    route: AppRoute.Publish({ params: { workspace: "northstar" }, search: { view: "queue" } }),
  },
  {
    name: "Overview",
    path: "/northstar",
    route: AppRoute.WorkspaceIndex({ params: { workspace: "northstar" } }),
  },
];

const reviewBatchId = "rvb_shared";
const revokeButton = HtmlLocator.role("button", { name: "Revoke" });

/** The app with one review batch, and its page as a scene that says which batch it was asked to revoke. */
const openScreen = ({ path, route }: (typeof screens)[number], status: BatchStatus) =>
  Effect.gen(function* () {
    const snapshot = makeInitialWorkspaceSnapshot();
    const [sample] = snapshot.workspaces;
    assert.isDefined(sample);
    const story = yield* Story.make(App, { route }).pipe(
      Effect.provide([
        Router.memory({ routes: AppRoute, url: path }),
        WorkspaceSnapshotQuery.layerSample,
        makeAppPersistenceLayer("user_revoke", sample.id),
      ]),
    );
    story.loaded("persistedWorkspace", snapshot);
    story.send(
      AppMessage.WorkspaceHydratedRemote({
        hydrationSeq: 0,
        loadedSections: ["reviews"],
        syncDrafts: false,
        workspace: {
          ...sample,
          reviewBatches: [
            {
              decidedCount: 2,
              expiresAtLabel: "Jan 20, 2027",
              id: reviewBatchId,
              postCount: 2,
              status,
              title: "Shared with a client",
            },
          ],
        },
      }),
    );

    const { model } = story;
    const [workspace] = model.snapshot.workspaces;
    assert.isDefined(workspace);
    const Page = Html.component({
      message: AppMessage,
      model: Schema.NullOr(Schema.String),
      name: "WorkspacePageProbe",
    }).make({
      init: ($) => $.set(null),
      update: ($, message) =>
        message._tag === "RevokedReviewBatch" ? $.set(message.reviewBatchId) : $.model,
      view: (h, revokedId) =>
        h.div.children(
          h.p.children(`Asked to revoke ${revokedId ?? "nothing"}`),
          renderMainWorkspaceRoute(h, {
            model,
            runtimeHostPrefix: "",
            runtimeMcpUrl: "",
            workspace,
          }),
        ),
    });

    return { page: yield* HtmlScene.make(Page, {}), path, story, workspaceId: workspace.id };
  });

describe("a review link can be revoked for as long as it opens", () => {
  for (const screen of screens) {
    for (const status of ["open", "completed"] as const) {
      it.effect(`revokes a batch that is ${status} from ${screen.name}`, () =>
        Effect.gen(function* () {
          const { page, path, story, workspaceId } = yield* openScreen(screen, status);
          page.click(revokeButton);
          page.expect(Locator.text(`Asked to revoke ${reviewBatchId}`)).toExist();

          withLiveBrowser(path, () => {
            story.send(AppMessage.RevokedReviewBatch({ reviewBatchId }));
            story.resolve(RevokeReviewBatchCommand.make({ reviewBatchId, workspaceId }), {
              data: undefined,
              ok: true,
            });
            const [workspace] = story.model.snapshot.workspaces;
            assert.isDefined(workspace);
            story.resolve(HydrateWorkspaceCommand, {
              error: null,
              failedSections: [],
              loadedSections: ["reviews"],
              workspace,
            });
          });
          assert.strictEqual(
            story.model.snapshot.workspaces[0]?.reviewBatches?.[0]?.status,
            "revoked",
          );
        }),
      );
    }

    it.effect(`offers no second revoke from ${screen.name}`, () =>
      Effect.gen(function* () {
        const { page } = yield* openScreen(screen, "revoked");
        page.expect(revokeButton).toBeAbsent();
      }),
    );
  }
});
