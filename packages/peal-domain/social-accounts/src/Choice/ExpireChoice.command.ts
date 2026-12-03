import * as Domain from "@alchemy.run/domain";
import { ChoiceId } from "./Choice.id.ts";

/** Nobody picked in time, or a platform asked Peal to delete the data of the user who signed in: the choice goes. */
export class ChoiceExpired extends Domain.Event("ChoiceExpired", {}) {}

/**
 * The deadline of a choice, armed by `ChoiceLifetime`; the server sends it
 * too, at once, for a choice a platform's data deletion request names.
 * Never refused; a choice made meanwhile records nothing.
 */
export class ExpireChoice extends Domain.Command(
  "ExpireChoice",
  {
    input: { choiceId: ChoiceId },
    events: [ChoiceExpired],
  },
  {
    description:
      "Ends a choice nobody made in time, or one a platform's data deletion request names.",
  },
) {}
