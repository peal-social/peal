import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { LinkClaimed } from "./CreateLink.command.ts";
import { ShortCode } from "./Link.id.ts";
import { PartLinksId } from "./PartLinks.id.ts";

/**
 * The short links of one part of a post on one social account, by destination: one
 * per destination, so every run of an attempt sends the same text. Only
 * `Creation` records on it.
 */
export class PartLinks extends Domain.Aggregate(
  "PartLinks",
  {
    id: PartLinksId,
    state: Schema.Struct({ codes: Schema.Record(Schema.String, ShortCode) }),
    initial: { codes: {} },
    events: [LinkClaimed],
    evolve: {
      LinkClaimed: (s, e) => ({ codes: { ...s.codes, [e.destination]: e.code } }),
    },
  },
  {
    description:
      "The short links of one part of a post on one social account, one per destination.",
  },
) {}
