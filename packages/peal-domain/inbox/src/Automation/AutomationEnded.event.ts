import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * Why an automation ended: a member stopped it (`stopped`), whoever started
 * it can no longer answer comments (`starterGone`), or the social account it
 * answers on left (`socialAccountGone`). Persisted: add, never rename.
 */
export const EndReason = Schema.Literals(["stopped", "starterGone", "socialAccountGone"]);
export type EndReason = typeof EndReason.Type;

/** An automation answers nothing more. Other models tell its starter when it ended by itself. */
export class AutomationEnded extends Domain.Event("AutomationEnded", { reason: EndReason }) {}
