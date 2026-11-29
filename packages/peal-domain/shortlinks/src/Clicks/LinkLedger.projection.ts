import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { LinkDisabled } from "../Link/DisableLink.command.ts";
import { LinkEnabled } from "../Link/EnableLink.command.ts";
import { LinkIssued } from "../Link/IssueLink.command.ts";
import { Link } from "../Link/Link.aggregate.ts";
import { VisitCounted } from "./CountVisit.command.ts";
import { LinkDay } from "./LinkDay.aggregate.ts";
import { linkDayOf } from "./LinkDay.id.ts";
import { LinkIndex } from "./LinkIndex.ts";

/** Every short link and its daily counts, in the index outside the model. */
export class LinkLedger extends Domain.Projection(
  "LinkLedger",
  {
    from: [Link, LinkDay],
    key: Link,
    keyOf: { LinkDay: ({ source }) => Link.ref(linkDayOf(source.id).code) },
    on: [LinkIssued, LinkDisabled, LinkEnabled, VisitCounted],
  },
  { description: "Every short link and its daily counts, for reports across a workspace's links." },
) {}

/**
 * Upserts each input: a link is kept once, a day's count carries the total
 * after the visit, so a replayed input writes the same row again.
 */
export const LinkLedgerLive = LinkLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* LinkIndex;
    return Effect.fn(function* (batch) {
      for (const { key, source, event, envelope } of batch) {
        switch (event._tag) {
          case "LinkIssued":
            yield* index.putLink({
              code: key.id,
              workspaceId: event.workspaceId,
              channelId: event.channelId,
              postId: event.postId,
              targetId: event.targetId,
              part: event.part,
              destination: event.destination,
              issuedAt: envelope.at,
              disabled: false,
            });
            break;
          case "LinkDisabled":
            yield* index.setDisabled(key.id, true);
            break;
          case "LinkEnabled":
            yield* index.setDisabled(key.id, false);
            break;
          case "VisitCounted": {
            const { code, day } = linkDayOf(source.id);
            yield* index.putDay(code, day, event.clicksAfter);
            break;
          }
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
