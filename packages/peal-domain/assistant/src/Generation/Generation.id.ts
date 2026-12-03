import * as Schema from "effect/Schema";

/** One video or slideshow a member asked for. Its caller makes the id, so a request sent again asks once. */
export const GenerationId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(200),
).pipe(Schema.brand("GenerationId"));
export type GenerationId = typeof GenerationId.Type;
