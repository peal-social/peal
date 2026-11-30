import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Actor } from "peal-domain-shared/Actor";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Change } from "./Change.ts";

/** The change cannot be shown whole: what it acts on does not read, or not for this person. */
export class Unshowable extends Domain.Rejection("Unshowable", { reason: Schema.String }) {}

/** What the change acts on no longer reads as it was shown: nothing was done. */
export class SubjectChanged extends Domain.Rejection("SubjectChanged", {}) {}

/** The model the change reached refused it, in its own words (a rejection's tag). Nothing was done. */
export class ChangeRefused extends Domain.Rejection("ChangeRefused", { reason: Schema.String }) {}

/**
 * The models a change acts on, as the agent needs them. The server
 * implements it with the other models' Apis, in process:
 *
 * - `show` reads what the change acts on as the person may read it (the
 *   post whole: its text, files, social accounts and options) and answers all of
 *   what the change does, as text the page shows, never the agent's
 *   words, with the SHA-256 of that text. What cannot be shown whole is
 *   `Unshowable`.
 * - `apply` sends the change's command to its model as `actor`, the person
 *   who approved it, with their permissions then, under `commandId`, so a
 *   change applied twice is made once; and only if what it acts on still
 *   shows as `digest`: the server reads it again and sends the command
 *   with the version it read as the expected one, so no edit lands between
 *   (`SubjectChanged` otherwise). A refusal of the model is
 *   `ChangeRefused`, with its tag.
 */
export class Changes extends Domain.ExternalSystem(
  "Changes",
  {
    show: {
      args: { workspaceId: WorkspaceId, userId: UserId, change: Change },
      success: { summary: Schema.String, digest: Schema.String },
      error: Unshowable,
    },
    apply: {
      args: { change: Change, actor: Actor, digest: Schema.String, commandId: Schema.String },
      success: {},
      error: [SubjectChanged, ChangeRefused],
    },
  },
  { description: "Shows the person what a change does, and makes it as them once they approved it." },
) {}
