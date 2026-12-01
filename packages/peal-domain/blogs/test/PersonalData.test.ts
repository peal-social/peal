import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ArticleId } from "../src/Article/Article.id.ts";
import { ArticleState } from "../src/Article/State.ts";
import { type ArticleCopy, memoryPersonalData, PersonalData } from "../src/PersonalData.ts";
import { blog, hello } from "./fixtures.ts";

// The blogs' part of a person's copy of their data: the articles they
// wrote, and every article of a workspace they alone belong to. Synthetic.

const person = UserId.make("user-copy");
const alone = WorkspaceId.make("ws-alone");
const shared = WorkspaceId.make("ws-shared");

const article = (id: string, workspaceId: string, authorId: string | null): ArticleCopy => ({
  articleId: ArticleId.make(id),
  article: Schema.decodeUnknownSync(ArticleState)({
    _tag: "Created",
    workspaceId,
    socialAccountId: blog,
    platform: "wordpress",
    authorId,
    content: hello,
    revision: 0,
    round: 0,
    status: { _tag: "Draft" },
    held: [],
    calls: [],
    toCheck: null,
    change: null,
    changes: 0,
  }),
});

const subject = {
  userId: person,
  workspaces: [
    { workspaceId: alone, alone: true },
    { workspaceId: shared, alone: false },
  ],
};

describe("the blogs' part of a person's copy", () => {
  it.effect("every article of their own workspace, and of a shared one only those they wrote", () =>
    Effect.gen(function* () {
      const port = yield* PersonalData;
      const { articles } = yield* port.of(subject);
      assert.deepStrictEqual(
        articles.map(({ articleId }) => articleId),
        ["mine-alone", "nobodys-alone", "mine-shared"],
      );
    }).pipe(
      Effect.provide(
        memoryPersonalData([
          article("mine-alone", alone, person),
          article("nobodys-alone", alone, null),
          article("mine-shared", shared, person),
          article("teammates-shared", shared, "user-teammate"),
          article("other-workspace", "ws-other", person),
        ]),
      ),
    ),
  );
});
