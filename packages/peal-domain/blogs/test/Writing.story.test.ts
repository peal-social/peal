import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { ArticleNotFound } from "../src/Article/ArticleNotFound.rejection.ts";
import {
  ArticleCreated,
  ArticleExists,
  CreateArticle,
  SiteNotFound,
} from "../src/Article/CreateArticle.command.ts";
import { ArticleDeleted, DeleteArticle } from "../src/Article/DeleteArticle.command.ts";
import { Details } from "../src/Article/Details.view.ts";
import { DropArticle } from "../src/Article/DropArticle.rewrite.ts";
import { ArticleEdited, EditArticle } from "../src/Article/EditArticle.command.ts";
import { AssetForgotten, ForgetAsset } from "../src/Article/ForgetAsset.command.ts";
import { ForgetAuthor } from "../src/Article/ForgetAuthor.rewrite.ts";
import { InvalidTransition } from "../src/Article/InvalidTransition.rejection.ts";
import { SiteSocialAccount } from "../src/Clearance/SiteSocialAccount.context.ts";
import {
  article,
  articleId,
  as,
  blog,
  cover,
  created,
  figure,
  hello,
  illustrated,
  otherWs,
  scheduled,
  site,
  standing,
  story,
  ws,
} from "./fixtures.ts";

describe("an article is written for a website of the workspace", () => {
  it.effect("a member writes a draft, as its author, for the site's platform", () =>
    story(
      as(),
      site("devto"),
      Story.when(
        CreateArticle.make({ articleId, workspaceId: ws, socialAccountId: blog, content: hello }),
      ),
      Story.then(article, created(hello, "devto")),
      standing("Draft", 0),
    ),
  );

  it.effect("an API key's article has no author: no person wrote it", () =>
    story(
      as(undefined, "user-of-ws-1", { _tag: "ApiKey", keyId: "key-synthetic" }),
      site(),
      Story.when(
        CreateArticle.make({ articleId, workspaceId: ws, socialAccountId: blog, content: hello }),
      ),
      Story.then(
        article,
        ArticleCreated.make({
          workspaceId: ws,
          socialAccountId: blog,
          platform: "wordpress",
          authorId: null,
          content: hello,
        }),
      ),
      standing("Draft", 0),
    ),
  );

  it.effect("a member without post:create writes nothing", () =>
    story(
      as(["post:read"]),
      site(),
      Story.when(
        CreateArticle.make({ articleId, workspaceId: ws, socialAccountId: blog, content: hello }),
      ),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );

  it.effect("a social account that is no website of the workspace takes no article", () =>
    story(
      as(),
      Story.provide(SiteSocialAccount, { _tag: "Missing" }),
      Story.when(
        CreateArticle.make({
          articleId,
          workspaceId: ws,
          socialAccountId: SocialAccountId.make("social-account-x"),
          content: hello,
        }),
      ),
      Story.rejected(
        SiteNotFound.make({ socialAccountId: SocialAccountId.make("social-account-x") }),
      ),
    ),
  );

  it.effect("a website of another workspace takes no article of this one", () =>
    story(
      as(),
      site("wordpress", otherWs),
      Story.when(
        CreateArticle.make({ articleId, workspaceId: ws, socialAccountId: blog, content: hello }),
      ),
      Story.rejected(SiteNotFound.make({ socialAccountId: blog })),
    ),
  );

  it.effect("an id is written once", () =>
    story(
      Story.given(article, created()),
      as(),
      site(),
      Story.when(
        CreateArticle.make({ articleId, workspaceId: ws, socialAccountId: blog, content: hello }),
      ),
      Story.rejected(ArticleExists.make({ articleId })),
    ),
  );
});

describe("an article is changed in Peal while nothing of it is on its way", () => {
  it.effect("a draft says something else", () =>
    story(
      Story.given(article, created()),
      as(),
      Story.when(EditArticle.make({ articleId, content: illustrated })),
      Story.then(article, ArticleEdited.make({ content: illustrated })),
      standing("Draft", 0),
    ),
  );

  it.effect("a scheduled article is unscheduled before it is changed", () =>
    story(
      Story.given(article, created(), scheduled("2026-12-01T09:00:00Z")),
      as(),
      Story.when(EditArticle.make({ articleId, content: illustrated })),
      Story.rejected(InvalidTransition.make({ status: "Scheduled", action: "edit" })),
    ),
  );

  it.effect("another workspace's member cannot change it", () =>
    story(
      Story.given(article, created()),
      Story.provide(CurrentActor, member(otherWs, ["post:update"])),
      Story.when(EditArticle.make({ articleId, content: illustrated })),
      Story.rejected(MissingPermission.make({ permission: "post:update" })),
    ),
  );

  it.effect("an article never written is not found", () =>
    story(
      as(),
      Story.when(EditArticle.make({ articleId, content: illustrated })),
      Story.rejected(ArticleNotFound.make({ articleId })),
    ),
  );

  it.effect("a file the library deleted is taken off a draft: its cover and its images", () =>
    story(
      Story.given(article, created(illustrated)),
      Story.when(ForgetAsset.make({ articleId, assetId: cover })),
      Story.then(article, AssetForgotten.make({ assetId: cover })),
      Story.when(ForgetAsset.make({ articleId, assetId: figure })),
      Story.then(article, AssetForgotten.make({ assetId: figure })),
      Story.view(Details, article, (state) => {
        assert.strictEqual(state._tag === "Created" && state.content.coverId, null);
        assert.strictEqual(
          state._tag === "Created" && state.content.body.content[1]?.type,
          "paragraph",
        );
      }),
    ),
  );

  it.effect("a scheduled article keeps its files: it held them, so the library deleted none", () =>
    story(
      Story.given(
        article,
        created(illustrated),
        scheduled("2026-12-01T09:00:00Z", 1, 0, [cover, figure]),
      ),
      Story.when(ForgetAsset.make({ articleId, assetId: cover })),
      Story.then(article),
    ),
  );
});

describe("an article leaves Peal", () => {
  it.effect("a draft is deleted", () =>
    story(
      Story.given(article, created()),
      as(),
      Story.when(DeleteArticle.make({ articleId })),
      // Its history is removed at once, its text and its author with it.
      Story.state(article, { _tag: "Absent" }),
    ),
  );

  it.effect("deleting needs post:delete", () =>
    story(
      Story.given(article, created()),
      as(["post:read", "post:update"]),
      Story.when(DeleteArticle.make({ articleId })),
      Story.rejected(MissingPermission.make({ permission: "post:delete" })),
    ),
  );

  it.effect("a member who leaves is forgotten as its author", () =>
    story(
      Story.given(article, created()),
      Story.rewrite(article, ForgetAuthor.make({ userId: UserId.make("user-of-ws-1") })),
      Story.view(Details, article, (state) => {
        assert.strictEqual(state._tag === "Created" && state.authorId, null);
      }),
    ),
  );

  it.effect("an erased article's history is removed", () =>
    story(
      Story.given(article, created(), ArticleDeleted.make({ released: [] })),
      Story.rewrite(article, DropArticle.make()),
      Story.view(Details, article, Story.none),
    ),
  );
});
