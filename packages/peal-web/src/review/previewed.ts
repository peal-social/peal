import { partsOn } from "peal-domain-publishing/Post/Content";
import type { Content, Part, Poll } from "peal-domain-publishing/Post/Content";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

// A post as each of its channels will receive it, for its reviewers: the
// text and files each part has there (its own, or the post's), the options
// it has there, and the poll the post asks. Built from what the publishing
// model holds, so what is reviewed is what goes out.

/** An image, a video or a document the post shows. */
export interface PreviewedMedia {
  readonly altText: string;
  readonly kind: "audio" | "document" | "image" | "video" | null;
  readonly mediaId: string;
  /** Where the file is read from; none for a file that cannot be shown. */
  readonly url: string | null;
}

/** A part that follows the post on a channel, as it will receive it. */
export interface PreviewedPart {
  /** The seconds it waits after the part before it went out. */
  readonly delaySeconds: number;
  readonly media: readonly PreviewedMedia[];
  readonly text: string;
}

/** A post on one channel, as the channel will receive it. */
export interface PreviewedChannel {
  readonly channelId: string;
  /** The parts that follow the post there, in order. */
  readonly followUps: readonly PreviewedPart[];
  /** The account's name; none once it was disconnected. */
  readonly handle: string | null;
  /**
   * The files the post shows there instead of its own, when the channel
   * has some of its own; left out where it shows the post's.
   */
  readonly media?: readonly PreviewedMedia[] | undefined;
  /** What the post has there that only its platform knows; none if none. */
  readonly options: TargetOptions | null;
  readonly platform: string | null;
  readonly text: string;
}

/** A post as its reviewers read it. */
export interface PreviewedPost {
  readonly channels: readonly PreviewedChannel[];
  /** The files the first part shows, on every channel without its own. */
  readonly media: readonly PreviewedMedia[];
  readonly poll: Poll | undefined;
}

/** A channel of the workspace, as the review names it. */
export interface KnownChannel {
  readonly id: string;
  readonly name: string;
  readonly platform: string | null;
}

/** What the review knows of a file: where it is read from, and what it is. */
export type MediaFacts = (mediaId: string) => {
  readonly kind: PreviewedMedia["kind"];
  readonly url: string | null;
};

// No member's address of a file yet: every file shows as one that cannot
// be shown, its alt text written out.
const unknownMedia: MediaFacts = () => ({ kind: null, url: null });

const mediaOf = (
  ids: readonly string[],
  part: Part,
  facts: MediaFacts
): readonly PreviewedMedia[] =>
  ids.map((mediaId) => ({
    altText:
      (part.altTexts ?? []).find(({ assetId }) => assetId === mediaId)?.text ??
      "",
    mediaId,
    ...facts(mediaId),
  }));

/**
 * The post on each of its channels: its targets in order, each named from
 * the workspace's channels, or as disconnected when it is no longer one.
 */
export const previewOf = (
  content: Content,
  targets: readonly {
    readonly socialAccountId: string;
    readonly options?: TargetOptions | undefined;
  }[],
  channels: readonly KnownChannel[],
  facts: MediaFacts = unknownMedia
): PreviewedPost => {
  const [first] = content.parts;

  return {
    channels: targets.map((target): PreviewedChannel => {
      const channel = channels.find(({ id }) => id === target.socialAccountId);

      const sent = partsOn(
        content,
        SocialAccountId.make(target.socialAccountId)
      );

      const own = first?.overrides?.find(
        ({ socialAccountId }) => socialAccountId === target.socialAccountId
      )?.media;

      return {
        channelId: target.socialAccountId,
        followUps: sent.slice(1).map((part) => {
          const source = content.parts[part.index];

          return {
            delaySeconds: source?.delaySeconds ?? 0,
            media:
              source === undefined ? [] : mediaOf(part.media, source, facts),
            text: part.text,
          };
        }),
        handle: channel?.name ?? null,
        media:
          own === undefined || first === undefined
            ? undefined
            : mediaOf(own, first, facts),
        options: target.options ?? null,
        platform: channel?.platform ?? target.options?.platform ?? null,
        text: sent[0]?.text ?? "",
      };
    }),
    media: first === undefined ? [] : mediaOf(first.media, first, facts),
    poll: content.poll,
  };
};

/** A social account a visitor reads, as the model's `Visit` names it. */
export interface VisitedAccount {
  readonly socialAccountId: string;
  readonly platform: string | null;
  readonly name: string | null;
  readonly options: TargetOptions | null;
}

/** A target as `previewOf` reads it. */
interface VisitedTarget {
  readonly socialAccountId: string;
  readonly options?: TargetOptions;
}

// The account as a target, its options when it has some.
const visitedTargetOf = (account: VisitedAccount): VisitedTarget =>
  account.options === null
    ? { socialAccountId: account.socialAccountId }
    : { options: account.options, socialAccountId: account.socialAccountId };

/**
 * The post as a review link's visitor reads it: each account it goes to
 * under the name it shows (its place when the model knows none, as for
 * one disconnected since), on its platform, with its options there.
 */
export const visitedPreviewOf = (
  content: Content,
  accounts: readonly VisitedAccount[],
  placeName: (position: number) => string
): PreviewedPost =>
  previewOf(
    content,
    accounts.map(visitedTargetOf),
    accounts.map((account, index) => ({
      id: account.socialAccountId,
      name: account.name ?? placeName(index + 1),
      platform: account.platform,
    }))
  );
