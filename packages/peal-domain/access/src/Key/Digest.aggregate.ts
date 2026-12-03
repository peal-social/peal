import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { DigestClaimed } from "./CreateKey.command.ts";
import { KeyDigest } from "./Digest.id.ts";
import { KeyId } from "./Key.id.ts";

/**
 * One digest, and the key it belongs to. A digest names one key at most,
 * so a request's key is found by its digest alone: the rule has an
 * aggregate of its own, keyed by the digest, that every creation reads.
 */
export class Digest extends Domain.Aggregate(
  "Digest",
  {
    id: KeyDigest,
    state: Schema.Union([
      Schema.TaggedStruct("Free", {}),
      Schema.TaggedStruct("Claimed", { keyId: KeyId }),
    ]),
    initial: { _tag: "Free" },
    events: [DigestClaimed],
    evolve: {
      DigestClaimed: (_, e) => ({ _tag: "Claimed" as const, keyId: e.keyId }),
    },
  },
  { description: "One API key digest, and the key it belongs to." },
) {}
