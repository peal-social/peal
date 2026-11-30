import * as Domain from "@alchemy.run/domain";
import { Inbox } from "./Inbox.model.ts";

/**
 * What the server and the other models' policies reach, in process only:
 * following a published post's comments, the comments sweep (what is due,
 * what a read found), an account that left, an erased workspace, and what
 * the accounts' gate reads to send a reply.
 */
export class InternalApi extends Domain.Api(
  "inbox-internal",
  {
    model: Inbox,
    commands: ["FollowThread", "RecordRead", "EndThread", "ForgetAccount", "EraseWorkspace", "SettleReviewReply"],
    views: ["Outgoing", "ReviewOutgoing"],
    streams: [],
    queries: ["Due"],
  },
  { description: "The inbox's server side: following posts, the comments sweep, departures and erasure." },
) {}
