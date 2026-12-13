import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { Reached } from "../../src/Platforms/Adapter.ts";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { MemoryQuotaLedger } from "../../src/Platforms/Google/Quota.ts";
import { linkedinAdapter } from "../../src/Platforms/LinkedIn/LinkedInAdapter.ts";
import { linkedinInbox } from "../../src/Platforms/LinkedIn/LinkedInInbox.ts";
import { linkedinMetrics } from "../../src/Platforms/LinkedIn/LinkedInMetrics.ts";
import type { LinkedInSettings } from "../../src/Platforms/LinkedIn/LinkedInSettings.ts";
import { littleTextOf } from "../../src/Platforms/LinkedIn/LittleText.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeLinkedIn } from "./linkedinFake.ts";
import { manyFiles, pdf, video, videoBytes } from "./manyFiles.ts";
import { callOf, image, scripted, socialAccountId } from "./support.ts";

// The LinkedIn adapters against a fake LinkedIn: a member's profile and a
// company page signed in through their two apps on one redirect; a post
// with an image, a video in the parts LinkedIn asks for, a PDF; a link's
// card; a lost answer looked up among the page's posts and never sent
// twice; editing and deleting; the page's first comment; a refused token
// and a page's renewal; the version on every call; the statistics, the
// comments and a reply, and the organization lookup.

const api = "https://api.linkedin.test";
const www = "https://www.linkedin.test";
const redirectUri = "https://app.peal.test/connect/linkedin/callback";
const apps = {
  profiles: { id: "synthetic-profiles", secret: "synthetic-profiles-secret" },
  pages: { id: "synthetic-pages", secret: "synthetic-pages-secret" },
};
const settings: LinkedInSettings = {
  profiles: { clientId: apps.profiles.id, clientSecret: Redacted.make(apps.profiles.secret) },
  pages: { clientId: apps.pages.id, clientSecret: Redacted.make(apps.pages.secret) },
  api: new URL(api),
  authorization: new URL(`${www}/oauth/v2/authorization`),
  token: new URL(`${www}/oauth/v2/accessToken`),
  version: "202610",
  inbox: true,
  dailyCommentCalls: { app: 200, perMember: 40 },
  processingPoll: Duration.millis(5),
  processingPolls: 20,
};

const setUp = (
  options: {
    readonly refreshTokens?: boolean;
    readonly dailyCalls?: number;
    readonly locale?: "string" | "object";
  } = {},
) =>
  Effect.gen(function* () {
    const linkedin = fakeLinkedIn(api, apps, options);
    const tokens = scripted(linkedin.tokenHandler);
    const rest = scripted(linkedin.apiHandler);
    const http = fakeHttp({ [api]: rest.handler, [www]: tokens.handler });
    const files = manyFiles();
    // One quota ledger, as every runner of a cluster shares one.
    const ledger = yield* Layer.build(MemoryQuotaLedger);
    const context = Layer.mergeAll(
      http.layer,
      files.layer,
      MemoryCallNotes,
      Layer.succeedContext(ledger),
    );
    const tuned =
      options.dailyCalls === undefined
        ? settings
        : { ...settings, dailyCommentCalls: { app: 200, perMember: options.dailyCalls } };
    const adapter = yield* linkedinAdapter(tuned).pipe(Effect.provide(context));
    const metrics = yield* linkedinMetrics(tuned).pipe(Effect.provide(context));
    const inbox = yield* linkedinInbox(tuned).pipe(Effect.provide(context));
    // A second runner's inbox, on the same ledger.
    const elsewhere = yield* linkedinInbox(tuned).pipe(Effect.provide(context));
    if (adapter.signIn._tag !== "Redirect") return yield* Effect.die("LinkedIn signs in on a page");
    const signIn = adapter.signIn;
    const signInWith = (login: "linkedinProfile" | "linkedinPage") =>
      Effect.gen(function* () {
        const started = yield* signIn.start({
          state: "synthetic-state",
          redirectUri,
          server: null,
          login,
        });
        const { code, scope } = linkedin.approve(started.url);
        const reached = yield* signIn.complete({
          code,
          redirectUri,
          kept: started.kept,
          server: null,
        });

        return { started, scope, reached };
      });
    const profile = yield* signInWith("linkedinProfile");
    const pages = yield* signInWith("linkedinPage");
    const [member] = profile.reached;
    const [page] = pages.reached;
    if (member === undefined || page === undefined)
      return yield* Effect.die("a profile and a page reached");

    return {
      linkedin,
      tokens,
      rest,
      http,
      files,
      adapter,
      metrics,
      inbox,
      elsewhere,
      profile,
      pages,
      member,
      page,
    };
  });

const grantOf = (reached: Reached) => ({ socialAccountId, secret: reached.secret });

describe("LinkedIn", () => {
  it("writes commentary in LinkedIn's little text, hashtags and named pages linked", () => {
    assert.strictEqual(
      littleTextOf("Hello (world) #peal_2026"),
      "Hello \\(world\\) {hashtag|\\#|peal\\_2026}",
    );
    assert.strictEqual(
      littleTextOf("Thanks @Synthetic Company!", [
        { name: "Synthetic Company", urn: "urn:li:organization:5511" },
      ]),
      "Thanks @[Synthetic Company](urn:li:organization:5511)!",
    );
    assert.strictEqual(
      littleTextOf("mail me@Synthetic Company", [
        { name: "Synthetic Company", urn: "urn:li:organization:5511" },
      ]),
      "mail me\\@Synthetic Company",
    );
  });

  it.effect(
    "a member signs in through the profiles' app; a page through the pages' app, which asks the comment scopes",
    () =>
      Effect.gen(function* () {
        const { profile, pages, member, page } = yield* setUp();
        assert.include(profile.started.url, `client_id=${apps.profiles.id}`);
        assert.include(profile.scope, "w_member_social");
        assert.strictEqual(member.platformAccountId, "synthetic-member");
        assert.strictEqual(member.handle, "Synthetic Member");
        assert.strictEqual(member.lifetime._tag, "Expiring");
        assert.include(pages.started.url, `client_id=${apps.pages.id}`);
        assert.include(pages.scope, "r_organization_social_feed");
        // Only the page the member may post to is offered, with its token's member kept.
        assert.strictEqual(pages.reached.length, 1);
        assert.strictEqual(page.platformAccountId, "urn:li:organization:5511");
        assert.strictEqual(page.handle, "synthetic-company");
        assert.strictEqual(page.displayName, "Synthetic Company");
        assert.strictEqual(page.secret.account?.server, "urn:li:person:synthetic-member");
      }),
  );

  for (const locale of ["string", "object"] as const) {
    it.effect(
      `a member signs in whether LinkedIn answers the locale as a string or an object (${locale})`,
      () =>
        Effect.gen(function* () {
          const { member } = yield* setUp({ locale });
          assert.deepStrictEqual(
            [member.platformAccountId, member.handle, member.avatarUrl],
            ["synthetic-member", "Synthetic Member", "https://media.linkedin.test/p.png"],
          );
        }),
    );
  }

  it.effect("a callback with another app's code is refused", () =>
    Effect.gen(function* () {
      const { linkedin, adapter } = yield* setUp();
      if (adapter.signIn._tag !== "Redirect") return assert.fail("a page");
      const started = yield* adapter.signIn.start({ state: "s", redirectUri, server: null });
      const { code } = linkedin.approve(started.url);
      const refused = yield* adapter.signIn
        .complete({ code, redirectUri, kept: "pages", server: null })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "SignInRefused" ? refused.reason : refused._tag,
        "denied",
      );
    }),
  );

  it.effect(
    "a member's post goes out with its image, its commentary escaped, every call naming the version",
    () =>
      Effect.gen(function* () {
        const { linkedin, adapter, member } = yield* setUp();
        const call = yield* callOf(member.secret, "key-image");
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const [post] = linkedin.posts();
        assert.strictEqual(post?.body["author"], "urn:li:person:synthetic-member");
        assert.strictEqual(
          post?.body["commentary"],
          "Hello from a synthetic test {hashtag|\\#|peal} https://peal.example",
        );
        assert.deepStrictEqual(post?.body["content"], {
          media: { id: "urn:li:image:D511", altText: "A synthetic pixel" },
        });
        assert.strictEqual(
          outcome._tag === "Live" ? outcome.permalink : null,
          `https://www.linkedin.com/feed/update/${post?.urn}/`,
        );
        assert.deepStrictEqual([...linkedin.versions()], ["202610"]);
      }),
  );

  it.live(
    "a page's video goes up in the parts LinkedIn asks, a part read at a time, and the post waits for its processing",
    () =>
      Effect.gen(function* () {
        const { linkedin, files, adapter, page } = yield* setUp();
        linkedin.processFor(2);
        const call = yield* callOf(page.secret, "key-video", {
          media: [{ assetId: video, altText: "" }],
        });
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        const parts = linkedin.uploads().filter((each) => each.path.includes(":part"));
        assert.strictEqual(parts.length, 2);
        assert.isFalse(parts.some((each) => each.authorized));
        assert.isBelow(files.largestRead(), videoBytes.byteLength);
        assert.deepStrictEqual(linkedin.posts()[0]?.body["content"], {
          media: { id: "urn:li:video:D511" },
        });
      }),
  );

  it.live("a PDF shows alone under its title", () =>
    Effect.gen(function* () {
      const { linkedin, adapter, page } = yield* setUp();
      const pdfCall = yield* callOf(page.secret, "key-pdf", {
        media: [{ assetId: pdf, altText: "" }],
        options: { platform: "linkedin", documentTitle: "Synthetic deck" },
      });
      yield* adapter.publish(pdfCall);
      assert.deepStrictEqual(linkedin.posts()[0]?.body["content"], {
        media: { id: "urn:li:document:D511", title: "Synthetic deck" },
      });
      const mixedCall = yield* callOf(page.secret, "key-mixed", {
        media: [
          { assetId: pdf, altText: "" },
          { assetId: image, altText: "" },
        ],
      });
      const mixed = yield* adapter.publish(mixedCall).pipe(Effect.flip);
      assert.deepStrictEqual(
        [mixed._tag, "code" in mixed ? mixed.code : null],
        ["MediaRefused", "documentWithOtherMedia"],
      );
    }),
  );

  it.effect(
    "a link shows as a card, the post's image its thumbnail, who sees it and resharing as the options say",
    () =>
      Effect.gen(function* () {
        const { linkedin, adapter, member } = yield* setUp();
        const linkCall = yield* callOf(member.secret, "key-link", {
          options: {
            platform: "linkedin",
            linkUrl: "https://peal.example/a",
            linkTitle: "A synthetic page",
            visibility: "connections",
            disableReshare: true,
          },
        });
        yield* adapter.publish(linkCall);
        const [post] = linkedin.posts();
        assert.deepStrictEqual(post?.body["content"], {
          article: {
            source: "https://peal.example/a",
            title: "A synthetic page",
            thumbnail: "urn:li:image:D511",
          },
        });
        assert.strictEqual(post?.body["visibility"], "CONNECTIONS");
        assert.strictEqual(post?.body["isReshareDisabledByAuthor"], true);
      }),
  );

  it.effect(
    "a page's post whose answer was lost is found among the page's newest, never sent twice; a member's stays unknown",
    () =>
      Effect.gen(function* () {
        const { linkedin, http, adapter, page, member } = yield* setUp();
        const call = yield* callOf(page.secret, "key-lost", { media: [] });
        yield* http.next(
          api,
          (request) => request.method === "POST" && request.path === "/rest/posts",
          "loseAnswer",
        );
        const published = yield* adapter.publish(call);
        assert.deepStrictEqual(published, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        const resumed = yield* adapter.resume(call);
        assert.strictEqual(
          resumed._tag === "Live" ? resumed.platformPostId : null,
          linkedin.posts()[0]?.urn,
        );
        assert.strictEqual(linkedin.posts().length, 1);
        const theirs = yield* callOf(member.secret, "key-member-lost", { media: [] });
        yield* http.next(
          api,
          (request) => request.method === "POST" && request.path === "/rest/posts",
          "loseAnswer",
        );
        yield* adapter.publish(theirs);
        const memberResumed = yield* adapter.resume(theirs);
        assert.deepStrictEqual(memberResumed, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual(linkedin.posts().length, 2);
      }),
  );

  it.effect("a member's call resumed before its post was sent (no note) sends it now, once", () =>
    Effect.gen(function* () {
      const { linkedin, adapter, member } = yield* setUp();
      const call = yield* callOf(member.secret, "key-never-sent", { media: [] });
      const resumed = yield* adapter.resume(call);
      assert.strictEqual(resumed._tag, "Live");
      assert.strictEqual(linkedin.posts().length, 1);
    }),
  );

  it.effect("a call that never reached LinkedIn is unavailable", () =>
    Effect.gen(function* () {
      const { member } = yield* setUp();
      const unreached = yield* linkedinAdapter(settings).pipe(
        Effect.provide([fakeHttp({}).layer, manyFiles().layer, MemoryCallNotes]),
      );
      const call = yield* callOf(member.secret, "key-unsent", { media: [] });
      const refused = yield* unreached.publish(call).pipe(Effect.flip);
      assert.strictEqual(refused._tag, "Unavailable");
    }),
  );

  it.effect("edits a post's commentary, deletes it, and one already gone is alreadyGone", () =>
    Effect.gen(function* () {
      const { linkedin, adapter, page } = yield* setUp();
      const call = yield* callOf(page.secret, "key-change", { media: [] });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live" || adapter.edit === undefined || adapter.remove === undefined)
        return assert.fail("live, and LinkedIn edits");
      const change = { grant: grantOf(page), platformPostId: live.platformPostId, resumed: false };
      yield* adapter.edit({ ...change, text: "edited (synthetic)" });
      assert.strictEqual(linkedin.posts()[0]?.body["commentary"], "edited \\(synthetic\\)");
      const firstRemoval = yield* adapter.remove(change);
      assert.deepStrictEqual(firstRemoval, { alreadyGone: false });
      const secondRemoval = yield* adapter.remove(change);
      assert.deepStrictEqual(secondRemoval, { alreadyGone: true });
    }),
  );

  it.effect(
    "a page's first comment goes under its post as the page, a lost one is found; a member's profile takes none",
    () =>
      Effect.gen(function* () {
        const { linkedin, http, adapter, page, member } = yield* setUp();
        const rootCall = yield* callOf(page.secret, "key-root", { media: [] });
        const live = yield* adapter.publish(rootCall);
        if (live._tag !== "Live" || adapter.reply === undefined || adapter.findReply === undefined)
          return assert.fail("LinkedIn comments");
        const startedAt = (yield* callOf(page.secret, "unused")).startedAt;
        const call = {
          grant: grantOf(page),
          platformPostId: live.platformPostId,
          kind: "comment" as const,
          text: "a synthetic first comment",
          idempotencyKey: "k",
          startedAt,
        };
        yield* http.next(
          api,
          (request) => request.method === "POST" && request.path.endsWith("/comments"),
          "loseAnswer",
        );
        const replyOutcome = yield* adapter.reply(call);
        assert.deepStrictEqual(replyOutcome, {
          _tag: "Unknown",
          reason: "noResponse",
        });
        assert.strictEqual((yield* adapter.findReply(call))._tag, "Live");
        assert.strictEqual(linkedin.comments().length, 1);
        assert.strictEqual(linkedin.comments()[0]?.actor, linkedin.page);
        const refused = yield* adapter.reply({ ...call, grant: grantOf(member) }).pipe(Effect.flip);
        assert.deepStrictEqual(
          [refused._tag, "code" in refused ? refused.code : null],
          ["ContentRefused", "partsNotSupported"],
        );
      }),
  );

  it.effect("a bare 401 from something on the way is not the token's; LinkedIn's own 401 is", () =>
    Effect.gen(function* () {
      const { rest, adapter, page } = yield* setUp();
      const post = (request: { readonly method: string; readonly path: string }) =>
        request.method === "POST" && request.path === "/rest/posts";
      rest.answerNext(post, { status: 401, text: "<html>synthetic proxy</html>" });
      const bareCall = yield* callOf(page.secret, "key-bare-401", { media: [] });
      const bare = yield* adapter.publish(bareCall).pipe(Effect.flip);
      assert.strictEqual(bare._tag, "Unavailable");
      rest.answerNext(post, {
        status: 401,
        body: { status: 401, serviceErrorCode: 65_600, code: "REVOKED_ACCESS_TOKEN" },
      });
      const ownCall = yield* callOf(page.secret, "key-own-401", { media: [] });
      const own = yield* adapter.publish(ownCall).pipe(Effect.flip);
      assert.strictEqual(own._tag, "TokenRefused");
    }),
  );

  it.effect(
    "a renewal answered by something else than the platform's OAuth refusal keeps the token; a 400 or 401 is the token's",
    () =>
      Effect.gen(function* () {
        const { tokens, adapter, page } = yield* setUp({ refreshTokens: true });
        tokens.answerNext(
          () => true,
          { status: 403, text: "<html>synthetic</html>" },
          { status: 404 },
          { status: 400 },
          { status: 401 },
        );
        const answers: Array<string> = [];
        for (let attempt = 0; attempt < 4; attempt += 1) {
          answers.push((yield* adapter.renew!(grantOf(page)).pipe(Effect.flip))._tag);
        }
        // A 403 page and a 404 from something on the way (a proxy), then a bare 400 and 401.
        assert.deepStrictEqual(answers, [
          "Unavailable",
          "Unavailable",
          "TokenRefused",
          "TokenRefused",
        ]);
      }),
  );

  it.effect(
    "a refused token is the token's; a page's renews with its refresh token, a member's cannot",
    () =>
      Effect.gen(function* () {
        const { linkedin, adapter, page, member } = yield* setUp({ refreshTokens: true });
        linkedin.expire();
        const expiredCall = yield* callOf(page.secret, "key-expired", { media: [] });
        const refused = yield* adapter.publish(expiredCall).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenRefused");
        if (adapter.renew === undefined) return assert.fail("LinkedIn renews pages");
        assert.strictEqual(page.lifetime._tag, "Renewable");
        const renewed = yield* adapter.renew(grantOf(page));
        assert.strictEqual(renewed.secret.account?.id, linkedin.page);
        const renewedCall = yield* callOf(renewed.secret, "key-renewed", { media: [] });
        const republished = yield* adapter.publish(renewedCall);
        assert.strictEqual(republished._tag, "Live");
        assert.strictEqual(
          (yield* adapter.renew(grantOf(member)).pipe(Effect.flip))._tag,
          "TokenRefused",
        );
      }),
  );

  it.effect("reads a page's post statistics and followers; a member's profile has none", () =>
    Effect.gen(function* () {
      const { linkedin, adapter, metrics, page, member } = yield* setUp();
      const call = yield* callOf(page.secret, "key-stats", { media: [] });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live") return assert.fail("live");
      const read = { socialAccountId, secret: page.secret, scopes: page.scopes };
      const postStats = yield* metrics.post({ ...read, platformPostId: live.platformPostId });
      assert.deepStrictEqual(postStats, {
        _tag: "Counted",
        metrics: {
          likes: 9,
          comments: 2,
          shares: 1,
          quotes: null,
          impressions: 300,
          clicks: 4,
          reach: 250,
          saves: null,
          views: null,
        },
      });
      // A post under a `ugcPost` URN, asked in `ugcPosts`: the fake answers nothing for one asked in `shares`.
      const ugcPost = linkedin.ugcPostBy(linkedin.page, "a synthetic ugcPost");
      const ugcStats = yield* metrics.post({ ...read, platformPostId: ugcPost });
      assert.deepStrictEqual(ugcStats, {
        _tag: "Counted",
        metrics: {
          likes: 5,
          comments: 1,
          shares: 0,
          quotes: null,
          impressions: 120,
          clicks: 2,
          reach: 100,
          saves: null,
          views: null,
        },
      });
      // A ugcPost LinkedIn returns nothing for counts zero, as LinkedIn says; a URN of neither kind is missing.
      const emptyUgcStats = yield* metrics.post({ ...read, platformPostId: "urn:li:ugcPost:1" });
      assert.deepStrictEqual(emptyUgcStats, {
        _tag: "Counted",
        metrics: {
          likes: 0,
          comments: 0,
          shares: 0,
          quotes: null,
          impressions: 0,
          clicks: 0,
          reach: 0,
          saves: null,
          views: null,
        },
      });
      const missingStats = yield* metrics.post({ ...read, platformPostId: "urn:li:activity:1" });
      assert.deepStrictEqual(missingStats, { _tag: "Missing" });
      assert.deepStrictEqual((yield* metrics.socialAccount(read)).counters, {
        followers: 1234,
        following: null,
        posts: null,
      });
      const unsupported = yield* metrics
        .socialAccount({ socialAccountId, secret: member.secret, scopes: member.scopes })
        .pipe(Effect.flip);
      assert.strictEqual(
        unsupported._tag === "Unreadable" ? unsupported.reason : unsupported._tag,
        "unsupported",
      );
    }),
  );

  it.effect(
    "the inbox reads a page's comments and their answers, replies as the page, finds a lost reply, and keeps to the day's calls",
    () =>
      Effect.gen(function* () {
        const { linkedin, http, adapter, inbox, page } = yield* setUp();
        const publishCall = yield* callOf(page.secret, "key-inbox", { media: [] });
        const live = yield* adapter.publish(publishCall);
        if (live._tag !== "Live") return assert.fail("live");
        const theirs = linkedin.commentFrom(
          live.platformPostId,
          "urn:li:person:someone",
          "a synthetic question",
        );
        const startedAt = (yield* callOf(page.secret, "unused")).startedAt;
        const call = {
          secret: page.secret,
          text: "a synthetic answer",
          idempotencyKey: "k",
          startedAt,
          platformCommentId: theirs.urn,
        };
        yield* http.next(
          api,
          (request) => request.method === "POST" && request.path.endsWith("/comments"),
          "loseAnswer",
        );
        const replyOutcome = yield* inbox.comments.reply(call);
        assert.deepStrictEqual(replyOutcome, {
          _tag: "Unconfirmed",
          reason: "noResponse",
        });
        assert.strictEqual((yield* inbox.comments.findReply(call))._tag, "Sent");
        const read = yield* inbox.comments.read({
          secret: page.secret,
          platformPostId: live.platformPostId,
        });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.isTrue(read.complete);
        assert.deepStrictEqual(
          read.comments.map((each) => [each.text, each.parentId === null, each.fromSocialAccount]),
          [
            ["a synthetic question", true, false],
            ["a synthetic answer", false, true],
          ],
        );
        assert.isNotNull(read.refreshBy);
        const gone = yield* inbox.comments.read({
          secret: page.secret,
          platformPostId: "urn:li:share:1",
        });
        assert.strictEqual(gone._tag, "Missing");
      }),
  );

  it.effect(
    "the inbox reads every page of a post's comments, past LinkedIn's ten a page, a hundred at a time",
    () =>
      Effect.gen(function* () {
        const { linkedin, adapter, inbox, page } = yield* setUp();
        const call = yield* callOf(page.secret, "key-paged", { media: [] });
        const live = yield* adapter.publish(call);
        if (live._tag !== "Live") return assert.fail("live");
        for (let index = 0; index < 150; index += 1)
          linkedin.commentFrom(
            live.platformPostId,
            "urn:li:person:someone",
            `synthetic comment ${index}`,
          );
        const read = yield* inbox.comments.read({
          secret: page.secret,
          platformPostId: live.platformPostId,
        });
        if (read._tag !== "Read") return assert.fail(read._tag);
        assert.isTrue(read.complete);
        assert.strictEqual(new Set(read.comments.map((each) => each.platformCommentId)).size, 150);
        assert.deepStrictEqual(
          linkedin.commentPages().map(({ start, count }) => [start, count]),
          [
            ["0", "100"],
            ["100", "100"],
          ],
        );
      }),
  );

  it.effect("comment reads stop at the member's calls for the day", () =>
    Effect.gen(function* () {
      const { adapter, inbox, page } = yield* setUp({ dailyCalls: 1 });
      const call = yield* callOf(page.secret, "key-budget", { media: [] });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live") return assert.fail("live");
      assert.strictEqual(
        (yield* inbox.comments.read({ secret: page.secret, platformPostId: live.platformPostId }))
          ._tag,
        "Read",
      );
      assert.strictEqual(
        (yield* inbox.comments.read({ secret: page.secret, platformPostId: live.platformPostId }))
          ._tag,
        "PutOff",
      );
    }),
  );

  it.effect("the day's calls are the cluster's: a second runner's inbox finds them spent", () =>
    Effect.gen(function* () {
      const { adapter, inbox, elsewhere, page } = yield* setUp({ dailyCalls: 1 });
      const call = yield* callOf(page.secret, "key-budget-cluster", { media: [] });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live") return assert.fail("live");
      assert.strictEqual(
        (yield* inbox.comments.read({ secret: page.secret, platformPostId: live.platformPostId }))
          ._tag,
        "Read",
      );
      assert.strictEqual(
        (yield* elsewhere.comments.read({
          secret: page.secret,
          platformPostId: live.platformPostId,
        }))._tag,
        "PutOff",
      );
    }),
  );

  it.effect(
    "the adapter answers the composer's lookups: a page by its address on a page's account, nothing on a member's",
    () =>
      Effect.gen(function* () {
        const { adapter, page, member } = yield* setUp();
        const ask = { _tag: "LinkedInOrganizations", vanityName: "synthetic-company" } as const;
        const foundOrgs = yield* adapter.lookup(grantOf(page), ask);
        assert.deepStrictEqual(foundOrgs, {
          _tag: "LinkedInOrganizations",
          organizations: [
            {
              name: "Synthetic Company",
              urn: "urn:li:organization:5511",
              vanityName: "synthetic-company",
            },
          ],
        });
        const emptyOrgs = yield* adapter.lookup(grantOf(page), { ...ask, vanityName: "nobody" });
        assert.deepStrictEqual(emptyOrgs, {
          _tag: "LinkedInOrganizations",
          organizations: [],
        });
        const memberLookup = yield* adapter.lookup(grantOf(member), ask);
        assert.isUndefined(memberLookup);
        const wrongKindLookup = yield* adapter.lookup(grantOf(page), {
          _tag: "PinterestBoards",
          cursor: null,
        });
        assert.isUndefined(wrongKindLookup);
      }),
  );
});
