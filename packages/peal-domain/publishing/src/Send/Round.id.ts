import * as Schema from "effect/Schema";
import type { PostTargetId } from "peal-domain-shared/PostTarget.id";

/** One round of a target: `<targetId>#<round>`. A retry is a new round, so a new run of `SendTarget`. */
export const RoundId = Schema.String.pipe(Schema.brand("RoundId"));
export type RoundId = typeof RoundId.Type;

export const roundIdOf = (targetId: PostTargetId, round: number): RoundId =>
  RoundId.make(`${targetId}#${round}`);
