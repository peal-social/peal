import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import type { PostTargetId } from "../ids.ts";
import { ShortCode } from "../ShortCode.ts";
import { LinkClaimed } from "./IssueShortLink.command.ts";

/** A post's part on one channel: `${targetId}.${part}`. */
export const PartLinksId = Schema.String.pipe(Schema.brand("PartLinksId"));
export type PartLinksId = typeof PartLinksId.Type;

export const partLinksId = (targetId: PostTargetId, part: number): PartLinksId =>
  PartLinksId.make(`${targetId}.${part}`);

/**
 * The short links of one part of a post on one channel, by destination: one
 * per destination, so every run of an attempt sends the same text. Only
 * `Issuance` records on it.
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
  { description: "The short links of one part of a post on one channel, one per destination." },
) {}
