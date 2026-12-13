import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { LinkCreated } from "../Link/CreateLink.command.ts";
import { LinkDisabled } from "../Link/DisableLink.command.ts";
import { LinkEnabled } from "../Link/EnableLink.command.ts";
import { Link } from "../Link/Link.aggregate.ts";
import { ClickDay } from "./ClickDay.aggregate.ts";
import { splitClickDayId } from "./ClickDay.id.ts";
import { LinkIndex } from "./LinkIndex.ts";
import { LinkClicked } from "./RecordClick.command.ts";

/** Every short link and its daily counts, in the index outside the model. */
export class LinkLedger extends Domain.Projection(
  "LinkLedger",
  {
    from: [Link, ClickDay],
    key: Link,
    keyOf: { ClickDay: ({ source }) => Link.ref(splitClickDayId(source.id).code) },
    on: [LinkCreated, LinkDisabled, LinkEnabled, LinkClicked],
  },
  { description: "Every short link and its daily counts, for reports across a workspace's links." },
) {}

/**
 * Upserts each input: a link is kept once, a day's count carries the total
 * after the click, so a replayed input writes the same row again.
 */
export const LinkLedgerLive = LinkLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* LinkIndex;

    return Effect.fn(function* (batch) {
      for (const { key, source, event, envelope } of batch) {
        switch (event._tag) {
          case "LinkCreated":
            yield* index.putLink({
              code: key.id,
              workspaceId: event.workspaceId,
              socialAccountId: event.socialAccountId,
              postId: event.postId,
              targetId: event.targetId,
              part: event.part,
              destination: event.destination,
              createdAt: envelope.at,
              disabled: false,
            });
            break;
          case "LinkDisabled":
            yield* index.setDisabled(key.id, true);
            break;
          case "LinkEnabled":
            yield* index.setDisabled(key.id, false);
            break;
          case "LinkClicked": {
            const { code, day } = splitClickDayId(source.id);
            yield* index.putDay(code, day, event.dayClicks);
            break;
          }
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
