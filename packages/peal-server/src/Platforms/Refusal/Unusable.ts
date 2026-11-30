import * as Schema from "effect/Schema";

/**
 * Peal did not call the platform for this account, for a reason of its
 * own, before anything was sent:
 *
 * - `disconnected`: the account left its workspace, or was never admitted;
 * - `disabled`: a member turned it off;
 * - `reconnectNeeded`: its token was refused for good (now, or earlier);
 * - `noAdapter`: the server has no adapter for its platform;
 * - `noToken`: no token set the server can open (one handed over and not
 *   rebound yet, a keyring that lost its key).
 */
export class Unusable extends Schema.TaggedError<Unusable>()("Unusable", {
  reason: Schema.Literals(["disconnected", "disabled", "reconnectNeeded", "noAdapter", "noToken"]),
}) {}
