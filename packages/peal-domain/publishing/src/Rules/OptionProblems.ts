import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { PlatformName } from "./PlatformName.ts";
import { measureText } from "./PostText.ts";
import {
  type BlueskyOptions,
  type DiscordOptions,
  type FacebookOptions,
  type GoogleBusinessOptions,
  type InstagramOptions,
  type LinkedInOptions,
  type MastodonOptions,
  maxDiscordThreadNameLength,
  maxFacebookVideoTitleLength,
  maxGoogleBusinessTitleLength,
  maxInstagramAudioNameLength,
  maxInstagramCoverByteSize,
  maxLinkedInDocumentTitleLength,
  maxLinkedInLinkDescriptionLength,
  maxLinkedInLinkTitleLength,
  maxLinkedInLinkUrlLength,
  maxMastodonContentWarningLength,
  maxPinterestLinkLength,
  maxPinterestTitleLength,
  maxThreadsLinkLength,
  maxThreadsTopicTagLength,
  maxTikTokPhotoTitleLength,
  maxYouTubeTagsLength,
  maxYouTubeThumbnailByteSize,
  maxYouTubeTitleLength,
  type PinterestOptions,
  type TargetOptions,
  type ThreadsOptions,
  type TikTokOptions,
  type XOptions,
  type YouTubeOptions,
  youTubeTagsLength,
} from "./TargetOptions.ts";

// From packages/peal-server/src/publishing/domain/*-options.ts on main: what
// each platform refuses in the options a post has on one of its social accounts,
// field by field, once the post is scheduled. A draft holds them unfinished.

/**
 * What a platform refuses in an option. `field` names the option, never its
 * value; a violation adds the social account (`Violation.ts`).
 */
export type OptionProblem =
  // The platform needs the option, and the target has none.
  | { readonly _tag: "missing"; readonly field: string }
  // Longer than the platform takes, in code points (TikTok's photo title in UTF-16 units).
  | {
      readonly _tag: "tooLong";
      readonly field: string;
      readonly length: number;
      readonly maximum: number;
    }
  // A value the platform refuses: the field's description says why.
  | { readonly _tag: "invalid"; readonly field: string };

const missing = (field: string): OptionProblem => ({ _tag: "missing", field });
const invalid = (field: string): OptionProblem => ({ _tag: "invalid", field });
const characters = (text: string) => measureText(text, "codePoints");
const isBlank = (text: string | undefined): boolean => text === undefined || text.trim() === "";
const holdsAny = (text: string, forbidden: ReadonlyArray<string>) =>
  forbidden.some((character) => text.includes(character));
const lineBreaks = ["\n", "\r"];

const tooLong = (
  field: string,
  text: string | undefined,
  maximum: number,
): ReadonlyArray<OptionProblem> => {
  const length = characters(text ?? "");
  return length > maximum ? [{ _tag: "tooLong", field, length, maximum }] : [];
};

const unlike = (
  field: string,
  text: string | undefined,
  pattern: RegExp,
): ReadonlyArray<OptionProblem> =>
  text === undefined || pattern.test(text) ? [] : [invalid(field)];

// A line of text that may not be blank nor break: a name, a title.
const oneLine = (
  field: string,
  text: string | undefined,
  maximum: number,
): ReadonlyArray<OptionProblem> =>
  text === undefined
    ? []
    : [
        ...(text.trim() === "" || holdsAny(text, lineBreaks) ? [invalid(field)] : []),
        ...tooLong(field, text, maximum),
      ];

/**
 * A BCP 47 tag (RFC 5646's langtag), as a Bluesky post's languages and a
 * YouTube video's default language take it, such as "en", "pt-BR",
 * "zh-Hant-TW" or "es-419".
 */
export const languageTag =
  /^[A-Za-z]{2,3}(?:-[A-Za-z]{3}){0,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|\d{3}))?(?:-(?:[A-Za-z\d]{5,8}|\d[A-Za-z\d]{3}))*(?:-[\dA-WY-Za-wy-z](?:-[A-Za-z\d]{2,8})+)*(?:-[Xx](?:-[A-Za-z\d]{1,8})+)?$/u;

const isCalendarDay = (text: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return false;
  const [year = 0, month = 0, day = 0] = text.split("-").map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const length = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return length !== undefined && day >= 1 && day <= length;
};

const youTube = (options: YouTubeOptions): ReadonlyArray<OptionProblem> => [
  ...(isBlank(options.title)
    ? [missing("title")]
    : [
        ...tooLong("title", options.title, maxYouTubeTitleLength),
        ...(holdsAny(options.title ?? "", ["<", ">"]) ? [invalid("title")] : []),
      ]),
  ...(options.madeForKids === undefined ? [missing("madeForKids")] : []),
  ...((options.tags ?? []).some((tag) => tag.trim() === "" || tag.includes(","))
    ? [invalid("tags")]
    : []),
  ...(youTubeTagsLength(options.tags ?? []) > maxYouTubeTagsLength
    ? [
        {
          _tag: "tooLong" as const,
          field: "tags",
          length: youTubeTagsLength(options.tags ?? []),
          maximum: maxYouTubeTagsLength,
        },
      ]
    : []),
  ...unlike("categoryId", options.categoryId, /^\d+$/u),
  ...unlike("defaultLanguage", options.defaultLanguage, languageTag),
  ...(options.recordingDate === undefined || isCalendarDay(options.recordingDate)
    ? []
    : [invalid("recordingDate")]),
];

const tikTok = (options: TikTokOptions): ReadonlyArray<OptionProblem> => {
  const length = measureText(options.photoTitle ?? "", "utf16Units");
  return [
    ...(length > maxTikTokPhotoTitleLength
      ? [
          {
            _tag: "tooLong" as const,
            field: "photoTitle",
            length,
            maximum: maxTikTokPhotoTitleLength,
          },
        ]
      : []),
    ...(options.privacyLevel === undefined ? [missing("privacyLevel")] : []),
    ...(options.commercialContent === true &&
    options.brandOrganic !== true &&
    options.brandContent !== true
      ? [invalid("commercialContent")]
      : []),
    ...(options.brandContent === true && options.privacyLevel === "SELF_ONLY"
      ? [invalid("brandContent")]
      : []),
  ];
};

const pinterestId = /^\d+$/u;

const pinterest = (options: PinterestOptions): ReadonlyArray<OptionProblem> => [
  ...(options.boardId === undefined
    ? [missing("boardId")]
    : unlike("boardId", options.boardId, pinterestId)),
  ...unlike("boardSectionId", options.boardSectionId, pinterestId),
  ...unlike("dominantColor", options.dominantColor, /^#[\dA-Fa-f]{6}$/u),
  ...tooLong("link", options.link, maxPinterestLinkLength),
  ...unlike("link", options.link, /^[Hh][Tt][Tt][Pp][Ss]?:\/\/\S+$/u),
  ...tooLong("title", options.title, maxPinterestTitleLength),
];

const isWebAddress = (value: string): boolean => {
  const url = URL.parse(value);
  return (
    url !== null && (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== ""
  );
};

const localTime = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u;

const isLocalTime = (text: string): boolean => {
  const found = localTime.exec(text);
  if (found === null) return false;
  const [, year = "", month = "", day = "", hours = "", minutes = ""] = found;
  return isCalendarDay(`${year}-${month}-${day}`) && Number(hours) <= 23 && Number(minutes) <= 59;
};

const googleBusiness = (options: GoogleBusinessOptions): ReadonlyArray<OptionProblem> => {
  const type = options.postType ?? "standard";
  const dated = type === "event" || type === "offer";
  const scheduleFields = ["title", "startsAt", "endsAt"] as const;
  const offerFields = ["couponCode", "redeemUrl", "terms"] as const;
  const startsAt = options.startsAt ?? "";
  const endsAt = options.endsAt ?? "";
  const buttons = (): ReadonlyArray<OptionProblem> => {
    const { callToAction, callToActionUrl } = options;
    if (callToAction === undefined)
      return callToActionUrl === undefined ? [] : [invalid("callToActionUrl")];
    if (type === "offer") return [invalid("callToAction")];
    if (callToAction === "call")
      return callToActionUrl === undefined ? [] : [invalid("callToActionUrl")];
    if (isBlank(callToActionUrl)) return [missing("callToActionUrl")];
    return isWebAddress(callToActionUrl ?? "") ? [] : [invalid("callToActionUrl")];
  };
  return [
    ...(dated
      ? [
          ...scheduleFields.flatMap((field) => (isBlank(options[field]) ? [missing(field)] : [])),
          ...tooLong("title", options.title, maxGoogleBusinessTitleLength),
          ...(!isBlank(options.startsAt) && !isLocalTime(startsAt) ? [invalid("startsAt")] : []),
          ...(!isBlank(options.endsAt) && !isLocalTime(endsAt) ? [invalid("endsAt")] : []),
          ...(isLocalTime(startsAt) && isLocalTime(endsAt) && endsAt <= startsAt
            ? [invalid("endsAt")]
            : []),
        ]
      : scheduleFields.flatMap((field) => (options[field] === undefined ? [] : [invalid(field)]))),
    ...buttons(),
    ...(type === "offer"
      ? []
      : offerFields.flatMap((field) => (options[field] === undefined ? [] : [invalid(field)]))),
    ...(type === "offer" && options.redeemUrl !== undefined && !isWebAddress(options.redeemUrl)
      ? [invalid("redeemUrl")]
      : []),
  ];
};

const isLinkableMention = ({
  name,
  urn,
}: {
  readonly name: string;
  readonly urn: string;
}): boolean =>
  /^urn:li:organization:\d+$/u.test(urn) &&
  name.trim() !== "" &&
  name === name.trim() &&
  !holdsAny(name, lineBreaks);

const linkedIn = (options: LinkedInOptions): ReadonlyArray<OptionProblem> => {
  const mentions = options.mentions ?? [];
  const link = (): ReadonlyArray<OptionProblem> => {
    if (isBlank(options.linkUrl)) {
      return isBlank(options.linkTitle) && isBlank(options.linkDescription)
        ? []
        : [missing("linkUrl")];
    }
    return [
      ...(isWebAddress(options.linkUrl ?? "") ? [] : [invalid("linkUrl")]),
      ...tooLong("linkUrl", options.linkUrl, maxLinkedInLinkUrlLength),
      ...(isBlank(options.linkTitle) ? [missing("linkTitle")] : []),
      ...tooLong("linkTitle", options.linkTitle, maxLinkedInLinkTitleLength),
      ...tooLong("linkDescription", options.linkDescription, maxLinkedInLinkDescriptionLength),
    ];
  };
  return [
    ...(options.documentTitle === undefined
      ? []
      : [
          ...(options.documentTitle.trim() === "" ? [invalid("documentTitle")] : []),
          ...tooLong("documentTitle", options.documentTitle, maxLinkedInDocumentTitleLength),
        ]),
    ...link(),
    ...(mentions.every(isLinkableMention) &&
    new Set(mentions.map(({ name }) => name)).size === mentions.length
      ? []
      : [invalid("mentions")]),
  ];
};

const mastodon = (options: MastodonOptions): ReadonlyArray<OptionProblem> => [
  ...oneLine("contentWarning", options.contentWarning, maxMastodonContentWarningLength),
  ...unlike("language", options.language, /^[a-z]{2,3}$/u),
  ...(options.quotePolicy !== undefined &&
  options.visibility !== undefined &&
  options.visibility !== "public" &&
  options.visibility !== "unlisted"
    ? [invalid("quotePolicy")]
    : []),
];

const replyRules = ["replyFollowers", "replyFollowing", "replyMentioned"] as const;

const bluesky = (options: BlueskyOptions): ReadonlyArray<OptionProblem> => [
  ...((options.languages ?? []).every((tag) => languageTag.test(tag))
    ? []
    : [invalid("languages")]),
  ...(options.replies === "limited" && replyRules.every((rule) => options[rule] !== true)
    ? [invalid("replies")]
    : []),
  ...replyRules.flatMap((rule) =>
    options[rule] === true && options.replies !== "limited" ? [invalid(rule)] : [],
  ),
];

const threads = (options: ThreadsOptions): ReadonlyArray<OptionProblem> => [
  ...(options.topicTag !== undefined &&
  (options.topicTag.trim() === "" || holdsAny(options.topicTag, [".", "&", ...lineBreaks]))
    ? [invalid("topicTag")]
    : []),
  ...tooLong("topicTag", options.topicTag, maxThreadsTopicTagLength),
  ...unlike("linkAttachment", options.linkAttachment, /^[Hh][Tt][Tt][Pp][Ss]:\/\/\S+$/u),
  ...tooLong("linkAttachment", options.linkAttachment, maxThreadsLinkLength),
];

const x = (options: XOptions): ReadonlyArray<OptionProblem> => [
  ...unlike("communityId", options.communityId, /^[0-9]{1,19}$/u),
  ...(options.shareWithFollowers === true && options.communityId === undefined
    ? [missing("communityId")]
    : []),
];

/** The options a reel takes, and a post of anything but one video refuses. */
export const instagramReelFields = [
  "audioName",
  "coverMediaId",
  "shareToFeed",
  "thumbOffsetMs",
  "trialReel",
] as const;

const instagramFeedFields = [
  "audioName",
  "collaborators",
  "coverMediaId",
  "shareToFeed",
  "thumbOffsetMs",
  "trialReel",
] as const;

const instagram = (options: InstagramOptions): ReadonlyArray<OptionProblem> => {
  if (options.format === "story") {
    return instagramFeedFields
      .values()
      .filter((field) => options[field] !== undefined)
      .map(invalid)
      .toArray();
  }
  const collaborators = options.collaborators ?? [];
  return [
    ...(options.collaborators !== undefined &&
    (collaborators.length === 0 ||
      !collaborators.every((name) => /^[A-Za-z0-9._]{1,30}$/u.test(name)) ||
      new Set(collaborators.map((name) => name.toLowerCase())).size < collaborators.length)
      ? [invalid("collaborators")]
      : []),
    ...oneLine("audioName", options.audioName, maxInstagramAudioNameLength),
  ];
};

const facebook = (options: FacebookOptions): ReadonlyArray<OptionProblem> => {
  const title = options.videoTitle;
  return [
    ...(title !== undefined &&
    (options.format === "story" || title.trim() === "" || holdsAny(title, lineBreaks))
      ? [invalid("videoTitle")]
      : []),
    ...tooLong("videoTitle", title, maxFacebookVideoTitleLength),
  ];
};

const discord = (options: DiscordOptions): ReadonlyArray<OptionProblem> =>
  oneLine("threadName", options.threadName, maxDiscordThreadNameLength);

const none = (): ReadonlyArray<OptionProblem> => [];

/**
 * What the platform refuses in the options a post has on one of its
 * social accounts, or in none at all (`undefined`, which counts as the platform's
 * options with nothing chosen): what it needs and lacks, then what it
 * refuses. Options of another platform are `Check.ts`'s to refuse.
 */
export const optionProblems = (
  platform: PlatformName,
  options: TargetOptions | undefined,
): ReadonlyArray<OptionProblem> => {
  const chosen = options ?? ({ platform } as TargetOptions);
  if (chosen.platform !== platform) return [];
  switch (chosen.platform) {
    case "youtube":
      return youTube(chosen);
    case "tiktok":
      return tikTok(chosen);
    case "pinterest":
      return pinterest(chosen);
    case "googleBusiness":
      return googleBusiness(chosen);
    case "linkedin":
      return linkedIn(chosen);
    case "mastodon":
      return mastodon(chosen);
    case "bluesky":
      return bluesky(chosen);
    case "threads":
      return threads(chosen);
    case "x":
      return x(chosen);
    case "instagram":
      return instagram(chosen);
    case "facebook":
      return facebook(chosen);
    case "discord":
      return discord(chosen);
    default:
      return none();
  }
};

/** What a LinkedIn company page refuses beyond a profile: posting to connections only. */
export const pageProblems = (options: TargetOptions | undefined): ReadonlyArray<OptionProblem> =>
  options?.platform === "linkedin" && options.visibility === "connections"
    ? [invalid("visibility")]
    : [];

/** A file an option names (a thumbnail, a cover), with the types and size it takes. */
export interface NamedFile {
  readonly field: string;
  readonly assetId: MediaAssetId;
  readonly types: ReadonlyArray<string>;
  readonly maxByteSize: number;
}

/** The files the options name, in the order of their fields. */
export const filesNamedBy = (options: TargetOptions | undefined): ReadonlyArray<NamedFile> => {
  if (options?.platform === "youtube" && options.thumbnailMediaId !== undefined) {
    return [
      {
        field: "thumbnailMediaId",
        assetId: options.thumbnailMediaId,
        types: ["image/jpeg", "image/png"],
        maxByteSize: maxYouTubeThumbnailByteSize,
      },
    ];
  }
  if (options?.platform === "instagram" && options.coverMediaId !== undefined) {
    return [
      {
        field: "coverMediaId",
        assetId: options.coverMediaId,
        types: ["image/jpeg"],
        maxByteSize: maxInstagramCoverByteSize,
      },
    ];
  }
  return [];
};
