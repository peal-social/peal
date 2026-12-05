import * as Schema from "effect/Schema";

/** A button attached to a Meta automated DM (URL button or postback button). */
export const DmButton = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("url"),
    title: Schema.String,
    url: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("postback"),
    title: Schema.String,
    payload: Schema.String,
  }),
]);
export type DmButton = typeof DmButton.Type;

/** A quick-reply chip attached to a Meta automated DM. */
export const DmQuickReply = Schema.Struct({
  title: Schema.String,
  payload: Schema.String,
});
export type DmQuickReply = typeof DmQuickReply.Type;

/** A generic template card element attached to a Meta automated DM. */
export const DmCard = Schema.Struct({
  title: Schema.String,
  subtitle: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  imageUrl: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  defaultUrl: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  buttons: DmButton.pipe(Schema.Array, Schema.optionalKey),
});
export type DmCard = typeof DmCard.Type;

/** Rich interactive attachments carried alongside an automated DM's text. */
export const DmRichPayload = Schema.Struct({
  buttons: DmButton.pipe(Schema.Array, Schema.optionalKey),
  quickReplies: DmQuickReply.pipe(Schema.Array, Schema.optionalKey),
  cards: DmCard.pipe(Schema.Array, Schema.optionalKey),
});
export type DmRichPayload = typeof DmRichPayload.Type;
