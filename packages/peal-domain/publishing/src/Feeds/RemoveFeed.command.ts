import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { FeedId } from "./Feed.id.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";

/** A member stopped following a feed. The posts it made stay. */
export class FeedRemoved extends Domain.Event("FeedRemoved", {}) {}

/** Stop following a feed. The posts it made stay as they are. */
export class RemoveFeed extends Domain.Command(
  "RemoveFeed",
  {
    middleware: [Session, Audited],
    input: { feedId: FeedId },
    events: [FeedRemoved],
    rejects: [MissingPermission, FeedNotFound],
  },
  { description: "Stops following a feed. The posts it made stay as they are. Needs post:create." },
) {}
