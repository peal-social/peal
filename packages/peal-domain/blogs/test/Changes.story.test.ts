import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { ArticleRejected } from "../src/Article/ArticleRejected.rejection.ts";
import { Details } from "../src/Article/Details.view.ts";
import { InvalidTransition } from "../src/Article/InvalidTransition.rejection.ts";
import { ChangeArticle, changeIdOf } from "../src/Change/ChangeArticle.saga.ts";
import {
  ArticleUnpublished,
  ArticleUpdated,
  ChangeFailed,
} from "../src/Change/EndChange.command.ts";
import { UnpublishArticle, UnpublishRequested } from "../src/Change/UnpublishArticle.command.ts";
import { UpdateArticle, UpdateRequested } from "../src/Change/UpdateArticle.command.ts";
import { holderOf, Media } from "../src/Clearance/Media.external.ts";
import { ArticleSettled } from "../src/Send/EndCall.command.ts";
import { PlatformUnavailable } from "../src/Send/PlatformUnavailable.rejection.ts";
import { Site } from "../src/Send/Site.external.ts";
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
  images,
  scheduled,
  standing,
  started,
  story,
} from "./fixtures.ts";

const noon = "2026-11-30T12:00:00Z";

const onSite = [
  Story.clock("2026-11-30T13:00:00Z"),
  Story.given(
    article,
    created(),
    scheduled(noon),
    started(noon),
    ArticleSettled.make({
      round: 0,
      settlement: {
        _tag: "Published",
        platformPostId: "101",
        permalink: "https://blog.example/101",
        publishedAt: at(noon),
      },
      toCheck: null,
      released: [],
    }),
  ),
  as(),
] as const;

const revised = { ...hello, title: "A synthetic title, revised", coverId: cover };

describe("a post on the site is taken off it", () => {
  it.effect("unpublished: the site moves it to its trash, and Peal keeps the article", () =>
    story(
      ...onSite,
      Story.when(UnpublishArticle.make({ articleId })),
      Story.then(article, UnpublishRequested.make({ change: 1 })),
      standing("Published", 1),
      Story.call(Site.unpublish, {
        socialAccountId: blog,
        articleId,
        platformPostId: "101",
        change: 1,
      }),
      Story.succeed(Site.unpublish, undefined),
      Story.then(article, ArticleUnpublished.make({ change: 1 })),
      Story.saga(ChangeArticle, changeIdOf(articleId, 1), { _tag: "Completed", result: undefined }),
      Story.view(Details, article, (state) => {
        assert.isTrue(
          state._tag === "Created" &&
            state.status._tag === "Published" &&
            state.status.unpublishedAt !== null,
        );
      }),
    ),
  );

  it.effect("a post off the site is not taken off again", () =>
    story(
      ...onSite,
      Story.given(
        article,
        UnpublishRequested.make({ change: 1 }),
        ArticleUnpublished.make({ change: 1 }),
      ),
      Story.when(UnpublishArticle.make({ articleId })),
      Story.rejected(InvalidTransition.make({ status: "Published", action: "unpublish" })),
    ),
  );

  it.effect("a site that does not answer leaves the post as it was: the member may ask again", () =>
    story(
      ...onSite,
      Story.when(UnpublishArticle.make({ articleId })),
      Story.then(article, UnpublishRequested.make({ change: 1 })),
      Story.call(Site.unpublish, {}),
      Story.fail(Site.unpublish, PlatformUnavailable.make({ code: null })),
      Story.then(
        article,
        ChangeFailed.make({
          change: 1,
          outcome: {
            _tag: "Refused",
            refusal: "PlatformUnavailable",
            code: null,
            retryAfterMillis: null,
          },
          released: [],
        }),
      ),
      Story.when(UnpublishArticle.make({ articleId })),
      Story.then(article, UnpublishRequested.make({ change: 2 })),
      Story.call(Site.unpublish, { change: 2 }),
      Story.succeed(Site.unpublish, undefined),
      Story.then(article, ArticleUnpublished.make({ change: 2 })),
    ),
  );

  it.effect("only a member with post:publish changes what is on a site", () =>
    story(
      Story.clock("2026-11-30T13:00:00Z"),
      Story.given(
        article,
        created(),
        scheduled(noon),
        started(noon),
        ArticleSettled.make({
          round: 0,
          settlement: {
            _tag: "Published",
            platformPostId: "101",
            permalink: null,
            publishedAt: at(noon),
          },
          toCheck: null,
          released: [],
        }),
      ),
      as(["post:read", "post:schedule"]),
      Story.when(UnpublishArticle.make({ articleId })),
      Story.rejected(MissingPermission.make({ permission: "post:publish" })),
    ),
  );

  it.effect("a draft has nothing on a site to take off", () =>
    story(
      Story.given(article, created()),
      as(),
      Story.when(UnpublishArticle.make({ articleId })),
      Story.rejected(InvalidTransition.make({ status: "Draft", action: "unpublish" })),
    ),
  );
});

describe("a post on the site is updated", () => {
  it.effect(
    "the site takes the new content, then the article says it, and the files it held go back",
    () =>
      story(
        ...onSite,
        cleared({ files: images(cover) }),
        Story.when(UpdateArticle.make({ articleId, content: revised })),
        Story.then(article, UpdateRequested.make({ change: 1, content: revised, held: [cover] })),
        Story.call(Site.update, { platformPostId: "101", change: 1 }),
        Story.succeed(Site.update, undefined),
        Story.then(article, ArticleUpdated.make({ change: 1, released: [cover] })),
        Story.call(Media.release, { assetId: cover, holder: holderOf(articleId) }),
        Story.succeed(Media.release, undefined),
        Story.view(Details, article, (state) => {
          assert.strictEqual(
            state._tag === "Created" && state.content.title,
            "A synthetic title, revised",
          );
          assert.isTrue(
            state._tag === "Created" &&
              state.status._tag === "Published" &&
              state.status.updatedAt !== null,
          );
        }),
      ),
  );

  it.effect("an update the site refuses changes nothing in Peal", () =>
    story(
      ...onSite,
      cleared({ files: images(cover) }),
      Story.when(UpdateArticle.make({ articleId, content: revised })),
      Story.then(article, UpdateRequested.make({ change: 1, content: revised, held: [cover] })),
      Story.call(Site.update, {}),
      Story.die(Site.update, new Error("socket closed")),
      Story.then(
        article,
        ChangeFailed.make({
          change: 1,
          outcome: { _tag: "Unknown", reason: "adapterFailure" },
          released: [cover],
        }),
      ),
      Story.call(Media.release, { assetId: cover }),
      Story.succeed(Media.release, undefined),
      Story.view(Details, article, (state) => {
        assert.strictEqual(state._tag === "Created" && state.content.title, hello.title);
      }),
    ),
  );

  it.effect("an update is public at once: refused where posts wait for an approval", () =>
    story(
      ...onSite,
      cleared({ approvalRequired: true }),
      Story.when(UpdateArticle.make({ articleId, content: revised })),
      Story.rejected(ArticleRejected.make({ violations: [{ _tag: "approvalRequired" }] })),
    ),
  );

  it.effect(
    "an update is checked as the site would take it, but for the time it already went out at",
    () =>
      story(
        ...onSite,
        cleared(),
        Story.when(
          UpdateArticle.make({ articleId, content: { ...hello, title: "", siteStatus: "future" } }),
        ),
        Story.rejected(ArticleRejected.make({ violations: [{ _tag: "titleMissing" }] })),
      ),
  );

  it.effect("one change at a time", () =>
    story(
      ...onSite,
      Story.given(article, UnpublishRequested.make({ change: 1 })),
      cleared(),
      Story.when(UpdateArticle.make({ articleId, content: hello })),
      Story.rejected(InvalidTransition.make({ status: "Published", action: "update" })),
    ),
  );
});
