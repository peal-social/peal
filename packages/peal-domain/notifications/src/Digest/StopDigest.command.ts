import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { DigestTurnedOff } from "./DigestTurnedOff.event.ts";

/**
 * Turn the weekly digest off from its unsubscribe link, and nothing else.
 * The server checks the link's signature and sends the generation it
 * names; a link made before the digest was last turned on stops nothing.
 * Never refused.
 */
export class StopDigest extends Domain.Command(
  "StopDigest",
  { input: { userId: UserId, generation: Schema.Int }, events: [DigestTurnedOff] },
  {
    description:
      "Turns the weekly digest off from its unsubscribe link, for the link's generation only.",
  },
) {}
