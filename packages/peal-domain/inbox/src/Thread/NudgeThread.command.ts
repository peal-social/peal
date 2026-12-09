import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ThreadId } from "./Thread.id.ts";

/** A platform's event or on-demand attach brought the thread's next comment read forward. */
export class ThreadNudged extends Domain.Event("ThreadNudged", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  platformPostId: Schema.optionalKey(Schema.String),
  nextReadAt: Schema.DateTimeUtc,
}) {}

/**
 * A platform said a comment changed on this thread (or an external post was
 * just attached): read its comments now through the runner's gate rather than
 * waiting for the scheduled cadence. An event is a nudge, never content: what
 * is kept still comes from a read through the gate. Sent by the server's
 * platform events route, with the command id
 * `nudge-thread:<threadId>:<event's instant, to ten seconds>`. Never refused:
 * a thread not followed or already ended records nothing.
 */
export class NudgeThread extends Domain.Command(
  "NudgeThread",
  { input: { threadId: ThreadId }, events: [ThreadNudged] },
  {
    description:
      "Brings a thread's next comment read forward and triggers an immediate runner read, on a platform's event.",
  },
) {}
