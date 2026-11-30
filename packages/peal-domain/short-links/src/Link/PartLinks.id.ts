import type { PostTargetId } from "peal-domain-shared/PostTarget.id";
import * as Schema from "effect/Schema";

/** A post's part on one social account: `${targetId}.${part}`. */
export const PartLinksId = Schema.String.pipe(Schema.brand("PartLinksId"));
export type PartLinksId = typeof PartLinksId.Type;

export const partLinksId = (targetId: PostTargetId, part: number): PartLinksId =>
  PartLinksId.make(`${targetId}.${part}`);
