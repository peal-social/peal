import { SocialPlatform } from "@peal/shared/Platforms";
import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

export const ReviewPart = Schema.Struct({
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  mediaIds: Schema.Array(Schema.String),
  text: Schema.String,
});
export type ReviewPart = typeof ReviewPart.Type;

const ReviewSetting = Schema.Struct({ label: Schema.String, value: Schema.String });
type ReviewSetting = typeof ReviewSetting.Type;

/** What one account will publish. `parts` is set only when it has its own version. */
export const ReviewTarget = Schema.Struct({
  accountId: Schema.String,
  accountLabel: Schema.optional(Schema.String),
  coverMediaId: Schema.optional(Schema.String),
  firstComment: Schema.String,
  parts: Schema.optional(Schema.Array(ReviewPart)),
  platform: SocialPlatform,
  settings: Schema.Array(ReviewSetting),
  /** Set when approving lets the post go straight to TikTok, whose terms the approver has to see. */
  tiktokConsent: Schema.optional(Schema.Literals(["branded", "standard"])),
});
export type ReviewTarget = typeof ReviewTarget.Type;

/** The saved content of a post as the server returned it, with the revision an approval names. */
export const ReviewContent = Schema.Struct({
  parts: Schema.Array(ReviewPart),
  revision: Schema.Int,
  targets: Schema.Array(ReviewTarget),
});
export type ReviewContent = typeof ReviewContent.Type;

/** Every media file a reviewer has to see: shared, in an account's own version, and covers. */
export const reviewMediaIds = (content: ReviewContent): readonly string[] => [
  ...content.parts.flatMap((part) => part.mediaIds),
  ...content.targets.flatMap((target) => [
    ...(target.parts ?? []).flatMap((part) => part.mediaIds),
    ...(target.coverMediaId !== undefined ? [target.coverMediaId] : []),
  ]),
];

interface ReviewPartSource {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly mediaIds: readonly string[];
  readonly text: string;
}

interface ReviewTargetSource {
  readonly accountHandle?: string | undefined;
  readonly accountName?: string | undefined;
  readonly firstComment?: string | undefined;
  readonly options?: object | undefined;
  readonly overrideParts?: readonly ReviewPartSource[] | undefined;
  readonly platform: SocialPlatform;
  readonly socialAccountId?: string | undefined;
}

const decodeOptions = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));
const encodeJson = Schema.encodeOption(Schema.fromJsonString(Schema.Json));
const coverKeys = new Set(["coverMediaId", "thumbnailMediaId"]);

const settingLabel = (key: string): string => {
  const words = key.replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2").toLowerCase();

  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
};

const settingValue = (value: Schema.Json): string => {
  if (Predicate.isBoolean(value)) {
    return value ? "Yes" : "No";
  }
  if (Predicate.isString(value) || Predicate.isNumber(value)) {
    return String(value);
  }
  if (globalThis.Array.isArray(value) && value.every(Predicate.isString)) {
    return value.join(", ");
  }

  return encodeJson(value).pipe((encoded) => (encoded._tag === "Some" ? encoded.value : ""));
};

export const toReviewPart = (part: ReviewPartSource): ReviewPart => ({
  ...(part.altTextByMediaId !== undefined && Object.keys(part.altTextByMediaId).length > 0
    ? { altTextByMediaId: { ...part.altTextByMediaId } }
    : {}),
  mediaIds: [...part.mediaIds],
  text: part.text,
});

const tikTokConsentOf = (
  platform: SocialPlatform,
  options: Readonly<Record<string, Schema.Json>>,
): Pick<ReviewTarget, "tiktokConsent"> => {
  if (platform !== "tiktok" || options["deliveryMode"] === "draftInbox") {
    return {};
  }

  return { tiktokConsent: options["brandContent"] === true ? "branded" : "standard" };
};

/** Keeps every publishing setting of a target, including ones this version has no name for. */
export const toReviewTarget = (target: ReviewTargetSource): ReviewTarget => {
  const decoded = decodeOptions(target.options ?? {});
  const optionsByName = decoded._tag === "Some" ? decoded.value : {};
  const options = Object.entries(optionsByName);
  const cover = options.find(([key]) => coverKeys.has(key))?.[1];
  const label = target.accountHandle?.trim() || target.accountName?.trim();

  return {
    accountId: target.socialAccountId ?? "",
    ...(label !== undefined && label.length > 0 ? { accountLabel: label } : {}),
    ...(Predicate.isString(cover) ? { coverMediaId: cover } : {}),
    firstComment: target.firstComment?.trim() ?? "",
    ...(target.overrideParts !== undefined && Array.isReadonlyArrayNonEmpty(target.overrideParts)
      ? { parts: target.overrideParts.map(toReviewPart) }
      : {}),
    platform: target.platform,
    settings: options
      .filter(([key]) => key !== "platform" && !coverKeys.has(key))
      .map(([key, value]) => ({ label: settingLabel(key), value: settingValue(value) }))
      .filter((setting) => setting.value.length > 0),
    ...tikTokConsentOf(target.platform, optionsByName),
  };
};
