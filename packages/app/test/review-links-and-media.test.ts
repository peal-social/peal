import { assert, describe, it } from "@effect/vitest";
import { maxReviewBatchPosts } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { hydrateLiveWorkspaceDetailed } from "../src/api/DomainRpcClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  CreateReviewBatchCommand,
  HydrateWorkspaceCommand,
  InviteMemberCommand,
} from "../src/app/AppCommands.ts";
import { renderMainWorkspaceRoute } from "../src/app/views/AppWorkspaceRouter.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SamplePost, SampleWorkspace } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { liveBrowser, withLiveBrowser } from "./live-browser.ts";

const appLayer = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_links", workspaceId: "ws_northstar" }),
  );

const sampleWorkspace = (): SampleWorkspace => {
  const workspace = makeInitialWorkspaceSnapshot().workspaces[0];
  assert.isDefined(workspace);

  return workspace;
};

const publishStory = Effect.gen(function* () {
  const snapshot = makeInitialWorkspaceSnapshot();
  const workspace = sampleWorkspace();
  const story = yield* Story.make(App, {
    route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
  }).pipe(Effect.provide(appLayer(`/${workspace.slug}/publish`)));
  story.loaded("persistedWorkspace", snapshot);

  return { path: `/${workspace.slug}/publish`, story, workspace };
});

describe("review links hold a bounded number of posts", () => {
  it.effect("shares posts in review first, then drafts by date, and says how many", () =>
    Effect.gen(function* () {
      const { path, story, workspace } = yield* publishStory;
      const [template] = workspace.posts;
      assert.isDefined(template);
      const post = (id: string, status: SamplePost["status"], scheduledAt: string | null) => ({
        ...template,
        id,
        scheduledAt,
        status,
      });
      const drafts = Array.from({ length: maxReviewBatchPosts }, (_, index) =>
        post(`draft_${String(index)}`, "draft", null),
      );
      const posts = [
        post("draft_late", "draft", "2026-12-30T10:00:00.000Z"),
        ...drafts,
        post("draft_soon", "draft", "2026-12-28T10:00:00.000Z"),
        post("published", "published", "2026-12-01T10:00:00.000Z"),
        post("review_1", "inReview", null),
      ];
      story.send(
        AppMessage.WorkspaceHydratedRemote({
          hydrationSeq: 0,
          loadedSections: ["posts"],
          syncDrafts: false,
          workspace: { ...workspace, posts, postsSynced: true },
        }),
      );
      withLiveBrowser(path, () => {
        story.send(AppMessage.OpenedReviewBatchPreview());
        const postIds = [
          "review_1",
          "draft_soon",
          "draft_late",
          ...drafts.map(({ id }) => id),
        ].slice(0, maxReviewBatchPosts);
        assert.strictEqual(
          story.model.toasts.at(-1)?.title,
          `Sharing ${String(maxReviewBatchPosts)} of ${String(maxReviewBatchPosts + 3)} posts`,
        );
        story.resolve(
          CreateReviewBatchCommand.make({
            postIds,
            title: `Posts from ${workspace.name}`,
            workspaceId: workspace.id,
          }),
          {
            data: {
              expiresAtIso: "2026-12-30T00:00:00.000Z",
              reviewBatchId: "rvb_1",
              reviewUrl: "https://app.peal.example/review/rev_1",
              token: "rev_1",
            },
            ok: true,
          },
        );
        assert.strictEqual(story.model.toasts.at(-1)?.title, "Review link copied");
      });
    }),
  );
});

describe("invitations go to one address", () => {
  it.effect("explains a wrong address and keeps the dialog open, without sending", () =>
    Effect.gen(function* () {
      const { path, story, workspace } = yield* publishStory;
      withLiveBrowser(path, () => {
        story.send(AppMessage.OpenedModal({ modal: "inviteMember" }));
        for (const email of ["dana@client", "a@x.example, b@x.example", "Dana <a@x.example>"]) {
          story.send(AppMessage.ChangedInviteEmail({ email }));
          story.send(AppMessage.InvitedMember());
          assert.strictEqual(story.model.toasts.at(-1)?.title, "Invitation not sent");
          assert.strictEqual(story.model.activeModal, "inviteMember");
          assert.strictEqual(story.model.inviteEmail, email);
          assert.deepStrictEqual(
            story.model.snapshot.workspaces[0]?.invitations,
            workspace.invitations,
          );
        }

        const invite = InviteMemberCommand.make({
          email: "dana@client.example",
          role: story.model.inviteRole,
          workspaceId: workspace.id,
        });
        story.send(AppMessage.ChangedInviteEmail({ email: "dana@client.example" }));
        story.send(AppMessage.InvitedMember());
        assert.isTrue(story.model.modalSubmitting);

        story.resolve(invite, { error: "Your role doesn't allow this.", ok: false, status: 403 });
        assert.strictEqual(story.model.toasts.at(-1)?.title, "Invitation not sent");
        assert.strictEqual(story.model.activeModal, "inviteMember");
        assert.strictEqual(story.model.inviteEmail, "dana@client.example");
        story.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: [],
          workspace,
        });

        story.send(AppMessage.InvitedMember());
        story.resolve(invite, { data: { invitationId: "inv_1" }, ok: true });
        assert.strictEqual(story.model.activeModal, "none");
        // The daily mail limit can hold the mail back, so nothing here says it was sent.
        assert.strictEqual(
          story.model.toasts.at(-1)?.title,
          "Invitation created for dana@client.example",
        );
        assert.include(story.model.toasts.at(-1)?.description, "copy the link");
        const { account } = story.model.snapshot;
        story.resolve(
          HydrateWorkspaceCommand.make({
            billingEnabled: true,
            userEmail: account.email,
            userId: account.id ?? "",
            userName: account.name,
            userTwoFactorEnabled: account.mfaEnabled,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            workspaceSlug: workspace.slug,
          }),
          { error: null, failedSections: [], loadedSections: [], workspace },
        );
      });
    }),
  );
});

const RpcRequest = Schema.fromJsonString(
  Schema.Struct({ id: Schema.Union([Schema.String, Schema.Finite]), tag: Schema.String }),
);

const remoteAsset = (id: string) => ({
  byteSize: 10,
  contentType: "image/png",
  createdAtIso: "2026-12-01T00:00:00.000Z",
  fileName: `${id}.png`,
  id,
  objectKey: `workspaces/ws_links/media/${id}/${id}.png`,
  publicUrl: `https://media.peal.example/${id}.png`,
});

interface RemoteTargetExtra {
  readonly options?: { readonly coverMediaId: string; readonly platform: string };
  readonly overrideParts?: ReadonlyArray<{
    readonly mediaIds: readonly string[];
    readonly text: string;
  }>;
}

const targetOf = (extra: RemoteTargetExtra) => ({
  platform: "instagram",
  socialAccountId: "sa_ig",
  targetId: "tgt_ig",
  ...extra,
});

const summaryOf = (
  status: string,
  {
    mediaId,
    targets,
  }: { readonly mediaId: string; readonly targets: ReadonlyArray<ReturnType<typeof targetOf>> },
) => ({
  partCount: 1,
  parts: [{ mediaIds: [mediaId], text: "Copy" }],
  previewText: "Copy",
  scheduledAt: null,
  status,
  targetCount: targets.length,
  targets,
  timeZone: null,
});

// Both posts get the same title, which a card must cope with.
const remotePosts = {
  post_draft: summaryOf("draft", { mediaId: "med_draft", targets: [targetOf({})] }),
  post_review: summaryOf("inReview", {
    mediaId: "med_logo",
    targets: [
      targetOf({
        options: { coverMediaId: "med_cover", platform: "instagram" },
        overrideParts: [{ mediaIds: ["med_new", "med_own"], text: "Own" }],
      }),
    ],
  }),
};

/** Answers the app's own requests; `mediaList` is what the media library returns. */
const makeBackend = (mediaList: readonly string[] | null) => {
  const lookups: string[] = [];
  const respond = (body: string, status = 200) =>
    new Response(body, { headers: { "content-type": "application/json" }, status });
  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const href = input instanceof Request ? input.url : String(input);
    const url = new URL(href, "https://app.peal.example");
    if (url.pathname.startsWith("/rpc")) {
      const lines = (await new Response(init?.body ?? null).text()).trim().split("\n");
      const replies = lines.map((line) => {
        const request = Schema.decodeSync(RpcRequest)(line);
        const value = request.tag.includes("WorkspacePosts") ? { posts: remotePosts } : null;

        return JSON.stringify({
          _tag: "Exit",
          exit: { _tag: "Success", value },
          requestId: request.id,
        });
      });

      return new Response(`${replies.join("\n")}\n`, {
        headers: { "content-type": "application/ndjson" },
      });
    }
    if (url.pathname.includes("/api/media/")) {
      const ids = url.searchParams.get("ids");
      if (ids !== null) {
        lookups.push(ids);

        return respond(JSON.stringify({ mediaAssets: ids.split(",").map(remoteAsset) }));
      }

      return mediaList === null
        ? respond("{}", 500)
        : respond(JSON.stringify({ mediaAssets: mediaList.map(remoteAsset) }));
    }

    return respond("{}", 404);
  };

  return { answer, lookups };
};

// The app's HTTP client keeps the first `fetch` it sees, so one stand-in serves every test.
let answerRequest: ReturnType<typeof makeBackend>["answer"] | null = null;

const standInFetch =
  (original: typeof fetch): typeof fetch =>
  (input, init) =>
    answerRequest !== null ? answerRequest(input, init) : original(input, init);

const hydrateWith = (mediaList: readonly string[] | null) =>
  Effect.gen(function* () {
    yield* liveBrowser("/links/publish");
    const backend = makeBackend(mediaList);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const original = globalThis.fetch;
        globalThis.fetch = standInFetch(original);
        answerRequest = backend.answer;

        return original;
      }),
      (original) =>
        Effect.sync(() => {
          globalThis.fetch = original;
          answerRequest = null;
        }),
    );
    const result = yield* Effect.promise(() =>
      hydrateLiveWorkspaceDetailed(
        "ws_links",
        makeEmptyWorkspaceRecord({ id: "ws_links", name: "Links", slug: "links" }),
        { email: "maya@links.example", id: "usr_maya", name: "Maya", twoFactorEnabled: false },
      ),
    );

    return { ...backend, ...result };
  }).pipe(Effect.scoped);

describe("posts in review can use any file of the workspace", () => {
  it.effect("looks up only the files that the media list left out", () =>
    Effect.gen(function* () {
      const { lookups, workspace } = yield* hydrateWith(["med_new"]);
      assert.deepStrictEqual(lookups, ["med_logo,med_own,med_cover"]);
      assert.deepStrictEqual(
        workspace.mediaAssets.map(({ id }) => id),
        ["med_new"],
      );
      assert.deepStrictEqual(
        workspace.reviewMedia?.map(({ id }) => id),
        ["med_logo", "med_own", "med_cover"],
      );
    }),
  );

  it.effect("still loads them when the media list fails, so the post can be approved", () =>
    Effect.gen(function* () {
      const hydrated = yield* hydrateWith(null);
      assert.include(hydrated.failedSections, "media");
      assert.deepStrictEqual(hydrated.lookups, ["med_logo,med_new,med_own,med_cover"]);

      const { story, workspace } = yield* publishStory;
      const approveButtonWith = (reviewMedia: SampleWorkspace["reviewMedia"]) =>
        Effect.gen(function* () {
          story.send(
            AppMessage.WorkspaceHydratedRemote({
              hydrationSeq: 0,
              loadedSections: ["posts"],
              syncDrafts: false,
              workspace: {
                ...workspace,
                posts: hydrated.workspace.posts,
                postsSynced: true,
                reviewMedia,
              },
            }),
          );
          const { model } = story;
          const [shown] = model.snapshot.workspaces;
          assert.isDefined(shown);
          const Page = Html.component({
            message: AppMessage,
            model: Schema.Null,
            name: "PublishPageProbe",
          }).make({
            init: ($) => $.set(null),
            update: ($) => $.model,
            view: (h) =>
              h.div.children(
                renderMainWorkspaceRoute(h, {
                  model,
                  runtimeHostPrefix: "",
                  runtimeMcpUrl: "",
                  workspace: shown,
                }),
              ),
          });
          const { html } = yield* HtmlServer.renderToHtml(Page, {});
          const button = /<button[^>]*>Approve<\/button>/u.exec(html)?.[0] ?? "";
          assert.isNotEmpty(button);

          return button;
        });

      const withoutFiles = yield* approveButtonWith([]);
      assert.include(withoutFiles, 'aria-disabled="true"');
      const withFiles = yield* approveButtonWith(hydrated.workspace.reviewMedia);
      assert.notInclude(withFiles, 'aria-disabled="true"');
    }),
  );
});
