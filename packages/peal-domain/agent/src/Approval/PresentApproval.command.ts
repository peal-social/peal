import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ApprovalId } from "./Approval.id.ts";

/**
 * The person is shown a change: `summary`, all of what it does as the
 * server read it for them (never the model's words), and `digest`, the
 * SHA-256 of that summary, which approving names. It may be approved until
 * `until`.
 */
export class ApprovalPresented extends Domain.Event("ApprovalPresented", {
  approvalId: ApprovalId,
  summary: Schema.String,
  digest: Schema.String,
  until: Schema.DateTimeUtc,
}) {}

/** Show a requested change to its person. Sent by the `Presentation` policy; never refused. */
export class PresentApproval extends Domain.Command(
  "PresentApproval",
  {
    input: {
      conversationId: ConversationId,
      approvalId: ApprovalId,
      summary: Schema.String,
      digest: Schema.String,
    },
    events: [ApprovalPresented],
  },
  { description: "Shows a person exactly what a change the agent asked for does." },
) {}
