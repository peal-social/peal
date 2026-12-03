import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { CallInFlight } from "../src/Article/CallInFlight.rejection.ts";
import { DeleteArticle } from "../src/Article/DeleteArticle.command.ts";
import { EraseArticle } from "../src/Article/EraseArticle.command.ts";
import { RetryArticle } from "../src/Article/RetryArticle.command.ts";
import { ArticleScheduled, ScheduleArticle } from "../src/Article/ScheduleArticle.command.ts";
import {
  ArticleMissed,
  PublishingStarted,
  StartPublishing,
} from "../src/Article/StartPublishing.command.ts";
import { holderOf, Media } from "../src/Clearance/Media.external.ts";
import { BadRequest } from "../src/Send/BadRequest.rejection.ts";
import type { Live, Outcome, Settlement } from "../src/Send/Call.ts";
import {
  ArticleSettled,
  CallEnded,
  EndCall,
  SitePostClaimed,
} from "../src/Send/EndCall.command.ts";
import { MediaRejected } from "../src/Send/MediaRejected.rejection.ts";
import { Plan } from "../src/Send/Plan.external.ts";
import { PlatformUnavailable } from "../src/Send/PlatformUnavailable.rejection.ts";
import { RateLimited } from "../src/Send/RateLimited.rejection.ts";
import { SendArticle } from "../src/Send/SendArticle.saga.ts";
import { Site } from "../src/Send/Site.external.ts";
import { SitePost } from "../src/Send/SitePost.aggregate.ts";
import { sitePostIdOf } from "../src/Send/SitePost.id.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import { TokenExpired } from "../src/Send/TokenExpired.rejection.ts";
import {
  article,
  articleId,
  as,
  at,
  blog,
  cleared,
  cover,
  created,
  hello,
  illustrated,
  images,
  otherId,
  paris,
  roundOf,
  scheduled,
  started,
  story,
  told,
} from "./fixtures.ts";

const noon = "2026-11-30T12:00:00Z";

const live = (id = "101", found = false): Live => ({
  _tag: "Live",
  platformPostId: id,
  permalink: `https://blog.example/${id}`,
  found,
});

const keyOf = (attempt = 1, n = 0) => `article-1/${n}/${attempt}`;

const callStarted = (attempt = 1, kind: "publish" | "find" = "publish", since = noon, n = 0) =>
  CallStarted.make({
    round: n,
    attempt,
    kind,
    since: at(since),
    idempotencyKey: keyOf(attempt, n),
  });

const callEnded = (outcome: Outcome, after: CallEnded["after"], attempt = 1, n = 0) =>
  CallEnded.make({ round: n, attempt, outcome, after });

const settled = (settlement: Settlement, toCheck: string | null = null, n = 0) =>
  ArticleSettled.make({
    round: n,
    settlement,
    toCheck: toCheck === null ? null : at(toCheck),
    released: [],
  });

const published = (when: string, id = "101", n = 0) =>
  settled(
    {
      _tag: "Published",
      platformPostId: id,
      permalink: `https://blog.example/${id}`,
      publishedAt: at(when),
    },
    null,
    n,
  );

const refused = (
  refusal: "PlatformUnavailable" | "RateLimited" | "TokenExpired" | "MediaRejected" | "BadRequest",
  code: string | null = null,
  retryAfterMillis: number | null = null,
): Outcome => ({ _tag: "Refused", refusal, code, retryAfterMillis });

const claimed = (id = "101", by = articleId) =>
  Story.then(SitePost.ref(sitePostIdOf(blog, id)), SitePostClaimed.make({ articleId: by }));

// An article due at noon whose round started: what a crash leaves.
const due = [
  Story.clock(noon),
  Story.given(article, created(), scheduled(noon), started(noon)),
] as const;

// Run the round's saga again, as the engine does after a restart.
const runAgain = (n = 0) => Story.start(SendArticle, roundOf(n), { articleId, round: n });

const within = [
  Story.call(Plan.standing, {}),
  Story.succeed(Plan.standing, { _tag: "Within" }),
] as const;

describe("one call, recorded before it leaves and when it ends", () => {
  it.effect(
    "the site takes it: the article is published, and the site's post is its own, told once to the endpoints",
    () =>
      Effect.sync(() => void told.splice(0)).pipe(
        Effect.andThen(
          story(
            ...due,
            runAgain(),
            ...within,
            Story.then(article, callStarted()),
            Story.call(Site.publish, {
              articleId,
              socialAccountId: blog,
              idempotencyKey: keyOf(),
              startedAt: at(noon),
            }),
            Story.succeed(Site.publish, live()),
            Story.then(article, callEnded(live(), { _tag: "Stop" }), published(noon)),
            claimed(),
            Story.saga(SendArticle, roundOf(), { _tag: "Completed", result: undefined }),
          ),
        ),
        Effect.andThen(
          Effect.sync(() => {
            assert.deepStrictEqual(
              told.map((fact) => fact._tag),
              ["Published"],
            );
            assert.strictEqual(told[0]?.articleId, articleId);
            assert.ok(told[0]?.eventId.startsWith(`Article/${articleId}:`));
          }),
        ),
      ),
  );

  it.effect(
    "an unavailable site is tried again after the policy's wait, under a new attempt and key",
    () =>
      story(
        ...due,
        runAgain(),
        ...within,
        Story.then(article, callStarted()),
        Story.call(Site.publish, {}),
        Story.fail(Site.publish, PlatformUnavailable.make({ code: null })),
        Story.then(
          article,
          callEnded(refused("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }),
        ),
        Story.advance("59 seconds"),
        Story.then(article),
        Story.advance("1 second"),
        ...within,
        Story.then(article, callStarted(2, "publish", "2026-11-30T12:01:00Z")),
        Story.call(Site.publish, { idempotencyKey: keyOf(2) }),
        Story.succeed(Site.publish, live()),
        Story.then(
          article,
          callEnded(live(), { _tag: "Stop" }, 2),
          published("2026-11-30T12:01:00Z"),
        ),
        claimed(),
      ),
  );

  it.effect(
    "a gate busy with another call of the site is asked again a minute later, outside the outage's count",
    () =>
      story(
        ...due,
        runAgain(),
        ...within,
        Story.then(article, callStarted()),
        Story.call(Site.publish, {}),
        Story.fail(Site.publish, PlatformUnavailable.make({ code: "siteBusy" })),
        Story.then(
          article,
          callEnded(refused("PlatformUnavailable", "siteBusy"), {
            _tag: "Retry",
            delayMillis: 60_000,
          }),
        ),
        Story.advance("1 minute"),
        ...within,
        Story.then(article, callStarted(2, "publish", "2026-11-30T12:01:00Z")),
        Story.call(Site.publish, {}),
        Story.fail(Site.publish, PlatformUnavailable.make({ code: null })),
        // The busy gate counted nothing: the outage's first wait.
        Story.then(
          article,
          callEnded(refused("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }, 2),
        ),
        Story.advance("1 minute"),
        ...within,
        Story.then(article, callStarted(3, "publish", "2026-11-30T12:02:00Z")),
        Story.call(Site.publish, {}),
        Story.succeed(Site.publish, live()),
        Story.then(
          article,
          callEnded(live(), { _tag: "Stop" }, 3),
          published("2026-11-30T12:02:00Z"),
        ),
        claimed(),
      ),
  );

  it.effect("a rate limit waits as long as the site asked", () =>
    story(
      ...due,
      runAgain(),
      ...within,
      Story.then(article, callStarted()),
      Story.call(Site.publish, {}),
      Story.fail(Site.publish, RateLimited.make({ code: null, retryAfterMillis: 300000 })),
      Story.then(
        article,
        callEnded(refused("RateLimited", null, 300_000), { _tag: "Retry", delayMillis: 300_000 }),
      ),
      Story.advance("5 minutes"),
      ...within,
      Story.then(article, callStarted(2, "publish", "2026-11-30T12:05:00Z")),
      Story.call(Site.publish, {}),
      Story.succeed(Site.publish, live()),
      Story.then(
        article,
        callEnded(live(), { _tag: "Stop" }, 2),
        published("2026-11-30T12:05:00Z"),
      ),
      claimed(),
    ),
  );

  it.effect("a refused credential fails it at once: the website must be reconnected", () =>
    story(
      ...due,
      runAgain(),
      ...within,
      Story.then(article, callStarted()),
      Story.call(Site.publish, {}),
      Story.fail(Site.publish, TokenExpired.make()),
      Story.then(
        article,
        callEnded(refused("TokenExpired"), { _tag: "Stop" }),
        settled({ _tag: "Failed", reason: "tokenExpired", code: null }),
      ),
    ),
  );

  it.effect("a refusal Peal made itself keeps its own reason", () =>
    story(
      ...due,
      runAgain(),
      ...within,
      Story.then(article, callStarted()),
      Story.call(Site.publish, {}),
      Story.fail(Site.publish, BadRequest.make({ code: "socialAccountDisconnected" })),
      Story.then(
        article,
        callEnded(refused("BadRequest", "socialAccountDisconnected"), { _tag: "Stop" }),
        settled({
          _tag: "Failed",
          reason: "socialAccountDisconnected",
          code: "socialAccountDisconnected",
        }),
      ),
    ),
  );

  it.effect(
    "a site's own code is never read as Peal's: its plan refused is the content rejected, with the code",
    () =>
      story(
        ...due,
        runAgain(),
        ...within,
        Story.then(article, callStarted()),
        Story.call(Site.publish, {}),
        Story.fail(Site.publish, BadRequest.make({ code: "sitePlanRequired" })),
        Story.then(
          article,
          callEnded(refused("BadRequest", "sitePlanRequired"), { _tag: "Stop" }),
          settled({ _tag: "Failed", reason: "contentRejected", code: "sitePlanRequired" }),
        ),
      ),
  );

  it.effect("a file the library no longer has is the media removed", () =>
    story(
      ...due,
      runAgain(),
      ...within,
      Story.then(article, callStarted()),
      Story.call(Site.publish, {}),
      Story.fail(Site.publish, MediaRejected.make({ code: "mediaUnavailable" })),
      Story.then(
        article,
        callEnded(refused("MediaRejected", "mediaUnavailable"), { _tag: "Stop" }),
        settled({ _tag: "Failed", reason: "mediaRemoved", code: "mediaUnavailable" }),
      ),
    ),
  );

  it.effect(
    "an unknown outcome is left to check, never sent again, and remembered for the next round",
    () =>
      story(
        ...due,
        runAgain(),
        ...within,
        Story.then(article, callStarted()),
        Story.call(Site.publish, {}),
        Story.succeed(Site.publish, { _tag: "Unknown", reason: "noResponse" }),
        Story.then(
          article,
          callEnded({ _tag: "Unknown", reason: "noResponse" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) }, noon),
        ),
        Story.advance("1 day"),
        Story.then(article),
      ),
  );

  it.effect(
    "an adapter that breaks during the call leaves it to check: the request may have left",
    () =>
      story(
        ...due,
        runAgain(),
        ...within,
        Story.then(article, callStarted()),
        Story.call(Site.publish, {}),
        Story.die(Site.publish, new Error("socket closed")),
        Story.then(
          article,
          callEnded({ _tag: "Unknown", reason: "adapterFailure" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "adapterFailure", attemptedAt: at(noon) }, noon),
        ),
      ),
  );

  it.effect("a workspace over its plan when the article is due sends nothing", () =>
    story(
      ...due,
      runAgain(),
      Story.call(Plan.standing, {}),
      Story.succeed(Plan.standing, { _tag: "Over" }),
      Story.then(
        article,
        callStarted(),
        callEnded(refused("BadRequest", "planLimit"), { _tag: "Stop" }),
        settled({ _tag: "Failed", reason: "planLimit", code: "planLimit" }),
      ),
    ),
  );
});

describe("a run that stops at any point of a call never sends twice", () => {
  it.effect("stopped before the call was recorded: nothing reached the site, so it is sent", () =>
    story(
      ...due,
      runAgain(),
      ...within,
      Story.then(article, callStarted()),
      Story.call(Site.publish, { idempotencyKey: keyOf() }),
      Story.succeed(Site.publish, live()),
      Story.then(article, callEnded(live(), { _tag: "Stop" }), published(noon)),
      claimed(),
    ),
  );

  it.effect(
    "stopped after the call was recorded: the site is searched for the post, which is never made again",
    () =>
      story(
        ...due,
        Story.given(article, callStarted()),
        Story.clock("2026-11-30T12:03:00Z"),
        runAgain(),
        Story.call(Site.resume, { idempotencyKey: keyOf(), startedAt: at(noon), since: at(noon) }),
        Story.succeed(Site.resume, live("101", true)),
        Story.then(
          article,
          callEnded(live("101", true), { _tag: "Stop" }),
          published("2026-11-30T12:03:00Z"),
        ),
        claimed(),
      ),
  );

  it.effect("the site's answer was lost and the search finds nothing sure: left to check", () =>
    story(
      ...due,
      Story.given(article, callStarted()),
      runAgain(),
      Story.call(Site.resume, {}),
      Story.succeed(Site.resume, { _tag: "Unknown", reason: "interrupted" }),
      Story.then(
        article,
        callEnded({ _tag: "Unknown", reason: "interrupted" }, { _tag: "Stop" }),
        settled({ _tag: "Unconfirmed", reason: "interrupted", attemptedAt: at(noon) }, noon),
      ),
    ),
  );

  it.effect(
    "a search the site refuses, or that cannot start, leaves it to check, never failed",
    () =>
      story(
        ...due,
        Story.given(article, callStarted()),
        runAgain(),
        Story.call(Site.resume, {}),
        Story.fail(Site.resume, PlatformUnavailable.make({ code: null })),
        Story.then(
          article,
          callEnded({ _tag: "Unknown", reason: "interrupted" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "interrupted", attemptedAt: at(noon) }, noon),
        ),
      ),
  );

  it.effect(
    "stopped after the call ended: the next run makes no call and records nothing new",
    () =>
      story(
        ...due,
        Story.given(article, callStarted(), callEnded(live(), { _tag: "Stop" }), published(noon)),
        runAgain(),
        Story.then(article),
        Story.saga(SendArticle, roundOf(), { _tag: "Completed", result: undefined }),
      ),
  );

  it.effect(
    "stopped during the wait before another try: it waits on, then makes the next attempt",
    () =>
      story(
        ...due,
        Story.given(
          article,
          callStarted(),
          callEnded(refused("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }),
        ),
        runAgain(),
        Story.then(article),
        Story.advance("1 minute"),
        ...within,
        Story.then(article, callStarted(2, "publish", "2026-11-30T12:01:00Z")),
        Story.call(Site.publish, { idempotencyKey: keyOf(2) }),
        Story.succeed(Site.publish, live()),
        Story.then(
          article,
          callEnded(live(), { _tag: "Stop" }, 2),
          published("2026-11-30T12:01:00Z"),
        ),
        claimed(),
      ),
  );
});

describe("stale work finds a state that refuses it", () => {
  it.effect("an article deleted between two tries is not sent: the next step stops", () =>
    story(
      ...due,
      runAgain(),
      ...within,
      Story.then(article, callStarted()),
      Story.call(Site.publish, {}),
      Story.fail(Site.publish, PlatformUnavailable.make({ code: null })),
      Story.then(
        article,
        callEnded(refused("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }),
      ),
      as(),
      Story.when(DeleteArticle.make({ articleId })),
      // Deleted, its history is removed at once: the round's next step finds nothing to send.
      Story.state(article, { _tag: "Absent" }),
      Story.advance("1 minute"),
      Story.then(article),
      Story.saga(SendArticle, roundOf(), { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("a deadline armed for a revision since replaced records nothing", () =>
    story(
      Story.clock(noon),
      Story.given(article, created(), scheduled(noon, 1), scheduled("2026-11-30T13:00:00Z", 2)),
      Story.when(StartPublishing.make({ articleId, revision: 1, round: 0 })),
      Story.then(article),
    ),
  );

  it.effect("deleting is refused while a call to the site is under way", () =>
    story(
      ...due,
      Story.given(article, callStarted()),
      as(),
      Story.when(DeleteArticle.make({ articleId })),
      Story.rejected(CallInFlight.make()),
    ),
  );

  it.effect(
    "a deadline over an hour late misses the article: nothing is sent late, and its files go back",
    () =>
      story(
        Story.clock("2026-11-30T10:00:00Z"),
        Story.given(article, created({ ...hello, coverId: cover })),
        as(),
        cleared({ files: images(cover) }),
        Story.when(
          ScheduleArticle.make({
            articleId,
            when: { _tag: "Instant", at: at("2026-11-30T11:00:00Z"), timeZone: paris },
          }),
        ),
        Story.then(article, scheduled("2026-11-30T11:00:00Z", 1, 0, [cover])),
        Story.clock("2026-11-30T12:30:00Z"),
        Story.then(article, ArticleMissed.make({ revision: 1, round: 0, released: [cover] })),
        Story.call(Media.release, { assetId: cover, holder: holderOf(articleId) }),
        Story.succeed(Media.release, undefined),
      ),
  );
});

describe("an article left to check is searched for before it is sent again", () => {
  const leftToCheck = [
    Story.clock("2026-11-30T15:00:00Z"),
    Story.given(
      article,
      created(),
      scheduled(noon),
      started(noon),
      callStarted(),
      callEnded({ _tag: "Unknown", reason: "noResponse" }, { _tag: "Stop" }),
      settled({ _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) }, noon),
    ),
    as(),
    cleared(),
    Story.when(RetryArticle.make({ articleId })),
    Story.then(
      article,
      ArticleScheduled.make({
        schedule: { at: at("2026-11-30T15:00:00Z"), timeZone: paris },
        sendAt: at("2026-11-30T15:00:00Z"),
        revision: 2,
        round: 1,
        held: [],
      }),
      PublishingStarted.make({ revision: 2, round: 1, dueAt: at("2026-11-30T15:00:00Z") }),
      callStarted(1, "find", noon, 1),
    ),
    Story.call(Site.find, { since: at(noon), startedAt: at("2026-11-30T15:00:00Z") }),
  ] as const;

  it.effect("found, the earlier round's post is taken: nothing is sent", () =>
    story(
      ...leftToCheck,
      Story.succeed(Site.find, live("101", true)),
      Story.then(
        article,
        callEnded(live("101", true), { _tag: "Stop" }, 1, 1),
        published("2026-11-30T15:00:00Z", "101", 1),
      ),
      claimed(),
    ),
  );

  it.effect("none found, the article is sent in the same round", () =>
    story(
      ...leftToCheck,
      Story.succeed(Site.find, { _tag: "Absent" }),
      Story.then(article, callEnded({ _tag: "Absent" }, { _tag: "Next" }, 1, 1)),
      ...within,
      Story.then(article, callStarted(2, "publish", "2026-11-30T15:00:00Z", 1)),
      Story.call(Site.publish, { idempotencyKey: keyOf(2, 1) }),
      Story.succeed(Site.publish, live("102")),
      Story.then(
        article,
        callEnded(live("102"), { _tag: "Stop" }, 2, 1),
        published("2026-11-30T15:00:00Z", "102", 1),
      ),
      claimed("102"),
    ),
  );

  it.effect("several found, nobody can tell which: still to check, nothing sent", () =>
    story(
      ...leftToCheck,
      Story.succeed(Site.find, { _tag: "Unknown", reason: "severalOnSite" }),
      Story.then(
        article,
        callEnded({ _tag: "Unknown", reason: "severalOnSite" }, { _tag: "Stop" }, 1, 1),
        settled(
          { _tag: "Unconfirmed", reason: "severalOnSite", attemptedAt: at("2026-11-30T15:00:00Z") },
          noon,
          1,
        ),
      ),
    ),
  );

  it.effect("a search the site refuses keeps it to check, from the earlier call's time", () =>
    story(
      ...leftToCheck,
      Story.fail(Site.find, BadRequest.make({ code: "forbidden" })),
      Story.then(
        article,
        callEnded(refused("BadRequest", "forbidden"), { _tag: "Stop" }, 1, 1),
        settled(
          { _tag: "Unconfirmed", reason: "searchRefused", attemptedAt: at("2026-11-30T15:00:00Z") },
          noon,
          1,
        ),
      ),
    ),
  );

  it.effect(
    "a search the site stays too busy for until the round runs out keeps it to check, never failed",
    () =>
      story(
        Story.clock("2026-11-30T15:00:00Z"),
        Story.given(
          article,
          created(),
          scheduled(noon),
          started(noon),
          callStarted(),
          callEnded({ _tag: "Unknown", reason: "noResponse" }, { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "noResponse", attemptedAt: at(noon) }, noon),
          ArticleScheduled.make({
            schedule: { at: at("2026-11-30T15:00:00Z"), timeZone: paris },
            sendAt: at("2026-11-30T15:00:00Z"),
            revision: 2,
            round: 1,
            held: [],
          }),
          PublishingStarted.make({ revision: 2, round: 1, dueAt: at("2026-11-30T15:00:00Z") }),
        ),
        // A day later the site's gate is still busy: the round is over, its search never answered.
        Story.clock("2026-12-01T15:00:00Z"),
        Story.given(article, callStarted(1, "find", noon, 1)),
        Story.when(
          EndCall.make({
            articleId,
            socialAccountId: blog,
            round: 1,
            attempt: 1,
            outcome: refused("PlatformUnavailable", "siteBusy"),
          }),
        ),
        Story.then(
          article,
          callEnded(refused("PlatformUnavailable", "siteBusy"), { _tag: "Stop" }, 1, 1),
          settled(
            {
              _tag: "Unconfirmed",
              reason: "searchRefused",
              attemptedAt: at("2026-12-01T15:00:00Z"),
            },
            noon,
            1,
          ),
        ),
      ),
  );

  it.effect("a site down during the search is searched again later, never sent meanwhile", () =>
    story(
      ...leftToCheck,
      Story.fail(Site.find, PlatformUnavailable.make({ code: null })),
      Story.then(
        article,
        callEnded(refused("PlatformUnavailable"), { _tag: "Retry", delayMillis: 60_000 }, 1, 1),
      ),
      Story.advance("1 minute"),
      Story.then(article, callStarted(2, "find", noon, 1)),
      Story.call(Site.find, { since: at(noon) }),
      Story.succeed(Site.find, live("101", true)),
      Story.then(
        article,
        callEnded(live("101", true), { _tag: "Stop" }, 2, 1),
        published("2026-11-30T15:01:00Z", "101", 1),
      ),
      claimed(),
    ),
  );
});

describe("a post on a site is one article's", () => {
  it.effect(
    "a search that finds a post another article holds does not take it: left to check",
    () =>
      story(
        ...due,
        Story.given(
          SitePost.ref(sitePostIdOf(blog, "101")),
          SitePostClaimed.make({ articleId: otherId }),
        ),
        Story.given(article, callStarted()),
        runAgain(),
        Story.call(Site.resume, {}),
        Story.succeed(Site.resume, live("101", true)),
        Story.then(
          article,
          callEnded(live("101", true), { _tag: "Stop" }),
          settled({ _tag: "Unconfirmed", reason: "severalOnSite", attemptedAt: at(noon) }, noon),
        ),
        Story.then(SitePost.ref(sitePostIdOf(blog, "101"))),
      ),
  );
});

describe("a workspace's erasure deletes its articles", () => {
  it.effect(
    "an article waiting for its time is deleted, lets its files go, its history is removed, and its deadline never fires",
    () =>
      story(
        Story.clock("2026-11-30T10:00:00Z"),
        Story.given(article, created(illustrated), scheduled(noon, 1, 0, [cover])),
        Story.when(EraseArticle.make({ articleId })),
        Story.call(Media.release, { assetId: cover, holder: holderOf(articleId) }),
        Story.succeed(Media.release, undefined),
        // Its files let go, its history is removed, text and author with it.
        Story.state(article, { _tag: "Absent" }),
        Story.clock("2026-11-30T12:00:00Z"),
        Story.then(article),
      ),
  );

  it.effect("it waits while a call to the site is under way", () =>
    story(
      ...due,
      Story.given(article, callStarted()),
      Story.when(EraseArticle.make({ articleId })),
      Story.rejected(CallInFlight.make()),
    ),
  );

  it.effect("an article never written, or deleted already, records nothing", () =>
    story(Story.when(EraseArticle.make({ articleId })), Story.then(article)),
  );
});
