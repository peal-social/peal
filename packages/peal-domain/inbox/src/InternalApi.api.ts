import * as Domain from "@alchemy.run/domain";
import { Inbox } from "./Inbox.model.ts";

/**
 * What the server and the other models' policies reach, in process only:
 * following a published post's comments, the comments and messages sweeps
 * (what is due, what a read found), a platform's event, a social account
 * that left, an erased workspace, and what the gate and the middlewares
 * read to send a reply or a message.
 */
export class InternalApi extends Domain.Api(
  "inbox-internal",
  {
    model: Inbox,
    commands: [
      "FollowThread",
      "TagThreadAsAd",
      "RecordRead",
      "NudgeThread",
      "EndThread",
      "ForgetSocialAccount",
      "EraseWorkspace",
      "SettleReviewReply",
      "RecordMessagesRead",
      "NudgeMessages",
    ],
    views: [
      "Outgoing",
      "ThreadOutgoing",
      "ReviewOutgoing",
      "MessageOutgoing",
      "Switch",
      "Consents",
    ],
    streams: [],
    queries: ["Due", "DueMailboxes", "Kept"],
  },
  {
    description:
      "The inbox's server side: following posts, the sweeps, platform events, departures and erasure.",
  },
) {}
