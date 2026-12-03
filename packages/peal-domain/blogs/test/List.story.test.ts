import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Article } from "../src/Article/Article.aggregate.ts";
import { ArticleId } from "../src/Article/Article.id.ts";
import { ArticleCreated, CreateArticle } from "../src/Article/CreateArticle.command.ts";
import { DeleteArticle } from "../src/Article/DeleteArticle.command.ts";
import { InvalidCursor, List } from "../src/Article/List.query.ts";
import { ScheduleArticle } from "../src/Article/ScheduleArticle.command.ts";
import {
  as,
  at,
  author,
  blog,
  cleared,
  created,
  hello,
  otherWs,
  paris,
  scheduled,
  site,
  story,
  writer,
  ws,
} from "./fixtures.ts";

// The workspace's list of articles, from the index the `ArticleLedger`
// projection writes. Synthetic ids and text only.

const otherBlog = SocialAccountId.make("social-account-other-blog");
const idOf = (n: number) => ArticleId.make(`article-list-${n}`);
const titled = (title: string) => ({ ...hello, title });

const write = (n: number, socialAccountId = blog) =>
  Story.when(
    CreateArticle.make({
      articleId: idOf(n),
      workspaceId: ws,
      socialAccountId,
      content: titled(`Synthetic ${n}`),
    }),
  );

describe("a workspace's articles are listed", () => {
  it.effect("newest first, of one website or all, by status", () =>
    story(
      as(),
      site(),
      Story.clock("2026-11-30T09:00:00Z"),
      write(1),
      Story.then(Article.ref(idOf(1)), created(titled("Synthetic 1"))),
      Story.clock("2026-11-30T09:01:00Z"),
      write(2, otherBlog),
      Story.then(
        Article.ref(idOf(2)),
        ArticleCreated.make({
          workspaceId: ws,
          socialAccountId: otherBlog,
          platform: "wordpress",
          authorId: author,
          content: titled("Synthetic 2"),
        }),
      ),
      Story.clock("2026-11-30T09:02:00Z"),
      write(3),
      Story.then(Article.ref(idOf(3)), created(titled("Synthetic 3"))),
      cleared(),
      Story.when(
        ScheduleArticle.make({
          articleId: idOf(3),
          when: { _tag: "Instant", at: at("2026-12-02T10:00:00Z"), timeZone: paris },
        }),
      ),
      Story.then(Article.ref(idOf(3)), scheduled("2026-12-02T10:00:00Z")),
      Story.query(List, {}, [
        { articleId: idOf(3), title: "Synthetic 3", status: "scheduled", socialAccountId: blog },
        { articleId: idOf(2), status: "draft", socialAccountId: otherBlog },
        { articleId: idOf(1), status: "draft", scheduledAt: null, unpublished: false },
      ]),
      Story.query(List, { socialAccountId: blog }, [
        { articleId: idOf(3) },
        { articleId: idOf(1) },
      ]),
      Story.query(List, { status: "draft" }, [{ articleId: idOf(2) }, { articleId: idOf(1) }]),
    ),
  );

  it.effect("page by page, and a deleted article leaves the list", () =>
    story(
      as(),
      site(),
      Story.clock("2026-11-30T09:00:00Z"),
      write(1),
      Story.then(Article.ref(idOf(1)), created(titled("Synthetic 1"))),
      Story.clock("2026-11-30T09:01:00Z"),
      write(2),
      Story.then(Article.ref(idOf(2)), created(titled("Synthetic 2"))),
      Story.query(List, {}, [{ articleId: idOf(2) }], { take: 1 }),
      Story.when(DeleteArticle.make({ articleId: idOf(2) })),
      Story.state(Article.ref(idOf(2)), { _tag: "Absent" }),
      Story.query(List, {}, [{ articleId: idOf(1) }]),
    ),
  );

  it.effect("another workspace's articles are not listed", () =>
    story(
      Story.given(Article.ref(idOf(9)), created()),
      Story.provide(CurrentActor, member(otherWs, writer, "user-of-ws-2")),
      Story.query(List, {}, []),
    ),
  );

  it.effect("a member without post:read lists nothing", () =>
    story(
      as(["post:create"]),
      Story.query(List, {}),
      Story.rejected(MissingPermission.make({ permission: "post:read" })),
    ),
  );

  it.effect("a cursor this list never gave is refused", () =>
    story(
      as(),
      Story.query(List, {}, undefined, { after: "not-a-cursor", take: 10 }),
      Story.rejected(InvalidCursor.make()),
    ),
  );
});
