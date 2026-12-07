import * as Schema from "effect/Schema";

/** Nullable string field (`string | null`). */
export const nullableString = Schema.NullOr(Schema.String);

/** Optional nullable wrapper (`T | null | undefined`). */
export const nullableOptional = <S extends Schema.Top>(schema: S) =>
  schema.pipe(Schema.NullOr, Schema.optionalKey);

/** Shared zero-based step index field for automation step outcomes and approvals. */
export const stepIndexField = { stepIndex: Schema.Int };

/** Non-empty string bounded by `maxLength`. */
export const nonEmptyString = (maxLength: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxLength));

/** Optional non-empty string bounded by `maxLength`. */
export const optionalNonEmptyString = (maxLength: number) =>
  Schema.optionalKey(nonEmptyString(maxLength));

/** Optional string bounded by `maxLength`. */
export const optionalMaxString = (maxLength: number) =>
  Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxLength)));

/** Optional nullable string bounded by `maxLength`. */
export const nullableOptionalString = (maxLength: number) =>
  Schema.String.check(Schema.isMaxLength(maxLength)).pipe(Schema.NullOr, Schema.optionalKey);

/** Optional nullable non-empty string bounded by `maxLength`. */
export const nullableOptionalNonEmptyString = (maxLength: number) =>
  nonEmptyString(maxLength).pipe(Schema.NullOr, Schema.optionalKey);

/** Optional array of `item` bounded by `maxItems`. */
export const optionalBoundedArray = <S extends Schema.Top>(item: S, maxItems: number) =>
  Schema.Array(item).check(Schema.isMaxLength(maxItems)).pipe(Schema.optionalKey);

/** Non-empty array of `item` bounded by `maxItems`. */
export const nonEmptyBoundedArray = <S extends Schema.Top>(item: S, maxItems: number) =>
  Schema.Array(item).check(Schema.isMinLength(1), Schema.isMaxLength(maxItems));

/** Optional array of strings each bounded by `maxItemLength`. */
export const optionalStringList = (maxItemLength: number) =>
  Schema.String.check(Schema.isMaxLength(maxItemLength)).pipe(Schema.Array, Schema.optionalKey);

/** Integer bounded inclusively between `minimum` and `maximum`. */
export const boundedInt = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** Optional boolean key (`boolean | undefined`). */
export const optionalFlag = Schema.optionalKey(Schema.Boolean);

/** Live metadata update payload for a published post target (YouTube / Pinterest). */
export const TargetMetadataSchema = Schema.Struct({
  /** New title (e.g. YouTube video title or Pinterest Pin title). */
  title: optionalMaxString(200),
  /** New description (e.g. YouTube video description or Pinterest Pin description). */
  description: optionalMaxString(5000),
  /** Replacement tag list (YouTube). */
  tags: optionalBoundedArray(Schema.String.check(Schema.isMaxLength(100)), 50),
  /** YouTube video category id (from `youtubeVideoCategories` lookup). */
  categoryId: optionalMaxString(32),
  /** Video visibility (YouTube). */
  privacy: Schema.optionalKey(Schema.Literals(["public", "unlisted", "private"])),
  /** Playlist id to add the video to (YouTube). */
  playlistId: optionalMaxString(128),
  /** Self-declared made-for-kids flag (YouTube). */
  madeForKids: optionalFlag,
  /** Whether the video may be embedded on external sites (YouTube). */
  embeddable: optionalFlag,
  /** Default metadata language tag (YouTube). */
  defaultLanguage: optionalMaxString(32),
  /** Destination Pinterest board id. */
  boardId: optionalMaxString(64),
  /** Destination Pinterest board section id. */
  boardSectionId: optionalMaxString(64),
  /** Destination URL on a Pinterest Pin. */
  link: optionalMaxString(2048),
}).annotate({ identifier: "TargetMetadataUpdate" });

const buttonVariant = <Type extends string, Extra extends Schema.Struct.Fields>(
  type: Type,
  extra: Extra,
) => Schema.Struct({ type: Schema.Literal(type), title: Schema.String, ...extra });

/** Interactive button (`url`, `postback`, or `phone` on Facebook Messenger). */
export const MessageButtonSchema = Schema.Union([
  buttonVariant("url", { url: Schema.String }),
  buttonVariant("postback", { payload: Schema.String }),
  buttonVariant("phone", { phoneNumber: Schema.String }),
]).annotate({
  identifier: "MessageButton",
  description: "An interactive button (`url`, `postback`, or `phone` on Facebook Messenger).",
});

/** Outcome recorded for one executed step in an automation run. */
export const AutomationStepOutcomeSchema = Schema.Struct({
  ...stepIndexField,
  stepType: Schema.String,
  status: Schema.Literals(["succeeded", "failed", "skipped", "waiting_approval"]),
  actionId: nullableString,
  errorCode: nullableString,
}).annotate({ identifier: "AutomationStepOutcome" });
