import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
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
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import pg from "pg";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { PostgresAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { DrizzleStores } from "../src/DrizzleStores.ts";
import { servePeal } from "../src/Http.ts";
import { FakeInbox, plantComments } from "../src/Inbox/FakeInbox.ts";
import { MemoryFiles } from "../src/Media/MemoryBucket.ts";
import { FakeReceivers } from "../src/Outbound/FakeReceivers.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal } from "../src/PealLive.ts";
import { browser, join, origin, secretOf, signUp } from "./accounts.ts";
import { databaseMissing, databaseUrl, url } from "./stores/support.ts";
import { ports } from "./support.ts";

// A workspace with something in every model is deleted; then every table
// of every schema on Postgres, and the bucket's folder, are searched for
// the synthetic markers planted in it: none is left. A person who closes
// their account in a workspace that stays: their name and address are
// gone, the post they wrote stays. The models' event log runs in memory
// here (`Domain.InMemory`); its erasure is proved by each model's stories.
// Synthetic names, addresses, texts and ids only.

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
  }),
);

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    DrizzleStores,
    AuthLive(PostgresAuthDatabase(url), {
      secret: inMemorySecret,
      requireEmailVerification: false,
      rateLimit: false,
    }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(settings),
  );
};

const post = (path: string, headers: Record<string, string>, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(Effect.orDie);

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean, times = 300) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: done, times }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

/** A 1×1 PNG. */
const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** Every text or JSON column of every table of every schema holding one of `markers`: `schema.table.column: marker`. */
const scan = (markers: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      const { rows: columns } = await client.query<{ s: string; t: string; c: string }>(
        `select c.table_schema as s, c.table_name as t, c.column_name as c
           from information_schema.columns c
           join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
          where c.table_schema not in ('pg_catalog', 'information_schema') and t.table_type = 'BASE TABLE'
            and c.data_type in ('text', 'character varying', 'character', 'json', 'jsonb', 'ARRAY', 'USER-DEFINED')`,
      );
      const found: Array<string> = [];
      const patterns = markers.map((marker) => `%${marker}%`);
      for (const { s, t, c } of columns) {
        const { rows } = await client.query<{ hit: string }>(
          `select p as hit from unnest($1::text[]) as p where exists (select 1 from "${s}"."${t}" where "${c}"::text ilike p)`,
          [patterns],
        );
        for (const { hit } of rows) found.push(`${s}.${t}.${c}: ${hit.slice(1, -1)}`);
      }
      return found;
    } finally {
      await client.end();
    }
  });

describe.skipIf(databaseUrl === "")(
  `erasure, on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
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
          const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
            yield* connected.json,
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
            { headers },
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
          yield* publishing.SendPost(
            {
              postId,
              workspaceId,
              content: { parts: [{ text: markers.text, media: [assetId], delaySeconds: 0 }] },
              targets: [{ targetId, socialAccountId }],
              when: {
                _tag: "Instant",
                at: DateTime.add(yield* DateTime.now, { seconds: 1 }),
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
          const { socialAccountId: siteId } = yield* Schema.decodeUnknownEffect(Connected)(
            yield* site.json,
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

          const planted = Object.values(markers);
          // What was planted is on Postgres before (the post's text lives in the event log, in memory here).
          const before = yield* scan(planted);
          assert.isAbove(before.length, 0, "the markers were stored");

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
        }).pipe(Effect.provide(served())),
      240_000,
    );

    it.live(
      "a person who closes their account in a workspace that stays: their name and address are gone, their post stays",
      () =>
        Effect.gen(function* () {
          const tag = Math.random().toString(36).slice(2, 10);
          const owner = yield* signUp(`owner-${tag}`);
          const workspaceId = WorkspaceId.make(`ws-close-${tag}`);
          const access = yield* AccessApi.Client;
          yield* access
            .CreateWorkspace(
              { workspaceId, name: "Synthetic workspace", slug: Slug.make(`close-${tag}`) },
              { headers: browser(owner), consistency: "strong" },
            )
            .pipe(Effect.orDie);
          const leaver = `LeaverMarker${tag}`;
          const editor = yield* join(workspaceId, "editor", leaver);
          const key = yield* secretOf(owner, workspaceId, [
            "social-accounts:read",
            "social-accounts:connect",
          ]);
          const connected = yield* post(
            "/test/connect",
            { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin },
            {
              workspaceId,
              platform: "mastodon",
              platformAccountId: `kept-${tag}`,
              handle: `@kept-${tag}@fake.invalid`,
            },
          );
          const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
            yield* connected.json,
          ).pipe(Effect.orDie);
          yield* waitFor(
            (yield* SocialAccountsInternalApi.Client).Access.get(socialAccountId),
            (state) => state?._tag === "Connected",
          );
          const publishing = yield* PublishingApi.Client;
          const postId = PostId.make(`post-${tag}`);
          yield* publishing.CreatePost(
            {
              postId,
              workspaceId,
              content: { parts: [{ text: "A synthetic draft", media: [], delaySeconds: 0 }] },
              targets: [{ targetId: PostTargetId.make(`target-${tag}`), socialAccountId }],
            },
            { headers: browser(editor, workspaceId), consistency: "strong" },
          );
          assert.isAbove((yield* scan([leaver])).length, 0, "the name and address were stored");

          yield* access.CloseAccount(
            { userId: UserId.make(editor.userId) },
            { headers: browser(editor), consistency: "strong" },
          );
          const left = yield* waitFor(scan([leaver]), (found) => found.length === 0, 120).pipe(
            Effect.catchDefect(() => scan([leaver])),
          );
          assert.strictEqual(left.join("\n"), "");
          // The workspace keeps the post; the person is no longer a member.
          const kept = yield* publishing.Details.get(postId, {
            headers: browser(owner, workspaceId),
          });
          assert.strictEqual(kept?._tag, "Created");
          const internal = yield* AccessInternalApi.Client;
          const roster = yield* internal.Standing.get(workspaceId, { atLeast: [] });
          assert.notProperty(roster?.members ?? {}, editor.userId);
        }).pipe(Effect.provide(served())),
      240_000,
    );
  },
);
