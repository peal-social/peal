import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ThreadNotFound } from "./AddComment.command.ts";
import { Reviewer } from "./Reviewer.ts";
import { ThreadId } from "./Thread.id.ts";

/** A member resolved a thread: what it asked was dealt with. */
export class ThreadResolved extends Domain.Event("ThreadResolved", { by: Reviewer }) {}

/** A member reopened a thread resolved before. */
export class ThreadReopened extends Domain.Event("ThreadReopened", { by: Reviewer }) {}

/** Resolve a thread, or reopen it. Asking what it already is changes nothing. */
export class ResolveThread extends Domain.Command(
  "ResolveThread",
  {
    middleware: [Session, Audited],
    input: { threadId: ThreadId, resolved: Schema.Boolean },
    events: [ThreadResolved, ThreadReopened],
    rejects: [MissingPermission, ThreadNotFound],
    reply: { resolved: Schema.Boolean },
  },
  {
    description:
      "Resolves a thread of comments, or reopens it. Needs post:create or post:approve; staff acting as a member never resolve.",
  },
) {}
