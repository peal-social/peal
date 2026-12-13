import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { Announcements } from "../Announcements.ts";
import { ArticleSettled } from "../Send/EndCall.command.ts";
import { Article } from "./Article.aggregate.ts";

/**
 * Whenever an article's round settles published or failed, tell the
 * workspace's endpoints, keyed by the event. One left unconfirmed is a
 * person's to check, and is not told.
 */
export class Announcing extends Domain.Policy(
  "Announcing",
  { from: Article, on: [ArticleSettled] },
  {
    description:
      "Tells the workspace's webhook endpoints that an article went out on its website, or failed.",
  },
) {}

export const AnnouncingLive = Announcing.toLayer(
  Effect.gen(function* () {
    const articles = yield* Article;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const article = yield* articles.get(source);
      if (article._tag !== "Created") return;
      const told = {
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: article.workspaceId,
        occurredAt: envelope.at,
        articleId: source.id,
        socialAccountId: article.socialAccountId,
        platform: article.platform,
      };
      return yield* Match.valueTags(event.settlement, {
        Published: (settlement) =>
          announcements.announce({
            ...told,
            _tag: "Published",
            platformPostId: settlement.platformPostId,
            permalink: settlement.permalink,
            publishedAt: settlement.publishedAt,
            siteStatus: article.content.siteStatus,
          }),
        Failed: (settlement) =>
          announcements.announce({
            ...told,
            _tag: "Failed",
            reason: settlement.reason,
            code: settlement.code,
          }),
        Unconfirmed: () => Effect.void,
      });
    });
  }),
);
