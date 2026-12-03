import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FeedAddress } from "./Address.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedAddressRefused } from "./FeedAddressRefused.rejection.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { FeedReadsLimited, ReadAsked } from "./Follows.aggregate.ts";

/**
 * The feed is read at a new address from now on: what it holds there now
 * is never made (the next read is a baseline), and its validators and
 * failures are the new address's.
 */
export class FeedMoved extends Domain.Event("FeedMoved", { address: FeedAddress }) {}

/** Read a feed at another address. */
export class MoveFeed extends Domain.Command(
  "MoveFeed",
  {
    middleware: [Session, Audited],
    input: { feedId: FeedId, workspaceId: WorkspaceId, address: FeedAddress },
    events: [FeedMoved, ReadAsked],
    rejects: [MissingPermission, FeedNotFound, FeedAddressRefused, FeedReadsLimited],
    reply: { status: Schema.Literals(["active", "paused", "stopped"]) },
  },
  {
    description:
      "Reads a feed at another address from now on: what it holds there now is never made. Counts as one of the workspace's 30 reads an hour. Needs post:create.",
  },
) {}
