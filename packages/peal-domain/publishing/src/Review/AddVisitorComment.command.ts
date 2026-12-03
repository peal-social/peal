import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import {
  Anchor,
  CommentAdded,
  CommentRejected,
  ThreadNotFound,
  ThreadStarted,
} from "./AddComment.command.ts";
import { LinkAccessDenied } from "./LinkAccessDenied.rejection.ts";
import { LinkClosed } from "./LinkClosed.rejection.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { ThreadId } from "./Thread.id.ts";
import { VisitorWrite } from "./Visiting.ts";
import { VisitorCheck } from "./VisitorCheck.middleware.ts";
import { VisitorRefused } from "./VisitorRefused.rejection.ts";
import { WriteCounted } from "./VisitorWindow.aggregate.ts";

/**
 * A visitor comments through a link that lets them: starts a thread, or
 * answers in one, under the name they give. Counted against their
 * address's ten minutes and the link's hour.
 */
export class AddVisitorComment extends Domain.Command(
  "AddVisitorComment",
  {
    middleware: [VisitorCheck],
    input: {
      ...VisitorWrite,
      threadId: ThreadId,
      anchor: Schema.NullOr(Anchor),
      text: Schema.String,
    },
    events: [ThreadStarted, CommentAdded, WriteCounted],
    rejects: [
      LinkNotFound,
      LinkClosed,
      LinkAccessDenied,
      CommentRejected,
      ThreadNotFound,
      VisitorRefused,
    ],
    reply: { comments: Schema.Int },
  },
  {
    description:
      "Comments on the link's post, under the name the visitor gives, as plain text: starts a thread or answers in one. The link must let its holders comment. A visitor writes 20 times in ten minutes at most, and a link takes 60 writes an hour.",
  },
) {}
