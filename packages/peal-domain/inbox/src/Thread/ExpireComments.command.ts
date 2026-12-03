import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ThreadId } from "./Thread.id.ts";

/**
 * The platform's bound on keeping passed with no complete read since: what
 * the thread's comments said, and who wrote them, are forgotten (the
 * `Forgetting` policy has the store do it). A later complete read writes
 * back what the platform still shows.
 */
export class CommentsExpired extends Domain.Event("CommentsExpired", {
  refreshBy: Schema.DateTimeUtc,
}) {}

/**
 * The platform's bound on keeping is due. Scheduled by `Deadlines` at the
 * thread's `refreshBy`, again each time a read moves it (command id
 * `refresh:<threadId>`). Never refused; it records nothing when a complete
 * read moved the bound past now, or the comments were already forgotten
 * for it.
 */
export class ExpireComments extends Domain.Command(
  "ExpireComments",
  { input: { threadId: ThreadId }, events: [CommentsExpired] },
  {
    description: "Forgets a thread's comments once the platform's bound on keeping passed unread.",
  },
) {}
