import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ThreadId } from "./Thread.id.ts";

/** A followed thread was identified as belonging to a paid ad creative. */
export class ThreadMarkedAsAd extends Domain.Event("ThreadMarkedAsAd", {
  adId: Schema.String,
}) {}

/**
 * Tags an already-followed thread as an ad thread (`isAd: true`, `adId`).
 * Idempotent: records nothing when the thread is absent or already tagged with the same ad id.
 */
export class TagThreadAsAd extends Domain.Command(
  "TagThreadAsAd",
  {
    input: {
      threadId: ThreadId,
      adId: Schema.String,
    },
    events: [ThreadMarkedAsAd],
  },
  {
    description: "Tags a followed thread as a paid ad thread with its platform ad identifier.",
  },
) {}
