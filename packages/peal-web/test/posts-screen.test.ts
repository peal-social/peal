import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { SlugTaken } from "peal-domain-access/Workspace/CreateWorkspace.command";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { ApprovalChanged } from "peal-domain-publishing/Approval/ApprovalChanged.rejection";
import { InvalidTransition } from "peal-domain-publishing/Post/InvalidTransition.rejection";
import type { List as PublishingListQuery } from "peal-domain-publishing/Post/List.query";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { PostNotFound } from "peal-domain-publishing/Post/PostNotFound.rejection";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { ScheduleInPast } from "peal-domain-publishing/Post/SchedulePost.command";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { App } from "../src/App.ts";
import {
  makeAuthCommandsLayer,
  OfflineAuthCommandsLayer,
  SignOutCommand,
  VerifySessionCommand,
} from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import {
  makeMemoryIdbBackend,
  resetPurgeBarrierForTests,
  workspaceCachePrefix,
  type IdbBackend,
} from "../src/sync/idb-kvs.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const testUser = {
  id: "user-posts-test",
  email: "creator@example.com",
  name: "Alex Creator",
  image: null,
  impersonatedBy: null,
} as const;

const makeSignedInAuthLayer = (backend?: IdbBackend) =>
  Layer.mergeAll(
    backend === undefined ? OfflineAuthCommandsLayer : makeAuthCommandsLayer({ backend }),
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({ _tag: "Authenticated" as const, user: testUser }),
    ),
  );

const makeSignedOutAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() => Effect.succeed({ _tag: "Unauthenticated" as const })),
  );

const wsId = Schema.decodeSync(WorkspaceId)("ws-north");
const wsTwoId = Schema.decodeSync(WorkspaceId)("ws-south");
const northWorkspace: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("north-studio"),
  role: "owner",
  twoStepRequired: false,
};
const southWorkspace: Belonging = {
  workspaceId: wsTwoId,
  name: "South Brand",
  slug: Schema.decodeSync(Slug)("south-brand"),
  role: "owner",
  twoStepRequired: false,
};

const accIg = Schema.decodeSync(SocialAccountId)("acc-ig");
const accLi = Schema.decodeSync(SocialAccountId)("acc-li");
const sampleRoster = {
  [accIg]: {
    platform: "instagram",
    login: "instagramLogin",
    handle: "northstudio",
    displayName: "North Studio IG",
    avatarUrl: null,
    label: "Instagram Main",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-01T10:00:00Z"),
  },
  [accLi]: {
    platform: "linkedin",
    login: "linkedinPage",
    handle: "north-studio",
    displayName: "North Studio",
    avatarUrl: null,
    label: "LinkedIn Page",
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: DateTime.makeUnsafe("2026-01-02T10:00:00Z"),
  },
} satisfies Readonly<Record<string, RosterEntry>>;

describe("peal-web WorkspaceGate and live PostsScreen", () => {
  it.effect(
    "redirects signed-out visitors to /login, guides new users through CreateWorkspace onboarding (with SlugTaken recovery), and redirects stale slugs",
    () =>
      Effect.gen(function* () {
        // 1. Signed-out visitor hitting /north-studio/posts redirects cleanly to /login
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveText("Sign in to Peal");
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/posts" }),
            makeSignedOutAuthLayer(),
            makeTestWorkspaceDomainsLayer(),
          ]),
        );

        // 2. Signed-in user with 0 workspaces sees onboarding card, recovers from SlugTaken, then lands on Posts
        let workspaces: Array<Belonging> = [];
        let createdCalls = 0;

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces }),
            BySlug: ({ slug }: { readonly slug: string }) =>
              Effect.succeed(workspaces.find((ws) => ws.slug === slug) ?? northWorkspace),
            CreateWorkspace: (input: {
              readonly workspaceId: WorkspaceId;
              readonly name: string;
              readonly slug: Slug;
            }) => {
              createdCalls += 1;
              if (input.slug === "taken-slug") {
                return Effect.fail(new SlugTaken());
              }
              workspaces = [
                {
                  workspaceId: input.workspaceId,
                  name: input.name,
                  slug: input.slug,
                  role: "owner",
                  twoStepRequired: false,
                },
              ];
              return Effect.succeed({
                commandId: `cmd-create-ws-${createdCalls}`,
                reply: { members: {} },
                receipt: { stream: `Workspace/${input.workspaceId}`, version: 1 },
                commits: [{ stream: `Workspace/${input.workspaceId}`, version: 1 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play
            .expect(HtmlLocator.role("heading", { name: "Create your workspace" }))
            .toHaveText("Create your workspace");
          // No empty ghost alert before submit
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);

          // Typing name auto-derives slug; overriding slug to a taken slug scopes aria-invalid to slug only
          yield* play.type(HtmlLocator.label("Workspace name"), "North Studio");
          yield* play.expect(HtmlLocator.label("Workspace URL slug")).toHaveValue("north-studio");

          yield* play.type(HtmlLocator.label("Workspace URL slug"), "taken-slug");
          yield* play.click(HtmlLocator.role("button", { name: "Create workspace" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("That URL slug is already taken. Try another.");
          yield* play.expect(HtmlLocator.label("Workspace URL slug")).toHaveAttributes({
            "aria-invalid": "true",
            "aria-describedby": "workspace-form-error",
          });
          yield* play
            .expect(HtmlLocator.label("Workspace name"))
            .toHaveAttributes({ "aria-invalid": false, "aria-describedby": false });

          // Choosing an available slug creates workspace and enters live Posts screen
          yield* play.type(HtmlLocator.label("Workspace URL slug"), "north-studio");
          yield* play.click(HtmlLocator.role("button", { name: "Create workspace" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
          expect(createdCalls).toBe(2);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeSignedInAuthLayer(),
            domainsLayer,
          ]),
        );

        // 3. Visiting an unmatched slug redirects cleanly and exposes workspace switcher in DesktopRail
        const multiWsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace, southWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

          yield* play.click(HtmlLocator.role("button", { name: "Workspace menu" }));
          yield* play.expect(HtmlLocator.role("menuitem", { name: "North Studio" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("menuitem", { name: "South Brand" })).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/stale-slug/posts" }),
            makeSignedInAuthLayer(),
            multiWsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "loads live Posts with pagination, inspects full Details over frame-0 preview, and creates + schedules via QuickPostDialog without duplicating drafts on retry",
    () =>
      Effect.gen(function* () {
        const post1Id = Schema.decodeSync(PostId)("post-001");
        const post2Id = Schema.decodeSync(PostId)("post-002");
        const target1Id = Schema.decodeSync(PostTargetId)("tgt-001");
        const authorId = Schema.decodeSync(UserId)("user-posts-test");
        const futureAt = DateTime.makeUnsafe("2099-07-01T14:00:00Z");
        const createdAt = DateTime.makeUnsafe("2026-12-10T10:00:00Z");

        let rows: Array<PostRow> = [
          {
            postId: post1Id,
            workspaceId: wsId,
            status: "pendingApproval",
            result: null,
            scheduledAt: futureAt,
            createdAt,
            socialAccountIds: [accIg],
            tagIds: [],
            queueId: null,
            firstLine: "Autumn product drop announcement",
          },
        ];

        const page2Row: PostRow = {
          postId: post2Id,
          workspaceId: wsId,
          status: "draft",
          result: null,
          scheduledAt: null,
          createdAt: DateTime.makeUnsafe("2026-12-09T10:00:00Z"),
          socialAccountIds: [accLi],
          tagIds: [],
          queueId: null,
          firstLine: "Page two architecture deep dive",
        };

        const detailsById = new Map<string, PostState>([
          [
            post1Id,
            {
              _tag: "Created",
              workspaceId: wsId,
              authorId,
              content: {
                parts: [
                  {
                    text: "Autumn product drop announcement\nFull multi-line body loaded from PublishingUI.Details.",
                    media: [],
                    delaySeconds: 0,
                  },
                ],
              },
              targets: [
                {
                  targetId: target1Id,
                  socialAccountId: accIg,
                  round: 1,
                  liveParts: [],
                  calls: [],
                  dueAt: null,
                  status: { _tag: "Pending" },
                },
              ],
              revision: 1,
              requests: 1,
              approvedSubject: null,
              status: {
                _tag: "PendingApproval",
                schedule: { at: futureAt, timeZone: "UTC" as never },
                slot: null,
                month: "2099-07" as never,
                requestId: "req-42" as never,
                subjectHash: "hash-42",
                requestedBy: authorId,
                asker: "person",
              },
            },
          ],
        ]);

        let createPostCalls = 0;
        let schedulePostCalls = 0;
        const createdIds: Array<string> = [];

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: (
              _input: (typeof PublishingListQuery)["~input"],
              opts?: { readonly after?: string | undefined },
            ) =>
              Effect.succeed(
                opts?.after === "page-2"
                  ? { entries: [page2Row], cursor: null }
                  : { entries: rows, cursor: "page-2" },
              ),
            Details: {
              snapshot: (key: string) =>
                Effect.succeed({
                  state: detailsById.get(key) ?? ({ _tag: "Absent" } as const),
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            CreatePost: (input: {
              readonly postId: PostId;
              readonly workspaceId: WorkspaceId;
              readonly content: { readonly parts: ReadonlyArray<{ readonly text: string }> };
              readonly targets: ReadonlyArray<{ readonly socialAccountId: SocialAccountId }>;
            }) => {
              createPostCalls += 1;
              createdIds.push(input.postId);
              const firstLine = input.content.parts[0]?.text.split("\n")[0] ?? null;
              rows = [
                {
                  postId: input.postId,
                  workspaceId: input.workspaceId,
                  status: "draft",
                  result: null,
                  scheduledAt: null,
                  createdAt: DateTime.makeUnsafe("2026-12-12T10:00:00Z"),
                  socialAccountIds: input.targets.map((tgt) => tgt.socialAccountId),
                  tagIds: [],
                  queueId: null,
                  firstLine,
                },
                ...rows,
              ];
              return Effect.succeed({
                commandId: `cmd-create-${createPostCalls}`,
                reply: { signed: false, revision: 0, status: { _tag: "Draft" } },
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              });
            },
            SchedulePost: (input: { readonly postId: PostId }) => {
              schedulePostCalls += 1;
              if (schedulePostCalls === 1) {
                return Effect.fail(
                  new ScheduleInPast({
                    at: DateTime.makeUnsafe("2020-01-01T10:00:00Z"),
                    now: DateTime.makeUnsafe("2026-12-12T10:00:00Z"),
                  }),
                );
              }
              rows = rows.map((row) =>
                row.postId === input.postId
                  ? { ...row, status: "scheduled", scheduledAt: futureAt }
                  : row,
              );
              return Effect.succeed({
                commandId: `cmd-schedule-${schedulePostCalls}`,
                reply: { revision: 1, status: { _tag: "Scheduled" } },
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. Page 1 renders live PostRow with resolved Roster channel label
          yield* play
            .expect(HtmlLocator.role("button", { name: /Autumn product drop announcement/u }))
            .toHaveCount(1);
          yield* play.expect(Locator.text("Instagram Main")).toHaveCount(1);

          // 2. Load page 2 via Load more posts
          yield* play.click(HtmlLocator.role("button", { name: "Load more posts" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Page two architecture deep dive/u }))
            .toHaveCount(1);

          // 2b. Unified Collection keyboard shortcuts: Cmd+A selects all visible rows, surfaces `⌘ Actions` pill (no direct red Delete button), and opens contextual bulk actions in Command Palette
          yield* play.press("a", { meta: true });
          const selRegion = HtmlLocator.role("region", { name: "2 selected" });
          yield* play.expect(selRegion).toHaveCount(1);
          yield* play
            .expect(Locator.inside(selRegion, HtmlLocator.role("button", { name: "Actions" })))
            .toHaveCount(1);
          yield* play
            .expect(Locator.inside(selRegion, HtmlLocator.role("button", { name: "Delete" })))
            .toHaveCount(0);
          yield* play.click(
            Locator.inside(selRegion, HtmlLocator.role("button", { name: "Actions" })),
          );
          yield* play.expect(HtmlLocator.role("group", { name: "2 posts" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("option", { name: /Delete post/u })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("option", { name: /Clear selection/u }));
          yield* play.expect(selRegion).toHaveCount(0);
          yield* play.press("ArrowDown", { shift: true });
          yield* play.expect(selRegion).toHaveCount(1);
          yield* play.press("Escape");
          yield* play.expect(selRegion).toHaveCount(0);

          // 3. Clicking a row opens fullscreen PostDocumentEditor showing full PublishingUI.Details body + Approve action
          yield* play.click(
            HtmlLocator.role("button", { name: /Autumn product drop announcement/u }),
          );
          yield* play
            .expect(
              Locator.text(
                "Autumn product drop announcement\nFull multi-line body loaded from PublishingUI.Details.",
              ),
            )
            .toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "Approve post" })).toHaveCount(1);
          // Back to Posts list via breadcrumb
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));

          // 3b. Toggle Insights reuses the exact same SplitInspector shell (complementary aside, expand action, shared Close details)
          yield* play.click(HtmlLocator.role("button", { name: "Toggle Insights" }));
          const insightsAside = HtmlLocator.role("complementary", { name: "Insights" });
          yield* play.expect(insightsAside).toHaveCount(1);
          yield* play
            .expect(
              Locator.inside(
                insightsAside,
                HtmlLocator.role("button", { name: "Open full Insights" }),
              ),
            )
            .toHaveCount(1);
          yield* play.click(
            Locator.inside(insightsAside, HtmlLocator.role("button", { name: "Close details" })),
          );
          yield* play.expect(insightsAside).toHaveCount(0);

          // 4. Open QuickPostDialog via + New post inside <main>, validate empty submit, then create + schedule
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "New post" }),
            ),
          );
          yield* play.click(HtmlLocator.role("button", { name: "Publish now" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Write some text before saving your post.");

          yield* play.type(HtmlLocator.label("Post copy"), "Scheduled product launch post");
          yield* play.click(HtmlLocator.role("button", { name: "Channels" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: "LinkedIn Page" }));
          yield* play.click(HtmlLocator.role("button", { name: "Delivery" }));
          yield* play.click(HtmlLocator.role("button", { name: "Schedule" }));
          yield* play.click(HtmlLocator.role("button", { name: "Publish time" }));
          yield* play.type(HtmlLocator.role("textbox", { name: "Time" }), "14:30");
          yield* play.fire(HtmlLocator.role("textbox", { name: "Time" }), "keydown", {
            key: "Enter",
          });

          // First SchedulePost fails with ScheduleInPast -> alert displays, draft is NOT duplicated on retry
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Choose a valid future date and time.");
          expect(createPostCalls).toBe(1);
          expect(schedulePostCalls).toBe(1);

          // Retrying SchedulePost reuses the same createdPostId, closes the dialog, and opens fullscreen PostDocumentEditor
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Scheduled product launch post/u }))
            .toHaveCount(1);
          expect(createPostCalls).toBe(1);
          expect(schedulePostCalls).toBe(2);
          expect(createdIds.length).toBe(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/posts" }),
            makeSignedInAuthLayer(),
            domainsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "applies optimistic mutations in PostInspectorPanel, rolls back failures with visible alert, and purges only the revoked workspace cache on WorkspaceNotFound",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        const ws1Key = JSON.stringify([
          workspaceCachePrefix(testUser.id, wsId),
          "publishing/List",
          "{}",
        ]);
        const ws2Key = JSON.stringify([
          workspaceCachePrefix(testUser.id, wsTwoId),
          "publishing/List",
          "{}",
        ]);
        const freshCacheValue = (label: string) =>
          JSON.stringify({ value: [label], timestamp: 0, savedAt: 0 });
        const backend = makeMemoryIdbBackend(
          new Map([
            [ws1Key, freshCacheValue("ws-north-cached")],
            [ws2Key, freshCacheValue("ws-south-cached")],
          ]),
        );

        const postId = Schema.decodeSync(PostId)("post-opt");
        const targetId = Schema.decodeSync(PostTargetId)("tgt-opt");
        const authorId = Schema.decodeSync(UserId)("user-posts-test");
        const futureAt = DateTime.makeUnsafe("2099-08-01T10:00:00Z");

        const row: PostRow = {
          postId,
          workspaceId: wsId,
          status: "pendingApproval",
          result: null,
          scheduledAt: futureAt,
          createdAt: DateTime.makeUnsafe("2026-12-10T10:00:00Z"),
          socialAccountIds: [accIg],
          tagIds: [],
          queueId: null,
          firstLine: "Optimistic approval test post",
        };

        const detailsState: PostState = {
          _tag: "Created",
          workspaceId: wsId,
          authorId,
          content: {
            parts: [{ text: "Optimistic approval test post", media: [], delaySeconds: 0 }],
          },
          targets: [
            {
              targetId,
              socialAccountId: accIg,
              round: 1,
              liveParts: [],
              calls: [],
              dueAt: null,
              status: { _tag: "Pending" },
            },
          ],
          revision: 1,
          requests: 1,
          approvedSubject: null,
          status: {
            _tag: "PendingApproval",
            schedule: { at: futureAt, timeZone: "UTC" as never },
            slot: null,
            month: "2099-08" as never,
            requestId: "req-opt" as never,
            subjectHash: "hash-opt",
            requestedBy: authorId,
            asker: "person",
          },
        };

        const approveGate = yield* Deferred.make<void>();
        let revokedWorkspaces: Array<Belonging> = [northWorkspace, southWorkspace];
        let failUnscheduleWithRevocation = false;

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: revokedWorkspaces }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: [row], cursor: null }),
            Details: {
              snapshot: () => Effect.succeed({ state: detailsState, cursor: 1 }),
              watch: () => Stream.never,
            },
            ApprovePost: () =>
              Deferred.await(approveGate).pipe(
                Effect.flatMap(() => Effect.fail(new ApprovalChanged())),
              ),
            UnschedulePost: () => {
              if (failUnscheduleWithRevocation) {
                revokedWorkspaces = [southWorkspace];
                return Effect.fail(new WorkspaceNotFound());
              }
              return Effect.fail(
                new InvalidTransition({ status: "PendingApproval", action: "unschedule" }),
              );
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Open simplified SplitInspector via Details button so optimistic mutation + Dismiss error banner run in PostInspectorPanel
          yield* play.click(HtmlLocator.role("button", { name: "Details" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Approve post" })).toHaveCount(1);

          // Click Approve -> optimistic patch immediately switches status from Needs approval to Scheduled
          yield* play.click(HtmlLocator.role("button", { name: "Approve post" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Approve post" })).toHaveCount(0);

          // Server rejects with ApprovalChanged -> rolls back optimistic state and renders visible alert
          yield* Deferred.succeed(approveGate, undefined);
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("This action isn't available for the post's current status.");
          yield* play.expect(HtmlLocator.role("button", { name: "Approve post" })).toHaveCount(1);

          // Dismiss error banner
          yield* play.click(HtmlLocator.role("button", { name: "Dismiss error" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);

          // WorkspaceNotFound refusal purges ONLY ws-north IDB cache, keeping ws-south intact
          failUnscheduleWithRevocation = true;
          yield* play.click(HtmlLocator.role("button", { name: "Unschedule" }));
          yield* Effect.yieldNow;

          expect(backend.entries.has(ws1Key)).toBe(false);
          expect(backend.entries.has(ws2Key)).toBe(true);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/posts" }),
            makeSignedInAuthLayer(backend),
            domainsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "preserves g->c shell navigation precedence over single-key c, wires DesktopSidebar, Command Palette, and TabletSidebarDrawer actions, gates SignOut safely, and keeps public routes off /login",
    () =>
      Effect.gen(function* () {
        const signOutGate = yield* Deferred.make<void>();
        let signOutCalls = 0;
        const draftRow: PostRow = {
          postId: Schema.decodeSync(PostId)("post-draft-1"),
          workspaceId: wsId,
          status: "draft",
          result: null,
          scheduledAt: null,
          createdAt: DateTime.makeUnsafe("2026-12-10T10:00:00Z"),
          socialAccountIds: [accIg],
          tagIds: [],
          queueId: null,
          firstLine: "Draft preserved across palette compose",
        };
        const schedRow: PostRow = {
          postId: Schema.decodeSync(PostId)("post-sched-1"),
          workspaceId: wsId,
          status: "scheduled",
          result: null,
          scheduledAt: DateTime.makeUnsafe("2099-07-01T14:00:00Z"),
          createdAt: DateTime.makeUnsafe("2026-12-09T10:00:00Z"),
          socialAccountIds: [accLi],
          tagIds: [],
          queueId: null,
          firstLine: "Scheduled hidden on drafts tab",
        };
        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace, southWorkspace] }),
            BySlug: ({ slug }: { readonly slug: string }) =>
              Effect.succeed(slug === southWorkspace.slug ? southWorkspace : northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: [draftRow, schedRow], cursor: null }),
          },
        });

        const gatedAuthLayer = Layer.mergeAll(
          OfflineAuthCommandsLayer,
          OfflineConnectCommandsLayer,
          VerifySessionCommand.toLayer(() =>
            Effect.succeed({ _tag: "Authenticated" as const, user: testUser }),
          ),
          SignOutCommand.toLayer(() =>
            Effect.sync(() => {
              signOutCalls += 1;
            }).pipe(Effect.andThen(Deferred.await(signOutGate))),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

          // 1. Two-key `g` -> `c` navigates to Channels without opening QuickPostDialog
          yield* play.press("g");
          yield* play.press("c");
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connections" }))
            .toHaveText("Connections");
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);

          // 2. Clicking DesktopSidebar "New post" from Channels navigates to Posts and opens QuickPostDialog
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("navigation", { name: "Workspace navigation" }),
              HtmlLocator.role("button", { name: "New post" }),
            ),
          );
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);

          // 3. Single-key `c` on Posts opens QuickPostDialog
          yield* play.press("c");
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);

          // 4. Command Palette "New post" on Posts preserves active Drafts tab instead of wiping URL search
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "Drafts" }),
            ),
          );
          yield* play
            .expect(HtmlLocator.role("button", { name: /Scheduled hidden on drafts tab/u }))
            .toHaveCount(0);
          yield* play.press("k", { meta: true });
          yield* play.type(HtmlLocator.role("combobox", { name: "Command palette" }), "New post");
          yield* play.click(HtmlLocator.role("option", { name: /New post/u }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Close" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Scheduled hidden on drafts tab/u }))
            .toHaveCount(0);

          // 5. Command Palette switches to South Brand and TabletSidebarDrawer switches back to North Studio
          yield* play.press("k", { meta: true });
          yield* play.type(
            HtmlLocator.role("combobox", { name: "Command palette" }),
            "Switch to South",
          );
          yield* play.click(HtmlLocator.role("option", { name: "Switch to South Brand" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

          yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: "South Brand" }))
            .toHaveAttribute("aria-current", "true");
          yield* play.click(HtmlLocator.role("button", { name: "North Studio" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

          // 6. Gated SignOut holds WorkspaceGate off /login until SignOutCommand resolves (deduping concurrent sign-out)
          yield* play.click(HtmlLocator.role("button", { name: "Account menu" }));
          yield* play.click(HtmlLocator.role("menuitem", { name: "Sign out" }));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveCount(0);
          expect(signOutCalls).toBe(1);

          yield* Deferred.succeed(signOutGate, undefined);
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveText("Sign in to Peal");
          expect(signOutCalls).toBe(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/posts" }),
            gatedAuthLayer,
            domainsLayer,
          ]),
        );

        // 7. Public standalone route (/review/:token) never gets kicked to /login when session verifies Unauthenticated
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Post review" }))
            .toHaveText("Post review");
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Sign in to Peal" }))
            .toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/review/demo-token" }),
            makeSignedOutAuthLayer(),
            domainsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "handles QuickPostDialog 0-channel disabled schedule, dirty EditPost retry after ScheduleInPast, and toggle-off reuse without duplicate drafts",
    () =>
      Effect.gen(function* () {
        // 1. Workspace with 0 channels disables "Schedule for later" switch while allowing draft creation
        let emptyWsCreateCalls = 0;
        const emptyChannelsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () => Effect.succeed({ state: { accounts: {} }, cursor: 1 }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: [], cursor: null }),
            CreatePost: (input: { readonly postId: PostId }) => {
              emptyWsCreateCalls += 1;
              return Effect.succeed({
                commandId: `cmd-empty-${emptyWsCreateCalls}`,
                reply: { signed: false, revision: 0, status: { _tag: "Draft" } },
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          // 1. Workspace with 0 channels defaults Delivery to Draft (only Draft option available) while allowing draft creation
          yield* play.press("c");
          yield* play.expect(HtmlLocator.role("button", { name: "Delivery" })).toHaveText("Draft");
          yield* play.type(HtmlLocator.label("Post copy"), "Draft without channels");
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);
          expect(emptyWsCreateCalls).toBe(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/posts" }),
            makeSignedInAuthLayer(),
            emptyChannelsLayer,
          ]),
        );

        // 2. Dirty EditPost on ScheduleInPast retry, and toggle-off reuse without duplicate CreatePost
        let createCalls = 0;
        let editCalls = 0;
        let scheduleCalls = 0;
        const editedTexts: Array<string> = [];

        const retryLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: [], cursor: null }),
            CreatePost: (input: { readonly postId: PostId }) => {
              createCalls += 1;
              return Effect.succeed({
                commandId: `cmd-c-${createCalls}`,
                reply: { signed: false, revision: 0, status: { _tag: "Draft" } },
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              });
            },
            EditPost: (input: {
              readonly postId: PostId;
              readonly content: { readonly parts: ReadonlyArray<{ readonly text: string }> };
            }) => {
              editCalls += 1;
              editedTexts.push(input.content.parts[0]?.text ?? "");
              return Effect.succeed({
                commandId: `cmd-e-${editCalls}`,
                reply: { revision: 1 },
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              });
            },
            SchedulePost: (input: { readonly postId: PostId }) => {
              scheduleCalls += 1;
              if (scheduleCalls === 1 || scheduleCalls === 3) {
                return Effect.fail(
                  new ScheduleInPast({
                    at: DateTime.makeUnsafe("2020-01-01T10:00:00Z"),
                    now: DateTime.makeUnsafe("2026-12-12T10:00:00Z"),
                  }),
                );
              }
              return Effect.succeed({
                commandId: `cmd-s-${scheduleCalls}`,
                reply: { revision: 2, status: { _tag: "Scheduled" } },
                receipt: { stream: `Post/${input.postId}`, version: 3 },
                commits: [{ stream: `Post/${input.postId}`, version: 3 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Attempt A: CreatePost -> ScheduleInPast -> edit body -> EditPost + SchedulePost (1 create, 1 edit)
          yield* play.press("c");
          yield* play.type(HtmlLocator.label("Post copy"), "Initial draft text");
          yield* play.click(HtmlLocator.role("button", { name: "Channels" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: "LinkedIn Page" }));
          yield* play.click(HtmlLocator.role("button", { name: "Delivery" }));
          yield* play.click(HtmlLocator.role("button", { name: "Schedule" }));
          yield* play.click(HtmlLocator.role("button", { name: "Publish time" }));
          yield* play.type(HtmlLocator.role("textbox", { name: "Time" }), "14:30");
          yield* play.fire(HtmlLocator.role("textbox", { name: "Time" }), "keydown", {
            key: "Enter",
          });
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Choose a valid future date and time.");
          yield* play.expect(HtmlLocator.label("Publish time")).toHaveAttributes({
            "aria-invalid": "true",
            "aria-describedby": "quick-post-error",
          });
          yield* play.expect(HtmlLocator.label("Post copy")).toHaveAttributes({
            "aria-invalid": false,
            "aria-describedby": false,
          });
          expect(createCalls).toBe(1);
          expect(editCalls).toBe(0);

          yield* play.type(HtmlLocator.label("Post copy"), "Updated draft text");
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);
          expect(createCalls).toBe(1);
          expect(editCalls).toBe(1);
          expect(editedTexts).toEqual(["Updated draft text"]);
          expect(scheduleCalls).toBe(2);

          // Attempt B: return from fullscreen studio via Escape, then CreatePost -> ScheduleInPast -> top-right Save draft closes without duplicate CreatePost
          yield* play.press("Escape");
          yield* play.press("c");
          yield* play.type(HtmlLocator.label("Post copy"), "Keep as draft instead");
          yield* play.click(HtmlLocator.role("button", { name: "Channels" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: "LinkedIn Page" }));
          yield* play.click(HtmlLocator.role("button", { name: "Delivery" }));
          yield* play.click(HtmlLocator.role("button", { name: "Schedule" }));
          yield* play.click(HtmlLocator.role("button", { name: "Publish time" }));
          yield* play.type(HtmlLocator.role("textbox", { name: "Time" }), "14:30");
          yield* play.fire(HtmlLocator.role("textbox", { name: "Time" }), "keydown", {
            key: "Enter",
          });
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Choose a valid future date and time.");
          expect(createCalls).toBe(2);

          yield* play.click(HtmlLocator.role("button", { name: "Delivery" }));
          yield* play.click(HtmlLocator.role("button", { name: "Draft" }));
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);
          expect(createCalls).toBe(2);
          expect(editCalls).toBe(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/north-studio/posts" }),
            makeSignedInAuthLayer(),
            retryLayer,
          ]),
        );
      }),
  );

  it.effect(
    "preserves ?filter=channel:is on boot, syncs external navigation, prunes collapsed-group selections, supports Board pagination + aria-current, and renders deleted inspector state",
    () =>
      Effect.gen(function* () {
        const postIgId = Schema.decodeSync(PostId)("post-ig");
        const postLiId = Schema.decodeSync(PostId)("post-li");
        const postFailedId = Schema.decodeSync(PostId)("post-failed");
        const postPage2Id = Schema.decodeSync(PostId)("post-p2");

        const igRow: PostRow = {
          postId: postIgId,
          workspaceId: wsId,
          status: "draft",
          result: null,
          scheduledAt: null,
          createdAt: DateTime.makeUnsafe("2026-12-10T10:00:00Z"),
          socialAccountIds: [accIg],
          tagIds: [],
          queueId: null,
          firstLine: "Instagram draft item",
        };
        const liRow: PostRow = {
          postId: postLiId,
          workspaceId: wsId,
          status: "scheduled",
          result: null,
          scheduledAt: DateTime.makeUnsafe("2099-07-01T14:00:00Z"),
          createdAt: DateTime.makeUnsafe("2026-12-09T10:00:00Z"),
          socialAccountIds: [accLi],
          tagIds: [],
          queueId: null,
          firstLine: "LinkedIn scheduled item",
        };
        const failedRow: PostRow = {
          postId: postFailedId,
          workspaceId: wsId,
          status: "finished",
          result: "failed",
          scheduledAt: DateTime.makeUnsafe("2026-12-08T14:00:00Z"),
          createdAt: DateTime.makeUnsafe("2026-12-08T10:00:00Z"),
          socialAccountIds: [accLi],
          tagIds: [],
          queueId: null,
          firstLine: "Bounced delivery item",
        };
        const page2Row: PostRow = {
          postId: postPage2Id,
          workspaceId: wsId,
          status: "draft",
          result: null,
          scheduledAt: null,
          createdAt: DateTime.makeUnsafe("2026-12-07T10:00:00Z"),
          socialAccountIds: [accIg],
          tagIds: [],
          queueId: null,
          firstLine: "Board page two draft",
        };

        let deletedFromInspector = 0;
        const deletedIds = new Set<string>();
        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [northWorkspace] }),
            BySlug: () => Effect.succeed(northWorkspace),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () => Effect.succeed({ state: { accounts: sampleRoster }, cursor: 1 }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: (
              _input: (typeof PublishingListQuery)["~input"],
              opts?: { readonly after?: string | undefined },
            ) =>
              Effect.succeed(
                opts?.after === "p2"
                  ? {
                      entries: [page2Row].filter((row) => !deletedIds.has(row.postId)),
                      cursor: null,
                    }
                  : {
                      entries: [igRow, liRow, failedRow].filter(
                        (row) => !deletedIds.has(row.postId),
                      ),
                      cursor: "p2",
                    },
              ),
            Details: {
              snapshot: (key: string) =>
                key === postIgId || deletedIds.has(key)
                  ? Effect.fail(PostNotFound.make({ postId: Schema.decodeSync(PostId)(key) }))
                  : Effect.succeed({
                      state: {
                        _tag: "Created",
                        workspaceId: wsId,
                        authorId: Schema.decodeSync(UserId)("user-posts-test"),
                        content: {
                          parts: [{ text: "LinkedIn scheduled item", media: [], delaySeconds: 0 }],
                        },
                        targets: [],
                        revision: 1,
                        requests: 0,
                        approvedSubject: null,
                        status: { _tag: "Draft" },
                      } as const,
                      cursor: 1,
                    }),
              watch: () => Stream.never,
            },
            DeletePost: (input: { readonly postId: PostId }) => {
              deletedFromInspector += 1;
              deletedIds.add(input.postId);
              return Effect.succeed({
                commandId: `cmd-del-inspector-${deletedFromInspector}`,
                reply: {},
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // 1. Booting with ?view=drafts&filter=channel:is:acc-ig preserves BOTH view and channel filter
          yield* play
            .expect(HtmlLocator.role("button", { name: /Instagram draft item/u }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: /LinkedIn scheduled item/u }))
            .toHaveCount(0);

          // 2. External navigation (`g` -> `p` -> /north-studio/posts) resets URL search params via UrlSearchSync
          yield* play.press("g");
          yield* play.press("p");
          yield* play
            .expect(HtmlLocator.role("button", { name: /LinkedIn scheduled item/u }))
            .toHaveCount(1);

          // 3. Entering keyboard nav at first item (Scheduled), stepping to second item (Draft), selecting it, and collapsing Draft prunes selectedIds
          yield* play.press("j");
          yield* play.press("j");
          yield* play.press("x");
          yield* play.expect(Locator.text("1 selected")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Toggle Draft group" }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(0);
          // Re-expanding Draft does not resurrect ghost selection
          yield* play.click(HtmlLocator.role("button", { name: "Toggle Draft group" }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(0);

          // 4. Opening a post whose Details rejects with real PostNotFound renders deleted state cleanly
          yield* play.click(HtmlLocator.role("button", { name: /Instagram draft item/u }));
          yield* play.expect(Locator.text("This post is no longer available.")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));

          // 4b. Failed finished post exposes exactly one non-color "Failed" status badge (no duplicate sr-only text)
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("button", { name: /Bounced delivery item/u }),
                Locator.text("Failed"),
              ),
            )
            .toHaveCount(1);

          // 4c. Adding a status filter after a channel filter preserves still-visible selection (order-preserving URL sync)
          yield* play.click(HtmlLocator.role("checkbox", { name: "Select Instagram draft item" }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
          yield* play.click(HtmlLocator.role("button", { name: "Channel" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: /Instagram Main/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Back to filters" }));
          yield* play.click(HtmlLocator.role("button", { name: "Status" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: /Draft/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Clear selection" }));
          yield* play.click(HtmlLocator.role("button", { name: "Clear" }));

          // 5. Opening a post whose Details is Draft never shows stale preview Scheduled timestamp inside the Properties rail
          yield* play.click(HtmlLocator.role("button", { name: /LinkedIn scheduled item/u }));
          yield* play
            .expect(Locator.inside(HtmlLocator.role("complementary"), Locator.text("Scheduled")))
            .toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));

          // 6. Board layout renders Load more posts and opens card cleanly into fullscreen studio
          yield* play.click(HtmlLocator.role("button", { name: "Display" }));
          yield* play.click(HtmlLocator.role("tab", { name: "Board" }));
          yield* play.click(HtmlLocator.role("button", { name: "Load more posts" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Board page two draft/u }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: /Board page two draft/u }));
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: /Board page two draft/u }))
            .toHaveAttribute("aria-current", "true");

          // 7. Deleting a post directly from PostInspectorPanel completes DeletePost even though optimistic removal closes/unmounts the panel
          yield* play.click(HtmlLocator.role("button", { name: "Details" }));
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("complementary"),
              HtmlLocator.role("button", { name: "Delete post" }),
            ),
          );
          expect(deletedFromInspector).toBe(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Board page two draft/u }))
            .toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({
              routes: AppRoute,
              url: `/north-studio/posts?view=drafts&filter=channel:is:${accIg}`,
            }),
            makeSignedInAuthLayer(),
            domainsLayer,
          ]),
        );
      }),
  );
});
