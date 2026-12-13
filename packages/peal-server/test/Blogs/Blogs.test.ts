import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { ArticleIndex } from "peal-domain-blogs/Article/ArticleIndex";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { SitePlatform } from "peal-domain-blogs/Article/SiteRules";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { member } from "peal-domain-shared/Actor";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { SocialPlatform } from "peal-domain-social-accounts/Platform";
import { Auth, AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { eraseArticles, forgetInArticles } from "../../src/Blogs/Cleanup.ts";
import { FakeSite, type FakeSiteMode } from "../../src/Blogs/FakeSite.ts";
import { DrizzleStores } from "../../src/DrizzleStores.ts";
import { MemoryFiles } from "../../src/Media/MemoryBucket.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { connectReached } from "../../src/SocialAccounts/Connect.ts";
import { browser, origin, secretOf } from "../accounts.ts";
import { databaseMissing, databaseUrl } from "../stores/support.ts";
import { actingAs, ports } from "../support.ts";

// The blogs model end to end, hosted over `Domain.InMemory` with the
// server's own ports: a person signs up through the served server, opens a
// workspace and connects a website on the fake site; then, as that member,
// in process, articles are written, scheduled and sent to the site once,
// updated and unpublished there, found again after a lost answer, refused
// where posts would wait for an approval, taken off a deleted file and
// erased. Synthetic ids and text only.

/** A 1×1 PNG: what the probe reads the size of. */
const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
  }),
);

const stores = {
  memory: { peal: MemoryStores },
  postgres: { peal: DrizzleStores },
} as const;

/**
 * The server, with the blogs model it hosts, its clients (the fake site of
 * its outside among them) and its stores (the articles' index).
 */
const world = (where: keyof typeof stores) => {
  const host = hostPeal(
    Domain.InMemory,
    stores[where].peal,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return Layer.mergeAll(host.blogs, host.clients, stores[where].peal, ports([])).pipe(
    // Kept in the test's own context too: a store reads its database's address when it first connects.
    Layer.provideMerge(settings),
  );
};

const paris = TimeZone.make("Europe/Paris");
const writer = [
  "post:read",
  "post:create",
  "post:update",
  "post:delete",
  "post:schedule",
  "post:publish",
];

/** Reads until `done` holds, every 50 ms for up to 15 seconds; fails when it never does. */
const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(
      done,
      (last) => new Error(`never came to pass; last read: ${JSON.stringify(last).slice(0, 600)}`),
    ),
    Effect.orDie,
  );

/** Someone signed up in Better Auth, in process, with the session cookie it set. */
const signUp = (name: string) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const answer = yield* Effect.promise(() =>
      instance.api.signUpEmail({
        body: { name, email: `${name}@example.test`, password: "synthetic-password-for-tests" },
        returnHeaders: true,
      }),
    );

    return {
      userId: UserId.make(answer.response.user.id),
      cookie: Cookies.toCookieHeader(Cookies.fromSetCookie(answer.headers.getSetCookie())),
    };
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** A person, their workspace, a key, a website connected on the fake site, and the blogs Api as that member. */
const opened = (name: string, platform: SitePlatform | SocialPlatform = "wordpress") =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: Slug.make(`blogs-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [
      "social-accounts:connect",
      "social-accounts:read",
      "media:read",
      "media:upload",
      "media:delete",
      "post:read",
      "organization:update",
      "audit-logs:read",
    ]);
    const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    // A site's sign-in answered, as the test route connects one on the fake site.
    const socialAccountId = yield* connectReached(
      socialAccounts,
      Headers.fromInput(headers),
      { workspaceId, platform, login: null, accountId: null },
      {
        platformAccountId: `fake-${name}`,
        handle: `${name}.fake.invalid`,
        displayName: null,
        avatarUrl: null,
        secret: { accessToken: "synthetic-site-token", refreshToken: null },
        lifetime: { _tag: "Lasting" },
        scopes: [],
      },
    ).pipe(Effect.orDie);
    yield* waitFor(
      socialAccounts.Access.get(socialAccountId),
      (state) => state?._tag === "Connected",
    );
    const blogs = yield* BlogsApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.flatMap((protocol) => Effect.provide(BlogsApi.client, protocol)),
      Effect.provide(actingAs(member(workspaceId, writer, owner.userId))),
    );

    return { workspaceId, headers, socialAccountId, blogs, site: yield* FakeSite };
  });

/** An image of the library, uploaded and ready. */
const uploaded = (workspaceId: WorkspaceId, headers: Record<string, string>, name: string) =>
  Effect.gen(function* () {
    const media = yield* MediaApi.Client;
    const assetId = MediaAssetId.make(`asset-${name}`);
    yield* media.CreateUpload(
      {
        assetId,
        workspaceId,
        contentType: "image/png",
        byteSize: png.byteLength,
        fileName: "synthetic.png",
      },
      { headers, consistency: "strong" },
    );
    yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/png"), {
      bytes: png,
      contentType: "image/png",
    });
    yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
    yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");

    return { assetId, media };
  }).pipe(Effect.orDie);

const contentOf = (title: string, coverId: MediaAssetId | null = null): Content => ({
  title,
  body: {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Tips & <tricks>" }],
      },
      { type: "paragraph", content: [{ type: "text", text: "A synthetic body." }] },
    ],
  },
  excerpt: null,
  tags: ["synthetic"],
  categories: [],
  coverId,
  siteStatus: "publish",
});

type Blogs = Effect.Success<ReturnType<typeof opened>>["blogs"];

/** The article's status as its details read it, once it is not on its way. */
const settled = (blogs: Blogs, articleId: ArticleId) =>
  waitFor(
    blogs.Details.get(articleId),
    (state) =>
      state?._tag === "Created" && !["Scheduled", "Publishing"].includes(state.status._tag),
  ).pipe(Effect.map((state) => (state?._tag === "Created" ? state : undefined)));

/** Writes an article and sends it now, with the fake site answering as `mode` says. */
const sendNow = (
  blogs: Blogs,
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
  articleId: ArticleId,
  content: Content,
  site: typeof FakeSite.Service,
  mode: FakeSiteMode,
) =>
  Effect.gen(function* () {
    yield* site.set(mode);
    yield* blogs.CreateArticle(
      { articleId, workspaceId, socialAccountId, content },
      { consistency: "strong" },
    );
    const sent = yield* blogs.ScheduleArticle(
      { articleId, when: { _tag: "Now", timeZone: paris } },
      { consistency: "strong" },
    );
    assert.strictEqual(sent.reply.status, "Scheduled");
    return yield* settled(blogs, articleId);
  }).pipe(Effect.orDie);

for (const where of ["memory", "postgres"] as const) {
  const available = where === "memory" || databaseUrl !== "";
  describe.skipIf(!available)(
    `the blogs model, hosted: ${where}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      it.live(
        "an article with a cover goes to its website once, written as HTML, lets its file go, is listed and audited",
        () =>
          Effect.gen(function* () {
            const { workspaceId, headers, socialAccountId, blogs, site } = yield* opened(
              `${where}-once`,
            );
            const { assetId, media } = yield* uploaded(workspaceId, headers, `${where}-once`);
            const articleId = ArticleId.make(`article-${where}-once`);
            const done = yield* sendNow(
              blogs,
              socialAccountId,
              workspaceId,
              articleId,
              contentOf("Once", assetId),
              site,
              "answer",
            );
            assert.strictEqual(done?.status._tag, "Published");
            const posts = yield* site.posts;
            assert.strictEqual(posts.length, 1);
            assert.strictEqual(posts[0]?.title, "Once");
            assert.strictEqual(
              posts[0]?.body,
              "<h2>Tips &amp; &lt;tricks&gt;</h2>\n<p>A synthetic body.</p>",
            );
            assert.strictEqual((yield* site.calls).uploads, 1);
            // Once it went out, it lets its file go.
            yield* waitFor(
              media.Details.get(assetId, { headers }),
              (file) => file?.holders.length === 0,
            );
            const listed = yield* waitFor(blogs.List({ socialAccountId }), (page) =>
              page.entries.some((row) => row.articleId === articleId && row.status === "published"),
            );
            assert.strictEqual(listed.entries[0]?.title, "Once");
            const auditLogs = yield* AuditLogsApi.Client;
            // The action is `blogs.<command>` once AuditedLive lists the blogs Api (the wiring's line).
            yield* waitFor(auditLogs.List({}, { headers }), (page) =>
              [".createArticle", ".scheduleArticle"].every((command) =>
                page.entries.some(
                  (entry) =>
                    entry.action.endsWith(command) &&
                    entry.result === "success" &&
                    entry.targets.some(
                      (target) => target.type === "article" && target.id === articleId,
                    ),
                ),
              ),
            );
          }).pipe(Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a site that loses its answer leaves the article to check; a retry finds the post and never sends it twice",
        () =>
          Effect.gen(function* () {
            const { workspaceId, socialAccountId, blogs, site } = yield* opened(`${where}-lost`);
            const articleId = ArticleId.make(`article-${where}-lost`);
            const lost = yield* sendNow(
              blogs,
              socialAccountId,
              workspaceId,
              articleId,
              contentOf("Lost answer"),
              site,
              "lose",
            );
            assert.deepInclude(lost?.status, { _tag: "Unconfirmed", reason: "adapterFailure" });
            yield* site.set("answer");
            yield* blogs.RetryArticle({ articleId }, { consistency: "strong" }).pipe(Effect.orDie);
            const found = yield* settled(blogs, articleId);
            assert.strictEqual(found?.status._tag, "Published");
            assert.strictEqual((yield* site.posts).length, 1);
            assert.strictEqual((yield* site.calls).publish, 1);
          }).pipe(Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a post another article made with the same title leaves this one to check: several on the site",
        () =>
          Effect.gen(function* () {
            const { workspaceId, socialAccountId, blogs, site } = yield* opened(`${where}-several`);
            const articleId = ArticleId.make(`article-${where}-several`);
            const lost = yield* sendNow(
              blogs,
              socialAccountId,
              workspaceId,
              articleId,
              contentOf("Twice titled"),
              site,
              "lose",
            );
            assert.strictEqual(lost?.status._tag, "Unconfirmed");
            yield* site.plant(socialAccountId, "Twice titled");
            yield* site.set("answer");
            yield* blogs.RetryArticle({ articleId }, { consistency: "strong" }).pipe(Effect.orDie);
            const checked = yield* settled(blogs, articleId);
            assert.deepInclude(checked?.status, { _tag: "Unconfirmed", reason: "severalOnSite" });
            assert.strictEqual((yield* site.calls).publish, 1);
          }).pipe(Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a refused article fails with nothing on the site; an unreachable one is tried again later",
        () =>
          Effect.gen(function* () {
            const { workspaceId, socialAccountId, blogs, site } = yield* opened(`${where}-refused`);
            const refused = yield* sendNow(
              blogs,
              socialAccountId,
              workspaceId,
              ArticleId.make(`article-${where}-refused`),
              contentOf("Refused"),
              site,
              "refuse",
            );
            assert.deepInclude(refused?.status, {
              _tag: "Failed",
              reason: "contentRejected",
              code: "fakeRefused",
            });
            yield* site.set("unavailable");
            const down = ArticleId.make(`article-${where}-down`);
            yield* blogs.CreateArticle(
              { articleId: down, workspaceId, socialAccountId, content: contentOf("Down") },
              { consistency: "strong" },
            );
            yield* blogs.ScheduleArticle(
              { articleId: down, when: { _tag: "Now", timeZone: paris } },
              { consistency: "strong" },
            );
            const waiting = yield* waitFor(
              blogs.Details.get(down),
              (state) =>
                state?._tag === "Created" &&
                state.calls.some((call) => call.outcome?._tag === "Refused"),
            );
            assert.strictEqual(waiting?._tag === "Created" && waiting.status._tag, "Publishing");
            assert.strictEqual((yield* site.posts).length, 0);
          }).pipe(Effect.orDie, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a published article is updated, then unpublished, on its site",
        () =>
          Effect.gen(function* () {
            const { workspaceId, socialAccountId, blogs, site } = yield* opened(`${where}-change`);
            const articleId = ArticleId.make(`article-${where}-change`);
            yield* sendNow(
              blogs,
              socialAccountId,
              workspaceId,
              articleId,
              contentOf("Before"),
              site,
              "answer",
            );
            yield* blogs.UpdateArticle(
              { articleId, content: contentOf("After") },
              { consistency: "strong" },
            );
            yield* waitFor(
              blogs.Details.get(articleId),
              (state) => state?._tag === "Created" && state.content.title === "After",
            );
            assert.deepInclude((yield* site.posts)[0], { title: "After", updates: 1 });
            yield* waitFor(blogs.List({}), (page) => page.entries[0]?.title === "After");
            yield* blogs.UnpublishArticle({ articleId }, { consistency: "strong" });
            yield* waitFor(
              blogs.Details.get(articleId),
              (state) =>
                state?._tag === "Created" &&
                state.status._tag === "Published" &&
                state.status.unpublishedAt !== null,
            );
            assert.isTrue((yield* site.posts)[0]?.removed);
          }).pipe(Effect.orDie, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "an article is refused for a social network, and where the workspace's posts wait for an approval",
        () =>
          Effect.gen(function* () {
            const social = yield* opened(`${where}-social`, "mastodon");
            const onSocial = yield* social.blogs
              .CreateArticle(
                {
                  articleId: ArticleId.make(`article-${where}-social`),
                  workspaceId: social.workspaceId,
                  socialAccountId: social.socialAccountId,
                  content: contentOf("Nowhere"),
                },
                { consistency: "strong" },
              )
              .pipe(Effect.flip);
            assert.strictEqual(onSocial._tag, "SiteNotFound");

            const { workspaceId, headers, socialAccountId, blogs } = yield* opened(
              `${where}-approvals`,
            );
            const publishing = yield* PublishingApi.Client;
            yield* publishing.ChooseApprovals(
              { workspaceId, approvals: "always" },
              { headers, consistency: "strong" },
            );
            const articleId = ArticleId.make(`article-${where}-approvals`);
            yield* blogs.CreateArticle(
              { articleId, workspaceId, socialAccountId, content: contentOf("Waits") },
              { consistency: "strong" },
            );
            const refused = yield* blogs
              .ScheduleArticle(
                { articleId, when: { _tag: "Now", timeZone: paris } },
                { consistency: "strong" },
              )
              .pipe(Effect.flip);
            assert.strictEqual(refused._tag, "ArticleRejected");
          }).pipe(Effect.orDie, Effect.provide(world(where))),
        60_000,
      );

      it.live(
        "a deleted file is taken off the drafts that show it, and a workspace's erasure deletes its articles",
        () =>
          Effect.gen(function* () {
            const { workspaceId, headers, socialAccountId, blogs } = yield* opened(
              `${where}-cleanup`,
            );
            const { assetId } = yield* uploaded(workspaceId, headers, `${where}-cleanup`);
            const articleId = ArticleId.make(`article-${where}-cleanup`);
            yield* blogs.CreateArticle(
              { articleId, workspaceId, socialAccountId, content: contentOf("Draft", assetId) },
              { consistency: "strong" },
            );
            const index = yield* ArticleIndex;
            yield* waitFor(index.showing(workspaceId, assetId), (ids) => ids.includes(articleId));
            yield* forgetInArticles({ workspaceId, assetId });
            yield* waitFor(
              blogs.Details.get(articleId),
              (state) => state?._tag === "Created" && state.content.coverId === null,
            );
            const remaining = yield* eraseArticles(workspaceId);
            assert.deepStrictEqual(remaining, []);
            const gone = yield* blogs.Details.get(articleId).pipe(Effect.flip);
            assert.strictEqual(gone._tag, "ArticleNotFound");
            const indexed = yield* index.ofWorkspace(workspaceId);
            assert.deepStrictEqual(indexed, []);
          }).pipe(Effect.orDie, Effect.provide(world(where))),
        60_000,
      );
    },
  );
}
