import * as Schema from "effect/Schema";

/** A media asset's id, as the model that owns it makes it. Branded: the other models never look inside it. */
export const MediaAssetId = Schema.String.pipe(Schema.brand("MediaAssetId"));
export type MediaAssetId = typeof MediaAssetId.Type;
