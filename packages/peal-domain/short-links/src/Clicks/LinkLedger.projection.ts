import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
        yield* Match.valueTags(event, {
          LinkCreated: (e) =>
            index.putLink({
              code: key.id,
              workspaceId: e.workspaceId,
              socialAccountId: e.socialAccountId,
              postId: e.postId,
              targetId: e.targetId,
              part: e.part,
              destination: e.destination,
              createdAt: envelope.at,
              disabled: false,
            }),
          LinkDisabled: () => index.setDisabled(key.id, true),
          LinkEnabled: () => index.setDisabled(key.id, false),
          LinkClicked: (e) => {
            const { code, day } = splitClickDayId(source.id);
            return index.putDay(code, day, e.dayClicks);
          },
        });
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
