import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { FeedId } from "./Feed.id.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";

/** A member paused a feed: it is not read until resumed. */
export class FeedPaused extends Domain.Event("FeedPaused", {}) {}

/** Pause a feed. A paused or stopped one stays as it is. */
export class PauseFeed extends Domain.Command(
  "PauseFeed",
  {
    middleware: [Session, Audited],
    input: { feedId: FeedId },
    events: [FeedPaused],
    rejects: [MissingPermission, FeedNotFound],
    reply: { status: Schema.Literals(["active", "paused", "stopped"]) },
  },
  { description: "Pauses a feed: it is not read until resumed. Needs post:create." },
) {}
