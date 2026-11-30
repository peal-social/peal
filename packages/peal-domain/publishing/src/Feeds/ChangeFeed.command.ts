import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { FeedDetails } from "./CreateFeed.command.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { FeedTemplateInvalid } from "./FeedTemplateInvalid.rejection.ts";

/** A member changed how a feed's items become posts: from the next read on. */
export class FeedChanged extends Domain.Event("FeedChanged", FeedDetails) {}

/** Change a feed's mode, queue, social accounts and template. Posts already made keep what they say. */
export class ChangeFeed extends Domain.Command(
  "ChangeFeed",
  {
    middleware: [Session, Audited],
    input: { feedId: FeedId, ...FeedDetails },
    events: [FeedChanged],
    rejects: [MissingPermission, FeedNotFound, FeedTemplateInvalid],
    reply: { status: Schema.Literals(["active", "paused", "stopped"]) },
  },
  {
    description:
      "Changes how a feed's items become posts: drafts or a queue, the social accounts, the template. Posts already made keep what they say. Needs post:create, and post:schedule for a queue.",
  },
) {}
