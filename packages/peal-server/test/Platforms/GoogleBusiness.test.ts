import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { GoogleBusinessOptions } from "peal-domain-publishing/Rules/TargetOptions";
import {
  googleBusinessAdapter,
  localPostOf,
} from "../../src/Platforms/GoogleBusiness/GoogleBusinessAdapter.ts";
import { googleBusinessInbox } from "../../src/Platforms/GoogleBusiness/GoogleBusinessInbox.ts";
import { googleBusinessMetrics } from "../../src/Platforms/GoogleBusiness/GoogleBusinessMetrics.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeGoogleBusiness } from "./googleBusinessFake.ts";
import { fakeGoogleOAuth, googleOrigins } from "./googleFake.ts";
import { callOf, OnePng, socialAccountId } from "./support.ts";

// The Business Profile adapter, its reviews and its numbers against fakes
// of Google's sign-in and the Business Profile APIs: a choice of the
// verified locations an account reaches, a local post with its photo
// fetched by Google, one Google still processes, an answer lost and looked
// for (never sent again), delete and edit, a project without access, and
// the reviews read, answered and looked at again.

const redirectUri = "https://app.peal.test/connect/googleBusiness/callback";

const setUp = (options: { readonly processing?: boolean } = {}) =>
  Effect.gen(function* () {
    const oauth = fakeGoogleOAuth();
    const business = fakeGoogleBusiness(oauth, options);
    const http = fakeHttp({ [googleOrigins.oauth]: oauth.handler, ...business.servers });
    const context = yield* Layer.build(Layer.mergeAll(http.layer, OnePng));
    const adapter = yield* googleBusinessAdapter({
      client: {
        clientId: "synthetic-google-client",
        clientSecret: Redacted.make("synthetic-google-client-secret"),
      },
      confirmDelays: ["10 millis", "10 millis"],
    }).pipe(Effect.provide(context));
    const signIn = adapter.signIn;
    if (signIn._tag !== "Redirect") return yield* Effect.die("Business Profile signs in on a page");
    const started = yield* signIn.start({ state: "synthetic-state", redirectUri, server: null });
    const reached = yield* signIn.complete({
      ...oauth.approve(started.url),
      redirectUri,
      kept: started.kept,
      server: null,
    });
    const [location] = reached;
    if (location === undefined) return yield* Effect.die("one location reached");

    const secret: Secret = { ...location.secret, scopes: location.scopes };
    return { oauth, business, http, adapter, signIn, started, reached, secret, context };
  }).pipe(Effect.scoped);

describe("Google Business Profile", () => {
  it.effect("offers the verified locations of every account the Google user manages", () =>
    Effect.gen(function* () {
      const { started, reached } = yield* setUp();
      assert.include(
        new URL(started.url).searchParams.get("scope") ?? "",
        "https://www.googleapis.com/auth/business.manage",
      );
      assert.strictEqual(reached.length, 1);
      assert.strictEqual(reached[0]?.platformAccountId, "accounts/111/locations/222");
      assert.strictEqual(reached[0]?.handle, "1 Synthetic Street, Nantes");
      assert.strictEqual(reached[0]?.displayName, "Synthetic Bakery");
      assert.strictEqual(reached[0]?.secret.grant, "synthetic-google-user-1");
    }),
  );

  it.effect("a project Google gave no access yet makes connecting unavailable", () =>
    Effect.gen(function* () {
      const { oauth, business, signIn } = yield* setUp();
      if (signIn._tag !== "Redirect") return;
      business.noAccess();
      const started = yield* signIn.start({ state: "s2", redirectUri, server: null });
      const refused = yield* signIn
        .complete({ ...oauth.approve(started.url), redirectUri, kept: started.kept, server: null })
        .pipe(Effect.flip);
      assert.strictEqual(
        refused._tag === "Unavailable" ? refused.code : refused._tag,
        "businessProfileUnavailable",
      );
    }),
  );

  it.effect(
    "an event becomes a local post with its schedule, its button and its photo by address",
    () =>
      Effect.sync(() => {
        const options: GoogleBusinessOptions = {
          platform: "googleBusiness",
          postType: "event",
          title: "Tasting",
          startsAt: "2026-12-05T09:00",
          endsAt: "2026-12-05T18:30",
          callToAction: "learnMore",
          callToActionUrl: "https://peal.example/tasting",
        };
        assert.deepStrictEqual(
          localPostOf("Come taste", options, ["https://bucket.invalid/synthetic"]),
          {
            topicType: "EVENT",
            summary: "Come taste",
            event: {
              title: "Tasting",
              schedule: {
                startDate: { year: 2026, month: 12, day: 5 },
                startTime: { hours: 9, minutes: 0, seconds: 0, nanos: 0 },
                endDate: { year: 2026, month: 12, day: 5 },
                endTime: { hours: 18, minutes: 30, seconds: 0, nanos: 0 },
              },
            },
            callToAction: { actionType: "LEARN_MORE", url: "https://peal.example/tasting" },
            media: [{ mediaFormat: "PHOTO", sourceUrl: "https://bucket.invalid/synthetic" }],
          },
        );
      }),
  );

  it.live(
    "a post goes out with its photo fetched by Google; one Google still processes is read again",
    () =>
      Effect.gen(function* () {
        const { business, adapter, secret } = yield* setUp({ processing: true });
        const call = yield* callOf(secret, "key-post");
        const outcome = yield* adapter.publish(call);
        assert.strictEqual(outcome._tag, "Live");
        if (outcome._tag !== "Live") return;
        assert.strictEqual(outcome.platformPostId, "accounts/111/locations/222/localPosts/1");
        assert.strictEqual(outcome.permalink, "https://local.google.com/place?id=1");
        assert.deepStrictEqual(business.posts()[0]?.body["media"], [
          { mediaFormat: "PHOTO", sourceUrl: "https://bucket.invalid/synthetic" },
        ]);
      }),
  );

  it.effect("a post whose answer was lost is found among the location's, never sent twice", () =>
    Effect.gen(function* () {
      const { business, http, adapter, secret } = yield* setUp();
      const call = yield* callOf(secret, "key-lost", { media: [] });
      yield* http.next(
        googleOrigins.business,
        (request) => request.method === "POST",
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
        business.posts()[0]?.name,
      );
      assert.strictEqual(business.posts().length, 1);
      // A call never made is not found, and is not sent from `resume` either.
      const never = yield* callOf(secret, "key-never", { media: [], text: "Never sent" });
      const neverResumed = yield* adapter.resume(never);
      assert.deepStrictEqual(neverResumed, {
        _tag: "Unknown",
        reason: "noResponse",
      });
      assert.strictEqual(business.posts().length, 1);
    }),
  );

  it.effect("a connection that broke before the answer is unknown, never sent again", () =>
    Effect.gen(function* () {
      const { business, http, adapter, secret } = yield* setUp();
      yield* http.next(googleOrigins.business, () => true, "unreachable");
      const call = yield* callOf(secret, "key-unreached", { media: [] });
      const outcome = yield* adapter.publish(call);
      // `unreachable` is a connection that broke: the post may be there, so it is unknown.
      assert.strictEqual(outcome._tag, "Unknown");
      assert.strictEqual(business.posts().length, 0);
    }),
  );

  it.effect("deletes and edits a post of its own location; one already gone says so", () =>
    Effect.gen(function* () {
      const { business, adapter, secret } = yield* setUp();
      const call = yield* callOf(secret, "key-change", { media: [] });
      const live = yield* adapter.publish(call);
      if (live._tag !== "Live" || adapter.edit === undefined || adapter.remove === undefined)
        return assert.fail("live");
      const grant = { socialAccountId, secret };
      yield* adapter.edit({
        grant,
        platformPostId: live.platformPostId,
        resumed: false,
        text: "Edited",
      });
      assert.strictEqual(business.posts()[0]?.summary, "Edited");
      const removed = yield* adapter.remove({
        grant,
        platformPostId: live.platformPostId,
        resumed: false,
      });
      assert.deepStrictEqual(removed, { alreadyGone: false });
      const removedAgain = yield* adapter.remove({
        grant,
        platformPostId: live.platformPostId,
        resumed: true,
      });
      assert.deepStrictEqual(removedAgain, { alreadyGone: true });
      const other = yield* adapter
        .remove({ grant, platformPostId: "accounts/9/locations/9/localPosts/1", resumed: false })
        .pipe(Effect.flip);
      assert.strictEqual(
        other._tag === "ContentRefused" ? other.code : other._tag,
        "invalidPlatformId",
      );
    }),
  );

  it.effect(
    "a refused token is the token's; a project without access is rate limited, never the account's",
    () =>
      Effect.gen(function* () {
        const { oauth, business, adapter, secret } = yield* setUp();
        const call = yield* callOf(secret, "key-quota", { media: [] });
        business.noAccess();
        assert.strictEqual((yield* adapter.publish(call).pipe(Effect.flip))._tag, "RateLimited");
        oauth.expireAccessTokens();
        assert.strictEqual((yield* adapter.publish(call).pipe(Effect.flip))._tag, "TokenRefused");
      }),
  );

  it.effect("reads the location's reviews, answers one, and finds the answer shown", () =>
    Effect.gen(function* () {
      const { business, secret, context } = yield* setUp();
      const named = business.plantReview("Lovely bread");
      business.plantReview("Anonymous praise", true);
      const inbox = yield* googleBusinessInbox.pipe(Effect.provide(context));
      const read = yield* inbox.reviews.read({ secret });
      assert.isTrue(read._tag === "Read" && read.complete);
      if (read._tag !== "Read") return;
      assert.deepStrictEqual(
        read.reviews.map((review) => [
          review.reviewer,
          review.stars,
          review.photos,
          review.locationReply,
        ]),
        [
          ["Synthetic Reviewer", 4, 1, null],
          [null, 4, 1, null],
        ],
      );
      const startedAt = yield* DateTime.now;
      const sent = yield* inbox.reviews.reply({
        secret,
        platformReviewId: named,
        text: "Thank you!",
        idempotencyKey: "rr1",
        startedAt,
      });
      assert.strictEqual(sent._tag, "Sent");
      assert.strictEqual(business.reviews()[0]?.reply, "Thank you!");
      const foundMatch = yield* inbox.reviews.findReply({
        secret,
        platformReviewId: named,
        text: " Thank you! ",
      });
      assert.strictEqual(foundMatch, "Shown");
      const foundOther = yield* inbox.reviews.findReply({
        secret,
        platformReviewId: named,
        text: "Other",
      });
      assert.strictEqual(foundOther, "NotShown");
      const gone = yield* inbox.reviews
        .reply({
          secret,
          platformReviewId: `${business.location}/reviews/missing`,
          text: "Hi",
          idempotencyKey: "rr2",
          startedAt,
        })
        .pipe(Effect.flip);
      assert.strictEqual(gone.reason, "reviewGone");
      // None listed while Google counts none: complete, so nothing kept is taken for deleted wrongly.
      assert.strictEqual(business.reviews().length, 2);
      // The location's reply withdrawn: deleted, and asking again, or for a review gone, is done.
      yield* inbox.reviews.deleteReply({ secret, platformReviewId: named });
      assert.isNull(business.reviews()[0]?.reply ?? null);
      yield* inbox.reviews.deleteReply({ secret, platformReviewId: named });
      yield* inbox.reviews.deleteReply({
        secret,
        platformReviewId: `${business.location}/reviews/missing`,
      });
    }),
  );

  it.effect("reads the location's daily views; a post's numbers are not Google's to give", () =>
    Effect.gen(function* () {
      const { secret, context } = yield* setUp();
      const metrics = yield* googleBusinessMetrics.pipe(Effect.provide(context));
      const read = yield* metrics.socialAccount({ socialAccountId, secret, scopes: [] });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(read.days)), [
        { day: "2026-11-28", views: 10 + 11 + 12 + 13, reach: null },
      ]);
      assert.deepStrictEqual(read.counters, { followers: null, following: null, posts: null });
      const post = yield* metrics
        .post({ socialAccountId, secret, scopes: [], platformPostId: "x" })
        .pipe(Effect.flip);
      assert.strictEqual(post._tag === "Unreadable" ? post.reason : post._tag, "unsupported");
    }),
  );
});
