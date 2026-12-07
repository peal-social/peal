import * as Schema from "effect/Schema";

/** A URL button attached to a direct message or card. */
export const UrlButton = Schema.Struct({
  type: Schema.Literal("url"),
  title: Schema.String,
  url: Schema.String,
});

/** A postback button attached to a direct message or card. */
export const PostbackButton = Schema.Struct({
  type: Schema.Literal("postback"),
  title: Schema.String,
  payload: Schema.String,
});

/** A button attached to a Meta automated DM (URL button or postback button). */
export const DmButton = Schema.Union([UrlButton, PostbackButton]);
export type DmButton = typeof DmButton.Type;

/** A quick-reply chip attached to a Meta automated DM. */
export const DmQuickReply = Schema.Struct({
  title: Schema.String,
  payload: Schema.String,
});
type DmQuickReply = typeof DmQuickReply.Type;

/** A generic template card element attached to a Meta automated DM. */
export const DmCard = Schema.Struct({
  title: Schema.String,
  subtitle: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  imageUrl: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  defaultUrl: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  buttons: DmButton.pipe(Schema.Array, Schema.optionalKey),
});
type DmCard = typeof DmCard.Type;

/** Rich interactive attachments carried alongside an automated DM's text. */
export const DmRichPayload = Schema.Struct({
  buttons: DmButton.pipe(Schema.Array, Schema.optionalKey),
  quickReplies: DmQuickReply.pipe(Schema.Array, Schema.optionalKey),
  cards: DmCard.pipe(Schema.Array, Schema.optionalKey),
});
export type DmRichPayload = typeof DmRichPayload.Type;
