import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { FakeInbox, plantComments } from "../src/Inbox/FakeInbox.ts";
import { MemoryFiles } from "../src/Media/MemoryBucket.ts";
import { FakeReceivers } from "../src/Outbound/FakeReceivers.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import {
  Connected,
  databaseMissing,
  databaseUrl,
  png,
  post,
  scan,
  served,
  waitFor,
} from "./erasure-support.ts";

describe.skipIf(databaseUrl === "")(
  `workspace erasure, on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    it.live(
      "a deleted workspace leaves none of what was planted in any table of any schema, nor in the bucket",
      () =>
        Effect.gen(function* () {
          const tag = Math.random().toString(36).slice(2, 10);
          const markers = {
            text: `TextMarker${tag}`,
            comment: `CommentMarker${tag}`,
            platformId: `PlatformIdMarker${tag}`,
            handle: `HandleMarker${tag}`,
            file: `FileMarker${tag}`,
            article: `ArticleMarker${tag}`,
            endpoint: `EndpointMarker${tag}`,
            tag: `TagMarker${tag}`,
          };
          const owner = yield* signUp(`owner-${tag}`);
          const workspaceId = WorkspaceId.make(`ws-erase-${tag}`);
          const access = yield* AccessApi.Client;
          yield* access
            .CreateWorkspace(
              { workspaceId, name: "Synthetic workspace", slug: Slug.make(`erase-${tag}`) },
              { headers: browser(owner), consistency: "strong" },
            )
            .pipe(Effect.orDie);
          const key = yield* secretOf(owner, workspaceId, [
            "social-accounts:read",
            "social-accounts:connect",
            "media:read",
            "media:upload",
            "post:read",
            "post:create",
            "post:schedule",
            "post:update",
            "post:delete",
            "webhooks:read",
            "webhooks:manage",
            "inbox:read",
            "inbox:reply",
          ]);
          const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };

          // A webhook endpoint (its address marked), a social account (its platform id and handle marked).
          const endpoint = yield* post("/api/webhooks/endpoints", headers, {
            url: `https://receiver.fake.invalid/${markers.endpoint}`,
            eventTypes: ["post.published"],
          });
          assert.strictEqual(endpoint.status, 201);
          const connected = yield* post("/test/connect", headers, {
            workspaceId,
            platform: "mastodon",
            platformAccountId: markers.platformId,
            handle: `@${markers.handle}@fake.invalid`,
          });
          const connectedBody = yield* connected.json;
          const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
            connectedBody,
          ).pipe(Effect.orDie);
          const socialAccounts = yield* SocialAccountsInternalApi.Client;
          yield* waitFor(
            socialAccounts.Access.get(socialAccountId),
            (state) => state?._tag === "Connected",
          );

          // An upload, named with a marker.
          const media = yield* MediaApi.Client;
          const assetId = MediaAssetId.make(`asset-${tag}`);
          yield* media.CreateUpload(
            {
              assetId,
              workspaceId,
              contentType: "image/png",
              byteSize: png.byteLength,
              fileName: `${markers.file}.png`,
            },
            { headers, consistency: "strong" },
          );
          const files = yield* MemoryFiles;
          yield* files.put(keyOfFile(workspaceId, assetId, "image/png"), {
            bytes: png,
            contentType: "image/png",
          });
          yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
          yield* waitFor(
            media.Details.get(assetId, { headers }),
            (file) => file?.status === "ready",
          );

          // A post with the file, published: the endpoint is told, the inbox follows it, analytics tracks it, its author is told.
          const publishing = yield* PublishingApi.Client;
          const postId = PostId.make(`post-${tag}`);
          const targetId = PostTargetId.make(`target-${tag}`);
          const now = yield* DateTime.now;
          yield* publishing.SendPost(
            {
              postId,
              workspaceId,
              content: { parts: [{ text: markers.text, media: [assetId], delaySeconds: 0 }] },
              targets: [{ targetId, socialAccountId }],
              when: {
                _tag: "Instant",
                at: DateTime.add(now, { seconds: 1 }),
                timeZone: TimeZone.make("UTC"),
              },
              queueId: null,
              allowDuplicate: false,
            },
            { headers, consistency: "strong" },
          );
          const finished = yield* waitFor(
            publishing.Details.get(postId, { headers }),
            (state) => state?._tag === "Created" && state.status._tag === "Finished",
          );
          const target = finished?._tag === "Created" ? finished.targets[0] : undefined;
          const platformPostId =
            target?.status._tag === "Published" ? (target.status.platformPostId ?? "") : "";
          const receivers = yield* FakeReceivers;
          yield* waitFor(receivers.received, (all) =>
            all.some((each) => each.body.includes(postId)),
          );

          // A comment on it, read by the sweep.
          const inbox = yield* InboxApi.Client;
          yield* waitFor(inbox.Threads({}, { headers }), (page) =>
            page.entries.some((row) => row.threadId === ThreadId.make(targetId)),
          );
          const fakeInbox = yield* FakeInbox;
          yield* fakeInbox.change(
            plantComments(platformPostId, [
              {
                platformCommentId: `comment-${tag}`,
                parentId: null,
                author: {
                  platformId: `reader-${tag}`,
                  handle: `@reader-${tag}@fake.invalid`,
                  displayName: null,
                },
                fromSocialAccount: false,
                text: markers.comment,
                permalink: null,
                writtenAt: yield* DateTime.now,
              },
            ]),
          );
          assert.strictEqual((yield* post("/test/jobs/inboxComments", {}, {})).status, 204);
          yield* waitFor(
            inbox.Comments({ threadId: ThreadId.make(targetId) }, { headers }),
            (page) => page.entries.length === 1,
          );

          // An article on a website, its body marked.
          const site = yield* post("/test/connect", headers, {
            workspaceId,
            platform: "wordpress",
            platformAccountId: `site-${tag}`,
            handle: `site-${tag}.fake.invalid`,
          });
          const siteBody = yield* site.json;
          const { socialAccountId: siteId } = yield* Schema.decodeUnknownEffect(Connected)(
            siteBody,
          ).pipe(Effect.orDie);
          yield* waitFor(socialAccounts.Access.get(siteId), (state) => state?._tag === "Connected");
          const blogs = yield* BlogsApi.Client;
          yield* blogs.CreateArticle(
            {
              articleId: ArticleId.make(`article-${tag}`),
              workspaceId,
              socialAccountId: siteId,
              content: {
                title: "A synthetic article",
                body: {
                  type: "doc",
                  content: [
                    { type: "paragraph", content: [{ type: "text", text: markers.article }] },
                  ],
                },
                excerpt: null,
                tags: [],
                categories: [],
                coverId: null,
                siteStatus: "draft",
              },
            },
            { headers, consistency: "strong" },
          );

          // The author's notice that it went live.
          const notifications = yield* NotificationsApi.Client;
          yield* waitFor(
            notifications.List({ userId: UserId.make(owner.userId) }, { headers: browser(owner) }),
            (page) => page.entries.some((row) => row.workspaceId === workspaceId),
          );

          // A tag saved through the public API under an idempotency key: its answer, the marker in it, is kept to give back.
          const saved = yield* post(
            "/api/v1/tags",
            { ...headers, "idempotency-key": `erase-tag-${tag}` },
            { name: markers.tag, colour: "teal" },
          );
          assert.strictEqual(saved.status, 200);

          const planted = Object.values(markers);
          // What was planted is on Postgres before (the post's text lives in the event log, in memory here).
          const before = yield* scan(planted);
          assert.isAbove(before.length, 0, "the markers were stored");
          assert.isTrue(
            before.some((hit) => hit.startsWith(`api.idempotency_keys.answer: ${markers.tag}`)),
            "the tag's answer was kept under its idempotency key",
          );

          // The owner deletes the workspace, in person, typing its name.
          yield* access.DeleteWorkspace(
            { workspaceId, name: "Synthetic workspace" },
            { headers: browser(owner, workspaceId), consistency: "strong" },
          );
          const internal = yield* AccessInternalApi.Client;
          yield* waitFor(
            internal.Standing.get(workspaceId, { atLeast: [] }),
            (roster) => Object.keys(roster?.members ?? {}).length === 0,
          );

          // Nothing planted is left anywhere, once every model has caught up.
          const left = yield* waitFor(scan(planted), (found) => found.length === 0, 600).pipe(
            Effect.catchDefect(() => scan(planted)),
          );
          assert.strictEqual(left.join("\n"), "");
          const folder = (yield* files.keys).filter((each) => each.includes(workspaceId));
          assert.deepStrictEqual(folder, []);
        }).pipe(Effect.provide(served)),
      240_000,
    );
  },
);
