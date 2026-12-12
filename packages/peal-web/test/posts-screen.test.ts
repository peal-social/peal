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
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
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
  VerifySessionCommand,
} from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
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
  Layer.merge(
    backend === undefined ? OfflineAuthCommandsLayer : makeAuthCommandsLayer({ backend }),
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({ _tag: "Authenticated" as const, user: testUser }),
    ),
  );

const makeSignedOutAuthLayer = () =>
  Layer.merge(
    OfflineAuthCommandsLayer,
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
const sampleRoster: Readonly<Record<string, RosterEntry>> = {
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
};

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

          // Typing name auto-derives slug; overriding slug to a taken slug shows alert
          yield* play.type(HtmlLocator.label("Workspace name"), "North Studio");
          yield* play.expect(HtmlLocator.label("Workspace URL slug")).toHaveValue("north-studio");

          yield* play.type(HtmlLocator.label("Workspace URL slug"), "taken-slug");
          yield* play.click(HtmlLocator.role("button", { name: "Create workspace" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("That URL slug is already taken. Try another.");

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
            List: (_input: unknown, opts?: { readonly after?: string | undefined }) =>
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

          // 3. Clicking a row opens SplitInspector showing full PublishingUI.Details body + Approve action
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

          // 4. Open QuickPostDialog via + New post inside <main>, validate empty submit, then create + schedule
          yield* play.click(
            Locator.inside(
              HtmlLocator.role("main"),
              HtmlLocator.role("button", { name: "New post" }),
            ),
          );
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Write some text before saving your post.");

          yield* play.type(HtmlLocator.label("Post copy"), "Scheduled product launch post");
          yield* play.click(HtmlLocator.role("button", { name: "Instagram Main" }));
          yield* play.click(HtmlLocator.role("switch", { name: "Schedule for later" }));
          yield* play.type(HtmlLocator.label("Publish time"), "2099-07-01T14:00");

          // First SchedulePost fails with ScheduleInPast -> alert displays, draft is NOT duplicated on retry
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
          yield* play
            .expect(HtmlLocator.role("alert"))
            .toHaveText("Choose a valid future date and time.");
          expect(createPostCalls).toBe(1);
          expect(schedulePostCalls).toBe(1);

          // Retrying SchedulePost reuses the same createdPostId and closes the dialog
          yield* play.click(HtmlLocator.role("button", { name: "Schedule post" }));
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

          yield* play.click(HtmlLocator.role("button", { name: /Optimistic approval test post/u }));
          yield* play.expect(HtmlLocator.role("button", { name: "Approve post" })).toHaveCount(1);

          // Click Approve -> optimistic patch immediately switches status from Needs approval to Scheduled
          yield* play.click(HtmlLocator.role("button", { name: "Approve post" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Approve post" })).toHaveCount(0);

          // Server rejects with InvalidTransition -> rolls back optimistic state and renders visible alert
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
});
