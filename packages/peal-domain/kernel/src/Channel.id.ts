import * as Schema from "effect/Schema";

/** A channel's id, as the context that owns it issues it. Branded: the models never look inside it. */
export const ChannelId = Schema.String.pipe(Schema.brand("ChannelId"));
export type ChannelId = typeof ChannelId.Type;
