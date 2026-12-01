import { Schema } from "effect";
import type { DateTime } from "effect";
import type { Approvals } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import type { Content, Part, Poll } from "peal-domain-publishing/Post/Content";
import type { Origin } from "peal-domain-publishing/Post/Origin";
import type { Written } from "peal-domain-publishing/Post/PostState";
import type {
  FailureReason,
  Target,
  UnconfirmedReason,
} from "peal-domain-publishing/Post/Target";
import { queueOfSlot } from "peal-domain-publishing/Queue/Slot.id";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import type { Channel } from "#channels/accounts.ts";
import { statusOf } from "#publishing/standing.ts";
import type { Status } from "#publishing/standing.ts";

// The shapes the composer and a post's page work on, by the names the
// screens have always used, read from the publishing model. The model
// keeps a post as parts (`Content.parts`), the first the post itself; the
// screens edit it as a text, its media, its texts of their own on some
// channels, the parts that follow and a poll (`PostContent`), and the
// two turn into each other without loss (`postContentOf`,
// `contentOfPost`): alt texts ride with the files they describe.

/** A platform a post goes out on. */
export type Platform = PlatformName;

/** A permission of a member's role, `<thing>:<action>`. */
export type Permission = string;

/**
 * A channel a post may go to: one of the workspace's social accounts, on
 * a platform posts go out on (a website takes articles instead).
 */
export type SocialChannel = Omit<Channel, "platform"> & {
  readonly platform: Platform;
};

const isPlatform = Schema.is(PlatformName);

/** The workspace's channels posts go out on, in the roster's order. */
export const socialChannelsOf = (
  channels: readonly Channel[]
): readonly SocialChannel[] =>
  channels.flatMap((channel) =>
    isPlatform(channel.platform)
      ? [{ ...channel, platform: channel.platform }]
      : []
  );

export type { Media } from "#media/media.ts";

export type { Poll } from "peal-domain-publishing/Post/Content";

export type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";

/** What a library file is: an image, a video, a document. */
export type { Kind as MediaKind } from "peal-domain-media/Asset/Format";

/** Which of a workspace's posts wait for an approval. */
export type ApprovalPolicy = typeof Approvals.Type;

/** An image or a video of the library shown with a part, and its description. */
export interface MediaAttachment {
  readonly mediaId: string;
  /** Empty when it has none. */
  readonly altText: string;
}

/**
 * What a part has instead on one channel: its text there, and, when
 * `media` is given, the files it shows there instead of the part's.
 */
export interface TextOverride {
  readonly channelId: string;
  readonly text: string;
  readonly media?: readonly MediaAttachment[];
}

/** A part after the first: a thread's next post, or a first comment. */
export interface PostPart {
  readonly delaySeconds: number;
  readonly media: readonly MediaAttachment[];
  readonly overrides: readonly TextOverride[];
  readonly text: string;
}

/** What a post says, as the composer edits it. */
export interface PostContent {
  readonly text: string;
  readonly media: readonly MediaAttachment[];
  readonly overrides: readonly TextOverride[];
  readonly followUps?: readonly PostPart[];
  readonly poll?: Poll | null;
}

/** The options a post has on one channel. */
export interface ChannelOptions {
  readonly channelId: string;
  readonly options: TargetOptions;
}

/** A post's status by the catalogues' words. */
export type PostStatus = Status;

/** When a post goes out, and the zone it was chosen in. */
export interface PostSchedule {
  readonly at: DateTime.Utc;
  readonly timeZone: string;
}

/** A target's status by the catalogues' words. */
export type PostTargetStatus =
  | "pending"
  | "publishing"
  | "published"
  | "failed"
  | "unconfirmed"
  | "cancelled";

/** A post on one channel, as its page shows it. */
export interface PostTarget {
  readonly id: string;
  readonly channelId: string;
  readonly status: PostTargetStatus;
  /** Taken off the post before it went out. */
  readonly dropped: boolean;
  readonly options: TargetOptions | null;
  /** Why it failed, by the catalogues' words (`reasonWordOf`). */
  readonly failureReason: string | null;
  readonly unconfirmedReason: UnconfirmedReason | null;
  readonly permalink: string | null;
  readonly publishedAt: DateTime.Utc | null;
  readonly removedAt: DateTime.Utc | null;
  readonly editedAt: DateTime.Utc | null;
  readonly keptPrivate: boolean;
  readonly thumbnailNotSet: boolean;
  readonly partsLeftOut: boolean;
  /** How many times it was sent: 1, and one more for each retry. */
  readonly round: number;
  /** The parts it has there, and those that are live. */
  readonly parts: {
    readonly count: number;
    readonly live: Target["liveParts"];
  };
  /** The model's own, for what the shapes above leave out. */
  readonly target: Target;
}

/** A post as the composer and its page read it. */
export interface Post {
  readonly id: string;
  readonly authorId: string | null;
  readonly status: PostStatus;
  readonly schedule: PostSchedule | null;
  /** The queue whose slot holds it; null for a time chosen by hand. */
  readonly queueId: string | null;
  /** How it ended, once it finished. */
  readonly outcome:
    | "published"
    | "partiallyPublished"
    | "unconfirmed"
    | "failed"
    | "cancelled"
    | null;
  readonly content: PostContent;
  readonly targets: readonly PostTarget[];
  /** Whether its links go out shortened, through the short links model. */
  readonly shortenLinks: boolean;
  /** How it was written, and how and by whom it was last given its time: the model's `Origin`. */
  readonly origin: PostOrigin;
  /** The model's own, for what the shapes above leave out. */
  readonly written: Written;
}

/** How a post was written and scheduled; none known on a post from before it was kept. */
export interface PostOrigin {
  readonly createdVia: Origin | null;
  readonly scheduledBy: string | null;
  readonly scheduledVia: Origin | null;
}

const attachmentsOf = (
  media: readonly string[],
  altTexts: Part["altTexts"]
): readonly MediaAttachment[] =>
  media.map((mediaId) => ({
    altText: altTexts?.find(({ assetId }) => assetId === mediaId)?.text ?? "",
    mediaId,
  }));

const overridesOf = (part: Part): readonly TextOverride[] =>
  (part.overrides ?? []).map((override) =>
    override.media === undefined
      ? { channelId: override.socialAccountId, text: override.text }
      : {
          channelId: override.socialAccountId,
          media: attachmentsOf(override.media, part.altTexts),
          text: override.text,
        }
  );

/** What a post the model holds says, as the composer edits it. */
export const postContentOf = (content: Content): PostContent => {
  const [first, ...rest] = content.parts;

  return {
    followUps: rest.map((part) => ({
      delaySeconds: part.delaySeconds,
      media: attachmentsOf(part.media, part.altTexts),
      overrides: overridesOf(part),
      text: part.text,
    })),
    media: attachmentsOf(first?.media ?? [], first?.altTexts),
    overrides: first === undefined ? [] : overridesOf(first),
    poll: content.poll ?? null,
    text: first?.text ?? "",
  };
};

// The descriptions of a part's files and of its overrides' own, each once.
const altTextsOf = (
  media: readonly MediaAttachment[],
  overrides: readonly TextOverride[]
): Part["altTexts"] => {
  const described = new Map<string, string>();

  for (const attachment of [
    ...media,
    ...overrides.flatMap((override) => override.media ?? []),
  ]) {
    if (attachment.altText !== "" && !described.has(attachment.mediaId)) {
      described.set(attachment.mediaId, attachment.altText);
    }
  }

  return [...described].map(([assetId, text]) => ({
    assetId: MediaAssetId.make(assetId),
    text,
  }));
};

// What a channel has instead in a part, as the model keeps it: its files
// only when it has its own.
const overrideOf = (override: TextOverride) => {
  const own = {
    socialAccountId: SocialAccountId.make(override.channelId),
    text: override.text,
  };

  return override.media === undefined
    ? own
    : {
        ...own,
        media: override.media.map(({ mediaId }) => MediaAssetId.make(mediaId)),
      };
};

const partOf = (
  text: string,
  media: readonly MediaAttachment[],
  overrides: readonly TextOverride[],
  delaySeconds: number
): Part => {
  const altTexts = altTextsOf(media, overrides) ?? [];

  const part: Part = {
    delaySeconds,
    media: media.map(({ mediaId }) => MediaAssetId.make(mediaId)),
    text,
  };

  const overridden: Part =
    overrides.length === 0
      ? part
      : { ...part, overrides: overrides.map(overrideOf) };

  // A part keeps alt texts only when one of its files has some.
  return altTexts.length === 0 ? overridden : { ...overridden, altTexts };
};

/** The composer's content as the model keeps it, part by part. */
export const contentOfPost = (content: PostContent): Content => {
  const parts = {
    parts: [
      partOf(content.text, content.media, content.overrides, 0),
      ...(content.followUps ?? []).map((part) =>
        partOf(part.text, part.media, part.overrides, part.delaySeconds)
      ),
    ],
  };

  // A post asks a poll only when it has one.
  return content.poll === undefined || content.poll === null
    ? parts
    : { ...parts, poll: content.poll };
};

// The model's words for a failure, where the catalogues kept an older
// one (a channel where the model says a social account).
const reasonWords: ReadonlyMap<string, string> = new Map([
  ["perSocialAccountPricingRequired", "perAccountPricingRequired"],
  ["socialAccountDisabled", "channelDisabled"],
  ["socialAccountDisconnected", "channelDisconnected"],
]);

/** A failure reason of the model's, by the catalogues' words. */
export const reasonWordOf = (reason: FailureReason): string =>
  reasonWords.get(reason) ?? reason;

// A target's status by the catalogues' words, from the model's tag.
const targetStatuses: Readonly<
  Record<Target["status"]["_tag"], PostTargetStatus>
> = {
  Cancelled: "cancelled",
  Failed: "failed",
  Pending: "pending",
  Published: "published",
  Publishing: "publishing",
  Unconfirmed: "unconfirmed",
};

const targetStatusOf = (status: Target["status"]): PostTargetStatus =>
  targetStatuses[status._tag];

/** A target of the model's, as a post's page reads it. */
export const postTargetOf = (target: Target, partCount: number): PostTarget => {
  const { status } = target;
  const published = status._tag === "Published" ? status : null;

  return {
    channelId: target.socialAccountId,
    dropped: status._tag === "Cancelled" && status.dropped === true,
    editedAt: target.editedAt ?? null,
    failureReason:
      status._tag === "Failed" ? reasonWordOf(status.reason) : null,
    id: target.targetId,
    keptPrivate: published?.keptPrivate ?? false,
    options: target.options ?? null,
    parts: { count: partCount, live: target.liveParts },
    partsLeftOut: published?.partsLeftOut ?? false,
    permalink:
      published?.permalink ?? target.liveParts.at(0)?.permalink ?? null,
    publishedAt: published?.publishedAt ?? null,
    removedAt: target.removedAt ?? null,
    round: target.round,
    status: targetStatusOf(status),
    target,
    thumbnailNotSet: published?.thumbnailNotSet ?? false,
    unconfirmedReason: status._tag === "Unconfirmed" ? status.reason : null,
  };
};

/** A post the model holds, as the composer and its page read it. */
export const postOf = (postId: string, written: Written): Post => {
  const { status } = written;

  const schedule = status._tag === "Draft" ? null : (status.schedule ?? null);

  const slot =
    status._tag === "Scheduled" || status._tag === "PendingApproval"
      ? status.slot
      : null;

  return {
    authorId: written.authorId,
    content: postContentOf(written.content),
    id: postId,
    outcome: status._tag === "Finished" ? status.result : null,
    origin: {
      createdVia: written.createdVia ?? null,
      scheduledBy: written.scheduledBy ?? null,
      scheduledVia: written.scheduledVia ?? null,
    },
    queueId: slot === null ? null : queueOfSlot(slot),
    schedule:
      schedule === null
        ? null
        : { at: schedule.at, timeZone: schedule.timeZone },
    shortenLinks: written.shortenLinks === true,
    status: statusOf(status._tag),
    targets: written.targets.map((target) =>
      postTargetOf(target, written.content.parts.length)
    ),
    written,
  };
};
