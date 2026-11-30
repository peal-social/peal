import * as Schema from "effect/Schema";

/**
 * One request to a language model, an image model or an audio model: a
 * suggestion, one round of the agent, an image, a voice-over, a transcript.
 * Its caller makes the id, once per request, so a request sent again opens
 * once.
 */
export const RequestId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).pipe(
  Schema.brand("RequestId"),
);
export type RequestId = typeof RequestId.Type;
