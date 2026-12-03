import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readArticles } from "../Permissions.ts";
import { Article } from "./Article.aggregate.ts";
import { ArticleId } from "./Article.id.ts";
import { ArticleNotFound } from "./ArticleNotFound.rejection.ts";
import { ArticleState, evolveAll } from "./State.ts";

/**
 * An article as its workspace's members read it: what it says, where it
 * stands, its post on the site, the change under way, and the round's
 * calls. It folds the article's events with the article's own functions,
 * so it says what the article decides on.
 */
export class Details extends Domain.View(
  "Details",
  {
    from: [Article],
    key: Article,
    middleware: [Session],
    rejects: [MissingPermission, ArticleNotFound],
    state: ArticleState,
    initial: { _tag: "Absent" },
    evolve: evolveAll,
  },
  {
    description:
      "An article: what it says, its time, where it stands, its post on its site, and any update or unpublish under way. Needs post:read.",
  },
) {}

/** A member of the article's workspace with post:read; an article deleted or never written is not found. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Created") {
        return yield* ArticleNotFound.make({ articleId: ArticleId.make(request.key.id) });
      }
      yield* memberWith(readArticles, state.workspaceId);
    }),
  ),
);
