import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { FeedReadsLimited, ReadAsked } from "./Follows.aggregate.ts";

/**
 * A paused or stopped feed goes again: what it holds now is never made
 * (the next read is a baseline), and it is no longer failing. A feed whose
 * starter was gone is taken over by whoever resumes it (`starter`): its
 * posts act as them from then on; otherwise `starter` is null.
 */
export class FeedResumed extends Domain.Event("FeedResumed", { starter: Schema.NullOr(Starter) }) {}

/** Set a paused or stopped feed going again. An active one stays as it is. */
export class ResumeFeed extends Domain.Command(
  "ResumeFeed",
  {
    middleware: [Session, Audited],
    input: { feedId: FeedId, workspaceId: WorkspaceId },
    events: [FeedResumed, ReadAsked],
    rejects: [MissingPermission, FeedNotFound, FeedReadsLimited],
    reply: { status: Schema.Literals(["active", "paused", "stopped"]) },
  },
  {
    description:
      "Sets a paused or stopped feed going again: what it holds now is never made. A feed whose starter left is taken over by whoever resumes it. Counts as one of the workspace's 30 reads an hour. Needs post:create.",
  },
) {}
