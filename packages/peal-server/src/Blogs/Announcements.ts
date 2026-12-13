import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Announcements } from "peal-domain-blogs/Announcements";
import { publishEvent, type Publishing } from "../Webhooks/Publish.ts";

/**
 * The blogs' `Announcements`, over the webhooks' internal client:
 * `article.published` and `article.failed`, each under `webhook:<eventId>`.
 */
export const AnnouncementsLive = Layer.effect(
  Announcements,
  Effect.gen(function* () {
    const context = yield* Effect.context<Publishing>();

    return Announcements.of({
      announce: (fact) => {
        const article = {
          articleId: fact.articleId,
          socialAccountId: fact.socialAccountId,
          platform: fact.platform,
        };
        return publishEvent({
          eventId: fact.eventId,
          workspaceId: fact.workspaceId,
          occurredAt: fact.occurredAt,
          resourceId: fact.articleId,
          socialAccountIds: [fact.socialAccountId],
          ...(fact._tag === "Published"
            ? {
                type: "article.published",
                data: {
                  ...article,
                  permalink: fact.permalink,
                  platformPostId: fact.platformPostId,
                  publishedAt: fact.publishedAt,
                  siteStatus: fact.siteStatus,
                },
              }
            : {
                type: "article.failed",
                data: {
                  ...article,
                  code: fact.code,
                  failedAt: fact.occurredAt,
                  reason: fact.reason,
                },
              }),
        }).pipe(Effect.provide(context));
      },
    });
  }),
);
