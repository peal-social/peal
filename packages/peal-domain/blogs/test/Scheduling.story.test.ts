import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import type { Refused } from "peal-domain-shared/Send";
import { ArticleRejected } from "../src/Article/ArticleRejected.rejection.ts";
import { InvalidTransition } from "../src/Article/InvalidTransition.rejection.ts";
import { PlanLimitReached } from "../src/Article/PlanLimitReached.rejection.ts";
import { RetryArticle } from "../src/Article/RetryArticle.command.ts";
import { ArticleScheduled, ScheduleArticle } from "../src/Article/ScheduleArticle.command.ts";
import { PublishingStarted } from "../src/Article/StartPublishing.command.ts";
import { UnknownMedia } from "../src/Article/UnknownMedia.rejection.ts";
import { ArticleUnscheduled, UnscheduleArticle } from "../src/Article/UnscheduleArticle.command.ts";
import { holderOf, Media } from "../src/Clearance/Media.external.ts";
import type { Live } from "../src/Send/Call.ts";
import { ArticleSettled, CallEnded, SitePostClaimed } from "../src/Send/EndCall.command.ts";
import { Plan } from "../src/Send/Plan.external.ts";
import { Site } from "../src/Send/Site.external.ts";
import { SitePost } from "../src/Send/SitePost.aggregate.ts";
import { sitePostIdOf } from "../src/Send/SitePost.id.ts";
import { CallStarted } from "../src/Send/StartCall.command.ts";
import {
  article,
  articleId,
  as,
  at,
  blog,
  cleared,
  cover,
  created,
  figure,
  hello,
  illustrated,
  images,
  paris,
  scheduleAt,
  scheduled,
  standing,
  started,
  story,
  ws,
} from "./fixtures.ts";

const now = "2026-11-30T10:00:00Z";
const nine = "2026-12-01T09:00:00Z";
const live: Live = { _tag: "Live", platformPostId: "101", permalink: null, found: false };
const planRefusal: Refused = {
  _tag: "Refused",
  refusal: "BadRequest",
  code: "planLimit",
  retryAfterMillis: null,
};
const tomorrow = { _tag: "Instant", at: at(nine), timeZone: paris } as const;

describe("an article gets its time, checked as its site would take it", () => {
  it.effect("a draft is scheduled under a new revision, holding the files it shows", () =>
    story(
      Story.clock(now),
      Story.given(article, created(illustrated)),
      as(),
      cleared({ files: images(cover, figure) }),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.then(article, scheduled(nine, 1, 0, [cover, figure])),
      standing("Scheduled", 1),
    ),
  );

  it.effect("its deadline starts its round at its time, and not before", () =>
    story(
      Story.clock(now),
      Story.given(article, created()),
      as(),
      cleared(),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.then(article, scheduled(nine)),
      Story.clock("2026-12-01T08:59:00Z"),
      Story.then(article),
      Story.clock(nine),
      Story.then(article, started(nine)),
      Story.call(Plan.standing, {}),
      Story.succeed(Plan.standing, { _tag: "Within" }),
      Story.then(
        article,
        CallStarted.make({
          round: 0,
          attempt: 1,
          kind: "publish",
          since: at(nine),
          idempotencyKey: "article-1/0/1",
        }),
      ),
      Story.call(Site.publish, { idempotencyKey: "article-1/0/1" }),
      Story.succeed(Site.publish, live),
      Story.then(
        article,
        CallEnded.make({ round: 0, attempt: 1, outcome: live, after: { _tag: "Stop" } }),
        ArticleSettled.make({
          round: 0,
          settlement: {
            _tag: "Published",
            platformPostId: "101",
            permalink: null,
            publishedAt: at(nine),
          },
          toCheck: null,
          released: [],
        }),
      ),
      Story.then(SitePost.ref(sitePostIdOf(blog, "101")), SitePostClaimed.make({ articleId })),
    ),
  );

  it.effect("a site that publishes it at its time itself is sent at once", () =>
    story(
      Story.clock(now),
      Story.given(article, created({ ...hello, siteStatus: "future" })),
      as(),
      cleared(),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.then(
        article,
        ArticleScheduled.make({
          schedule: scheduleAt(nine),
          sendAt: at(now),
          revision: 1,
          round: 0,
          held: [],
        }),
      ),
      Story.then(article, PublishingStarted.make({ revision: 1, round: 0, dueAt: at(now) })),
      Story.call(Plan.standing, {}),
      Story.succeed(Plan.standing, { _tag: "Over" }),
      Story.then(
        article,
        CallStarted.make({
          round: 0,
          attempt: 1,
          kind: "publish",
          since: at(now),
          idempotencyKey: "article-1/0/1",
        }),
        CallEnded.make({ round: 0, attempt: 1, outcome: planRefusal, after: { _tag: "Stop" } }),
        ArticleSettled.make({
          round: 0,
          settlement: { _tag: "Failed", reason: "planLimit", code: "planLimit" },
          toCheck: null,
          released: [],
        }),
      ),
    ),
  );

  it.effect("a time past is refused, with everything else the site would not take", () =>
    story(
      Story.clock(now),
      Story.given(
        article,
        created({ ...hello, title: " ", tags: ["a tag with spaces", "b", "c", "d", "e"] }, "devto"),
      ),
      as(),
      cleared(),
      Story.when(
        ScheduleArticle.make({
          articleId,
          when: { _tag: "Instant", at: at("2026-11-29T10:00:00Z"), timeZone: paris },
        }),
      ),
      Story.rejected(
        ArticleRejected.make({
          violations: [
            { _tag: "timeInPast" },
            { _tag: "titleMissing" },
            { _tag: "tooManyTerms", field: "tags", maximum: 4 },
            { _tag: "termInvalid", field: "tags" },
          ],
        }),
      ),
    ),
  );

  it.effect("a site that cannot publish at a time itself refuses a future article", () =>
    story(
      Story.clock(now),
      Story.given(article, created({ ...hello, siteStatus: "future" }, "hashnode")),
      as(),
      cleared(),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.rejected(
        ArticleRejected.make({ violations: [{ _tag: "siteStatusNotTaken", status: "future" }] }),
      ),
    ),
  );

  it.effect(
    "where the workspace's posts wait for an approval, an article is refused: articles have none",
    () =>
      story(
        Story.clock(now),
        Story.given(article, created()),
        as(),
        cleared({ approvalRequired: true }),
        Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
        Story.rejected(ArticleRejected.make({ violations: [{ _tag: "approvalRequired" }] })),
      ),
  );

  it.effect("a workspace over its plan schedules none", () =>
    story(
      Story.clock(now),
      Story.given(article, created()),
      as(),
      cleared({ overPlan: true }),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.rejected(PlanLimitReached.make()),
    ),
  );

  it.effect("files the library does not have ready as images are named", () =>
    story(
      Story.clock(now),
      Story.given(article, created(illustrated)),
      as(),
      cleared({
        files: [
          { assetId: cover, answer: "image" },
          { assetId: figure, answer: "missing" },
        ],
      }),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.rejected(UnknownMedia.make({ assetIds: [figure] })),
    ),
  );

  it.effect("a cover that is no image is refused as such", () =>
    story(
      Story.clock(now),
      Story.given(article, created({ ...hello, coverId: cover })),
      as(),
      cleared({ files: [{ assetId: cover, answer: "notImage" }] }),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.rejected(ArticleRejected.make({ violations: [{ _tag: "coverNotImage" }] })),
    ),
  );

  it.effect("a file the clearance never answered for is not taken as held", () =>
    story(
      Story.clock(now),
      Story.given(article, created({ ...hello, coverId: MediaAssetId.make("asset-late") })),
      as(),
      cleared(),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.rejected(UnknownMedia.make({ assetIds: [MediaAssetId.make("asset-late")] })),
    ),
  );

  it.effect("scheduling needs post:schedule", () =>
    story(
      Story.given(article, created()),
      as(["post:read", "post:create", "post:update"]),
      cleared(),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
    ),
  );

  it.effect("a failed article scheduled again takes a round of its own", () =>
    story(
      Story.clock(now),
      Story.given(
        article,
        created(),
        scheduled("2026-11-29T09:00:00Z"),
        started("2026-11-29T09:00:00Z"),
        ArticleSettled.make({
          round: 0,
          settlement: { _tag: "Failed", reason: "unavailable", code: null },
          toCheck: null,
          released: [],
        }),
      ),
      as(),
      cleared(),
      Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
      Story.then(article, scheduled(nine, 2, 1)),
      standing("Scheduled", 2, 1),
    ),
  );
});

describe("an article is taken back, or sent again", () => {
  it.effect(
    "scheduled again while its files were being let go: a file let go after is held again, as the article shows it",
    () =>
      story(
        Story.clock(now),
        Story.given(article, created(illustrated)),
        as(),
        cleared({ files: images(cover, figure) }),
        Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
        Story.then(article, scheduled(nine, 1, 0, [cover, figure])),
        Story.when(UnscheduleArticle.make({ articleId })),
        Story.then(article, ArticleUnscheduled.make({ revision: 2, released: [cover, figure] })),
        // The cover's release is on its way when the article is scheduled again:
        // the library holds its files still, so the new holds record nothing.
        Story.call(Media.release, { assetId: cover, holder: holderOf(articleId) }),
        cleared({ files: images(cover, figure) }),
        Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
        Story.then(article, scheduled(nine, 3, 0, [cover, figure])),
        Story.succeed(Media.release, undefined),
        // The figure is not let go: the article holds it again. The cover, let go
        // after the article held it again, is held once more.
        Story.call(Media.hold, { assetId: cover, holder: holderOf(articleId), workspaceId: ws }),
        Story.succeed(Media.hold, undefined),
        Story.call(Media.hold, { assetId: figure, holder: holderOf(articleId), workspaceId: ws }),
        Story.succeed(Media.hold, undefined),
      ),
  );

  it.effect(
    "a scheduled article goes back to draft, lets its files go, and its deadline never fires",
    () =>
      story(
        Story.clock(now),
        Story.given(article, created(illustrated)),
        as(),
        cleared({ files: images(cover, figure) }),
        Story.when(ScheduleArticle.make({ articleId, when: tomorrow })),
        Story.then(article, scheduled(nine, 1, 0, [cover, figure])),
        Story.when(UnscheduleArticle.make({ articleId })),
        Story.then(article, ArticleUnscheduled.make({ revision: 2, released: [cover, figure] })),
        standing("Draft", 2),
        Story.call(Media.release, { assetId: cover, holder: holderOf(articleId) }),
        Story.succeed(Media.release, undefined),
        Story.call(Media.release, { assetId: figure, holder: holderOf(articleId) }),
        Story.succeed(Media.release, undefined),
        Story.clock("2026-12-02T09:00:00Z"),
        Story.then(article),
      ),
  );

  it.effect("only a scheduled article is taken back", () =>
    story(
      Story.given(article, created()),
      as(),
      Story.when(UnscheduleArticle.make({ articleId })),
      Story.rejected(InvalidTransition.make({ status: "Draft", action: "unschedule" })),
    ),
  );

  it.effect("a draft is not sent again: it was never sent", () =>
    story(
      Story.given(article, created()),
      as(),
      cleared(),
      Story.when(RetryArticle.make({ articleId })),
      Story.rejected(InvalidTransition.make({ status: "Draft", action: "retry" })),
    ),
  );

  it.effect("sending again is refused where posts wait for an approval", () =>
    story(
      Story.clock(now),
      Story.given(
        article,
        created(),
        scheduled("2026-11-29T09:00:00Z"),
        started("2026-11-29T09:00:00Z"),
        ArticleSettled.make({
          round: 0,
          settlement: { _tag: "Failed", reason: "unavailable", code: null },
          toCheck: null,
          released: [],
        }),
      ),
      as(),
      cleared({ approvalRequired: true }),
      Story.when(RetryArticle.make({ articleId })),
      Story.rejected(ArticleRejected.make({ violations: [{ _tag: "approvalRequired" }] })),
    ),
  );
});
