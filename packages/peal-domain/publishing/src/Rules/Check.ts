import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import {
  type Content,
  overriddenSocialAccounts,
  partsOn,
  type Sent,
  shownMedia,
} from "../Post/Content.ts";
import type { Destination } from "../Post/Target.ts";
import type { Facts, KnownSocialAccount, KnownFile } from "./Known.context.ts";
import { kindOf } from "./MediaType.ts";
import {
  filesNamedBy,
  instagramReelFields,
  type OptionProblem,
  optionProblems,
  pageProblems,
} from "./OptionProblems.ts";
import type { Login, PlatformName } from "./PlatformName.ts";
import {
  countHashtags,
  countLinks,
  countMentions,
  type FollowUpRules,
  type FormatLimits,
  measureText,
  type PlatformRules,
  partRulesFor,
  rulesFor,
  textLimitsOf,
} from "./PostText.ts";
import { countedText, type TargetOptions } from "./TargetOptions.ts";
import type { Violation } from "./Violation.ts";

// From packages/peal-server/src/publishing/domain/content-rules.ts on main:
// what each platform would refuse in a post, checked when the post gets its
// time, never on a draft. Each social account is checked on what it receives: the
// text and files an override gives it, or the part's own.

/** Where a violation stands: the social account, its platform, and the part, left out for the first. */
interface On {
  readonly socialAccountId: SocialAccountId;
  readonly platform: PlatformName;
  readonly part?: number;
}

const at = (on: On, part: number): On => (part === 0 ? on : { ...on, part });

export interface NamedResources {
  readonly socialAccountIds: ReadonlyArray<SocialAccountId>;
  readonly assetIds: ReadonlyArray<MediaAssetId>;
}

/** The social accounts and files the post names: what `LookUp` asks `Directory` for. */
export const namedBy = (content: Content, targets: ReadonlyArray<Destination>): NamedResources => ({
  socialAccountIds: targets.map((target) => target.socialAccountId),
  assetIds: [
    ...new Set([
      ...shownMedia(content),
      ...targets.flatMap((target) => filesNamedBy(target.options).map((file) => file.assetId)),
    ]),
  ],
});

/** The social accounts and files the post names that the workspace does not have, or that are not ready. */
export const unknownIn = (content: Content, targets: ReadonlyArray<Destination>, facts: Facts) => {
  const named = namedBy(content, targets);
  return {
    socialAccountIds: named.socialAccountIds.filter(
      (id) => !facts.socialAccounts.some((socialAccount) => socialAccount.socialAccountId === id),
    ),
    assetIds: named.assetIds.filter((id) => !facts.files.some((file) => file.assetId === id)),
  };
};

/**
 * What a draft must hold: overrides for its social accounts only. The platforms'
 * rules wait until it gets its time, so a draft can be longer than they
 * take, or lack options they need, while someone works on it.
 */
export const draftViolations = (
  content: Content,
  targets: ReadonlyArray<Destination>,
): ReadonlyArray<Violation> =>
  overriddenSocialAccounts(content)
    .filter(
      (socialAccountId) => !targets.some((target) => target.socialAccountId === socialAccountId),
    )
    .map((socialAccountId) => ({ _tag: "overrideWithoutSocialAccount" as const, socialAccountId }));

const atMost = (
  tag: "tooManyHashtags" | "tooManyLinks" | "tooManyMedia" | "tooManyMentions" | "tooManyVideos",
  on: On,
  count: number,
  maximum: number | undefined,
): ReadonlyArray<Violation> =>
  maximum !== undefined && count > maximum ? [{ _tag: tag, ...on, count, maximum }] : [];

/**
 * What the platform refuses in one part's text and count of files, by the
 * rules in force (a story sends no text, and checks none).
 */
const textViolations = (
  part: Sent,
  on: On,
  options: TargetOptions | undefined,
  rules: PlatformRules,
): ReadonlyArray<Violation> => {
  const media = part.media.length;
  if (part.text.trim() === "" && media === 0) return [{ _tag: "empty", ...on }];
  const text = rules.sendsText === false ? "" : part.text;
  const counted = countedText(text, options);
  const forbidden = (rules.forbiddenCharacters ?? []).filter((character) =>
    text.includes(character),
  );
  return [
    ...textLimitsOf(rules, media > 0).flatMap(({ maximum, unit }): ReadonlyArray<Violation> => {
      const length = measureText(counted, unit);
      return length > maximum ? [{ _tag: "textTooLong", ...on, length, maximum, unit }] : [];
    }),
    ...(forbidden.length > 0
      ? [{ _tag: "forbiddenCharacters" as const, ...on, characters: forbidden }]
      : []),
    ...atMost("tooManyMedia", on, media, rules.maxMedia),
    ...(rules.mediaRequired && media === 0 ? [{ _tag: "mediaRequired" as const, ...on }] : []),
    ...atMost("tooManyHashtags", on, countHashtags(text), rules.maxHashtags),
    ...atMost("tooManyMentions", on, countMentions(text), rules.maxMentions),
    ...atMost("tooManyLinks", on, countLinks(text), rules.maxLinks),
  ];
};

const filesOf = (
  media: ReadonlyArray<MediaAssetId>,
  files: ReadonlyArray<KnownFile>,
): ReadonlyArray<KnownFile> =>
  media.flatMap((assetId) => files.filter((file) => file.assetId === assetId));

// What the platform refuses about one file, with the alt text it has.
const fileViolations = (
  rules: NonNullable<PlatformRules["media"]>,
  on: On,
  file: KnownFile,
  altText: string,
): ReadonlyArray<Violation> => {
  const onFile = { ...on, assetId: file.assetId };
  const limits: FormatLimits | undefined = rules.formats[file.type];
  if (limits === undefined)
    return [{ _tag: "mediaTypeUnsupported", ...onFile, contentType: file.type }];
  const altLength = measureText(altText, "codePoints");
  const { width, height, durationMs } = file;
  const sized = width !== null && height !== null ? { width, height } : undefined;
  const ratio = sized === undefined ? 0 : sized.width / sized.height;
  return [
    ...(limits.maxByteSize !== undefined && file.byteSize > limits.maxByteSize
      ? [
          {
            _tag: "mediaTooLarge" as const,
            ...onFile,
            byteSize: file.byteSize,
            maximum: limits.maxByteSize,
          },
        ]
      : []),
    ...(limits.minByteSize !== undefined && file.byteSize < limits.minByteSize
      ? [
          {
            _tag: "mediaTooSmall" as const,
            ...onFile,
            byteSize: file.byteSize,
            minimum: limits.minByteSize,
          },
        ]
      : []),
    ...(durationMs !== null &&
    limits.maxDurationMs !== undefined &&
    durationMs > limits.maxDurationMs
      ? [{ _tag: "videoTooLong" as const, ...onFile, durationMs, maximumMs: limits.maxDurationMs }]
      : []),
    ...(durationMs !== null &&
    limits.minDurationMs !== undefined &&
    durationMs < limits.minDurationMs
      ? [{ _tag: "videoTooShort" as const, ...onFile, durationMs, minimumMs: limits.minDurationMs }]
      : []),
    ...(sized !== undefined &&
    limits.maxSideSum !== undefined &&
    sized.width + sized.height > limits.maxSideSum
      ? [{ _tag: "sideSumTooLarge" as const, ...onFile, ...sized, maximum: limits.maxSideSum }]
      : []),
    ...(sized !== undefined &&
    limits.sideRange !== undefined &&
    [sized.width, sized.height].some(
      (side) => side < (limits.sideRange?.minimum ?? 0) || side > (limits.sideRange?.maximum ?? 0),
    )
      ? [
          {
            _tag: "sideOutOfRange" as const,
            ...onFile,
            ...sized,
            maximum: limits.sideRange.maximum,
            minimum: limits.sideRange.minimum,
          },
        ]
      : []),
    ...(sized !== undefined &&
    limits.maxPixels !== undefined &&
    sized.width * sized.height > limits.maxPixels
      ? [{ _tag: "tooManyPixels" as const, ...onFile, ...sized, maximum: limits.maxPixels }]
      : []),
    ...(sized !== undefined &&
    limits.aspectRatio !== undefined &&
    (ratio < limits.aspectRatio.minimum || ratio > limits.aspectRatio.maximum)
      ? [
          {
            _tag: "aspectRatioUnsupported" as const,
            ...onFile,
            ...sized,
            maximum: limits.aspectRatio.maximum,
            minimum: limits.aspectRatio.minimum,
          },
        ]
      : []),
    ...(rules.maxAltTextLength !== undefined && altLength > rules.maxAltTextLength
      ? [
          {
            _tag: "altTextTooLong" as const,
            ...onFile,
            length: altLength,
            maximum: rules.maxAltTextLength,
          },
        ]
      : []),
  ];
};

/**
 * What the platform refuses in one part's files: each file's type, size,
 * duration, dimensions and alt text, a file that goes alone in company,
 * their weight together, how many videos, and images with videos.
 */
const mediaViolations = (
  part: Sent,
  on: On,
  platform: PlatformName,
  options: TargetOptions | undefined,
  files: ReadonlyArray<KnownFile>,
): ReadonlyArray<Violation> => {
  const inForce = rulesFor(platform, options);
  const rules = inForce.media;
  const shown = filesOf(part.media, files);
  // A platform whose media rules are not known may take images and videos
  // Peal cannot check; a document goes only where the rules say so.
  if (rules === undefined) {
    return shown
      .filter((file) => kindOf(file.type) === "document")
      .map((file) => ({
        _tag: "mediaTypeUnsupported" as const,
        ...on,
        assetId: file.assetId,
        contentType: file.type,
      }));
  }
  const videos = shown.filter((file) => kindOf(file.type) === "video").length;
  const fewest = Math.min(
    ...shown.map((file) => rules.formats[file.type]?.maxMediaWith ?? Number.POSITIVE_INFINITY),
  );
  const tooMany =
    shown.length > fewest &&
    (inForce.maxMedia === undefined || part.media.length <= inForce.maxMedia);
  const total = shown.reduce((sum, file) => sum + file.byteSize, 0);
  return [
    ...shown.flatMap((file) =>
      fileViolations(
        rules,
        on,
        file,
        part.altTexts.find((alt) => alt.assetId === file.assetId)?.text ?? "",
      ),
    ),
    ...(tooMany
      ? [{ _tag: "tooManyMedia" as const, ...on, count: shown.length, maximum: fewest }]
      : []),
    ...(rules.maxTotalByteSize !== undefined && total > rules.maxTotalByteSize
      ? [{ _tag: "mediaTotalTooLarge" as const, ...on, maximum: rules.maxTotalByteSize, total }]
      : []),
    ...atMost("tooManyVideos", on, videos, rules.maxVideos),
    ...(!rules.mixesKinds && videos > 0 && videos < shown.length
      ? [{ _tag: "mixedMedia" as const, ...on }]
      : []),
  ];
};

/**
 * What the platform refuses in the poll, which goes with the first part: a
 * poll where Peal sends none there, its count of choices, each choice's
 * length, a choice said twice, how long it stays open, several picks, and
 * a file beside it.
 */
const pollViolations = (
  content: Content,
  first: Sent,
  on: On,
  platform: PlatformName,
  options: TargetOptions | undefined,
): ReadonlyArray<Violation> => {
  const poll = content.poll;
  if (poll === undefined) return [];
  const rules = rulesFor(platform, options).poll;
  if (rules === undefined) return [{ _tag: "pollNotSupported", ...on }];
  const count = poll.choices.length;
  const { choiceLimit, duration } = rules;
  return [
    ...(count < rules.minChoices || count > rules.maxChoices
      ? [
          {
            _tag: "pollChoiceCount" as const,
            ...on,
            count,
            maximum: rules.maxChoices,
            minimum: rules.minChoices,
          },
        ]
      : []),
    ...poll.choices.flatMap((choice, index): ReadonlyArray<Violation> => {
      const length = measureText(choice.trim(), choiceLimit.unit);
      return length === 0 || length > choiceLimit.maximum
        ? [
            {
              _tag: "pollChoiceLength",
              ...on,
              choice: index + 1,
              length,
              maximum: choiceLimit.maximum,
              unit: choiceLimit.unit,
            },
          ]
        : [];
    }),
    ...poll.choices.flatMap((choice, index): ReadonlyArray<Violation> =>
      choice.trim() !== "" &&
      poll.choices.slice(0, index).some((before) => before.trim() === choice.trim())
        ? [{ _tag: "pollChoiceRepeated", ...on, choice: index + 1 }]
        : [],
    ),
    ...(duration._tag === "range" &&
    (poll.durationMinutes < duration.minimumMinutes ||
      poll.durationMinutes > duration.maximumMinutes)
      ? [
          {
            _tag: "pollDurationOutOfRange" as const,
            ...on,
            durationMinutes: poll.durationMinutes,
            maximumMinutes: duration.maximumMinutes,
            minimumMinutes: duration.minimumMinutes,
          },
        ]
      : []),
    ...(poll.multipleChoice && !rules.multipleChoice
      ? [{ _tag: "pollMultipleChoice" as const, ...on }]
      : []),
    ...(first.media.length > 0 ? [{ _tag: "pollWithMedia" as const, ...on }] : []),
  ];
};

/**
 * The parts a platform takes after the first, by the way in the social account
 * came: a LinkedIn profile takes none (only a company page comments).
 */
export const followUpsThrough = (
  platform: PlatformName,
  login: Login | null,
  options: TargetOptions | undefined,
): FollowUpRules | undefined =>
  platform === "linkedin" && login !== "linkedinPage"
    ? undefined
    : rulesFor(platform, options).followUps;

/**
 * What the platform refuses in the parts after the first: more than it
 * takes, comments where a video made for kids takes none, then in each
 * part what it refuses in a post (in a thread) or in a comment.
 */
const partViolations = (
  parts: ReadonlyArray<Sent>,
  on: On,
  socialAccount: KnownSocialAccount,
  options: TargetOptions | undefined,
  files: ReadonlyArray<KnownFile>,
): ReadonlyArray<Violation> => {
  const followUps = followUpsThrough(socialAccount.platform, socialAccount.login, options);
  const after = parts.slice(1);
  if (after.length === 0) return [];
  const taken = followUps?.maximum ?? 0;
  if (after.length > taken)
    return [{ _tag: "tooManyParts", ...on, count: parts.length, maximum: taken + 1 }];
  // YouTube turns comments off on a video made for kids: its first comment
  // would fail once the video is live.
  if (
    followUps?.kind === "comment" &&
    options?.platform === "youtube" &&
    options.madeForKids === true
  ) {
    return [{ _tag: "commentsTurnedOff", ...on, field: "madeForKids", part: 1 }];
  }
  const rules = partRulesFor(socialAccount.platform, options);
  return after.flatMap((part) => [
    ...textViolations(part, at(on, part.index), options, rules),
    ...(followUps?.kind === "comment"
      ? []
      : mediaViolations(part, at(on, part.index), socialAccount.platform, options, files)),
  ]);
};

const optionViolation = (on: On, problem: OptionProblem): Violation => {
  switch (problem._tag) {
    case "missing":
      return { _tag: "optionMissing", ...on, field: problem.field };
    case "invalid":
      return { _tag: "optionInvalid", ...on, field: problem.field };
    case "tooLong":
      return {
        _tag: "optionTooLong",
        ...on,
        field: problem.field,
        length: problem.length,
        maximum: problem.maximum,
      };
  }
};

// Whether a frame `offset` milliseconds in lies within the video, when its length is known.
const withinVideo = (offset: number | undefined, file: KnownFile): boolean =>
  offset === undefined || file.durationMs === null || offset < file.durationMs;

const setAmong = <T extends TargetOptions>(
  options: T,
  fields: ReadonlyArray<keyof T & string>,
): ReadonlyArray<string> => fields.filter((field) => options[field] !== undefined);

/**
 * What the platform refuses in the options given the first part's files,
 * which the options alone cannot say: Threads' link attachment on a post
 * with files, TikTok's cover frame and photo settings, an Instagram reel's
 * settings, a Facebook video's title, and the type and size of a file an
 * option names.
 */
const mediaOptionViolations = (
  first: Sent,
  on: On,
  options: TargetOptions | undefined,
  files: ReadonlyArray<KnownFile>,
): ReadonlyArray<Violation> => {
  if (options === undefined) return [];
  const shown = filesOf(first.media, files);
  const refused = (): ReadonlyArray<string> => {
    switch (options.platform) {
      case "threads":
        return options.linkAttachment !== undefined && first.media.length > 0
          ? ["linkAttachment"]
          : [];
      case "tiktok": {
        const [head] = shown;
        if (head === undefined) return [];
        const video = shown.find((file) => kindOf(file.type) === "video");
        if (video !== undefined) {
          return [
            ...(options.autoAddMusic === true ? ["autoAddMusic"] : []),
            ...setAmong(options, ["photoCoverIndex", "photoTitle"]),
            ...(withinVideo(options.videoCoverTimestampMs, video) ? [] : ["videoCoverTimestampMs"]),
          ];
        }
        return [
          ...(options.photoCoverIndex !== undefined && options.photoCoverIndex >= shown.length
            ? ["photoCoverIndex"]
            : []),
          ...setAmong(options, ["videoCoverTimestampMs"]),
        ];
      }
      case "instagram": {
        if (options.format === "story") return [];
        const [only] = shown;
        const reel =
          first.media.length === 1 && only !== undefined && kindOf(only.type) === "video";
        if (!reel) return setAmong(options, instagramReelFields);
        return withinVideo(options.thumbOffsetMs, only) ? [] : ["thumbOffsetMs"];
      }
      case "facebook":
        return options.videoTitle !== undefined &&
          options.format !== "story" &&
          !shown.some((file) => kindOf(file.type) === "video")
          ? ["videoTitle"]
          : [];
      default:
        return [];
    }
  };
  const named = filesNamedBy(options).flatMap((wanted) => {
    const file = files.find((each) => each.assetId === wanted.assetId);
    return file === undefined ||
      (wanted.types.includes(file.type) && file.byteSize <= wanted.maxByteSize)
      ? []
      : [wanted.field];
  });
  return [...new Set([...refused(), ...named])]
    .toSorted()
    .map((field) => ({ _tag: "optionInvalid" as const, ...on, field }));
};

/**
 * What one platform refuses about one media file (with optional post format
 * such as `"story"` or `"reel"` and optional alt text), without needing a
 * social account or saved post. Used by pre-flight media validation.
 */
export const validateMediaFile = (
  platform: PlatformName,
  file: KnownFile,
  options?: { readonly format?: "feed" | "story" | "reel"; readonly altText?: string },
): ReadonlyArray<Violation> => {
  let targetOptions: TargetOptions | undefined;
  if (platform === "instagram" && options?.format === "story") {
    targetOptions = { platform: "instagram", format: "story" };
  } else if (
    platform === "facebook" &&
    (options?.format === "story" || options?.format === "reel")
  ) {
    targetOptions = { platform: "facebook", format: options.format };
  }
  const rules = rulesFor(platform, targetOptions).media;
  const on: On = { socialAccountId: "validation" as SocialAccountId, platform };
  if (rules === undefined) {
    return kindOf(file.type) === "document"
      ? [{ _tag: "mediaTypeUnsupported", ...on, assetId: file.assetId, contentType: file.type }]
      : [];
  }
  return fileViolations(rules, on, file, options?.altText ?? "");
};

/**
 * What the social accounts' platforms would refuse in the post, social account by
 * social account, on what each receives: the first part's text and files, its
 * poll, the parts after it, then the options it has there (another
 * platform's, those it needs and lacks or refuses, those its files rule
 * out, those a company page refuses). Empty when every platform takes it.
 * A social account `facts` does not know is `unknownIn`'s to refuse.
 */
export const violationsOf = (
  content: Content,
  targets: ReadonlyArray<Destination>,
  facts: Facts,
): ReadonlyArray<Violation> => [
  ...draftViolations(content, targets),
  ...targets.flatMap((target) => {
    const socialAccount = facts.socialAccounts.find(
      (each) => each.socialAccountId === target.socialAccountId,
    );
    if (socialAccount === undefined) return [];
    const on: On = { socialAccountId: target.socialAccountId, platform: socialAccount.platform };
    const options = target.options;
    const parts = partsOn(content, target.socialAccountId);
    const [first] = parts;
    if (first === undefined) return [];
    const mismatched =
      options !== undefined && options.platform !== socialAccount.platform
        ? [{ _tag: "optionsForOtherPlatform" as const, ...on, optionsPlatform: options.platform }]
        : [];
    // Options of another platform are refused as such, and checked no further.
    const own = mismatched.length > 0 ? undefined : options;
    return [
      ...textViolations(first, on, own, rulesFor(socialAccount.platform, own)),
      ...mediaViolations(first, on, socialAccount.platform, own, facts.files),
      ...pollViolations(content, first, on, socialAccount.platform, own),
      ...partViolations(parts, on, socialAccount, own, facts.files),
      ...(mismatched.length > 0
        ? mismatched
        : optionProblems(socialAccount.platform, own).map((problem) =>
            optionViolation(on, problem),
          )),
      ...mediaOptionViolations(first, on, own, facts.files),
      ...(socialAccount.login === "linkedinPage"
        ? pageProblems(own).map((problem) => optionViolation(on, problem))
        : []),
    ];
  }),
];
