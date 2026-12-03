import { partsOn } from "peal-domain-publishing/Post/Content";
import type { Content } from "peal-domain-publishing/Post/Content";
import type { Target } from "peal-domain-publishing/Post/Target";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";
import { partRulesFor, rulesFor } from "peal-domain-publishing/Rules/PostText";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { fitOn } from "#posts/character-count.ts";
import type { TextCount } from "#posts/character-count.ts";
import type { Platform } from "#posts/shapes.ts";

export interface Draft {
  readonly content: Content;
  readonly targets: readonly Pick<Target, "options" | "socialAccountId" | "targetId">[];
}

/** One part after the first, as a channel receives it. */
export interface PartPreview {
  /** Its place in the post, from 1 for the first after the post. */
  readonly part: number;
  readonly text: string;
  readonly textCounts: readonly TextCount[];
}

/**
 * What one channel receives: the text, as the model sends it (its own
 * there, or the post's), its counts, whether its format sends no text,
 * whether the model's check refuses it, and its parts.
 */
export interface ChannelPreview {
  readonly channelId: string;
  readonly platform: Platform;
  readonly text: string;
  readonly textNotSent: boolean;
  readonly textCounts: readonly TextCount[];
  readonly refused: boolean;
  readonly parts: readonly PartPreview[];
}

/** What the previews hold of the check's answer: a channel each. */
export interface PreviewAnswer {
  readonly channels: readonly ChannelPreview[];
}

/**
 * What each channel of the draft receives, read from the draft itself
 * (the model sends each part's text as written, its own text where a
 * channel has one), with the channels the model's check (`Validation`)
 * refuses marked. A channel the roster no longer names is left out.
 */
export const previewAnswerOf = (
  draft: Draft,
  platformOf: (channelId: string) => Platform | undefined,
  verdict: Pick<Verdict, "violations">,
): PreviewAnswer => ({
  channels: draft.targets.flatMap((target) => {
    const platform = platformOf(target.socialAccountId);

    if (platform === undefined) {
      return [];
    }

    const [first, ...rest] = partsOn(draft.content, target.socialAccountId);

    const fit = fitOn(
      platform,
      first?.text ?? "",
      first?.media.length ?? 0,
      target.options,
      rulesFor(platform, target.options),
    );

    return [
      {
        channelId: target.socialAccountId,
        parts: rest.map((part) => ({
          part: part.index,
          text: part.text,
          textCounts: fitOn(
            platform,
            part.text,
            part.media.length,
            target.options,
            partRulesFor(platform, target.options),
          ).counts,
        })),
        platform,
        refused: verdict.violations.some(
          (violation) => violation.socialAccountId === SocialAccountId.make(target.socialAccountId),
        ),
        text: first?.text ?? "",
        textCounts: fit.counts,
        textNotSent: fit.textNotSent === true,
      },
    ];
  }),
});

/**
 * The composer's previews: the last answer shown, none before the first,
 * and whether a newer one is being asked (`loading`, the last one dimmed),
 * failed, or shown. `latest` numbers the last request sent.
 */
export interface PreviewState<A> {
  /** The post last asked about, as its request's key; none before. */
  readonly asked: string | null;
  readonly latest: number;
  readonly shown: A | null;
  readonly status: "failed" | "forbidden" | "idle" | "loading" | "shown";
}

/** What happened to a request of the previews, by its number. */
export type PreviewEvent<A> =
  | { readonly _tag: "asked"; readonly key: string; readonly request: number }
  | { readonly _tag: "answered"; readonly request: number; readonly value: A }
  | {
      readonly _tag: "failed";
      /** The member may not read what a check needs: no preview, then. */
      readonly forbidden: boolean;
      readonly request: number;
    };

/** Nothing asked yet. */
export const noPreview = <A>(): PreviewState<A> => ({
  asked: null,
  latest: 0,
  shown: null,
  status: "idle",
});

/**
 * The previews after an event: the latest request wins, and an answer or a
 * failure of an older one, which may arrive after it, changes nothing.
 */
export const previewed = <A>(state: PreviewState<A>, event: PreviewEvent<A>): PreviewState<A> => {
  if (event._tag === "asked") {
    return {
      ...state,
      asked: event.key,
      latest: event.request,
      status: "loading",
    };
  }

  if (event.request !== state.latest) {
    return state;
  }

  return event._tag === "answered"
    ? { ...state, shown: event.value, status: "shown" }
    : { ...state, status: event.forbidden ? "forbidden" : "failed" };
};

/**
 * The previews as shown while the post is `key`: dimmed, as loading, from
 * the moment it differs from the post last asked about, before the pause
 * after the last change ends.
 */
export const previewOf = <A>(state: PreviewState<A>, key: string | undefined): PreviewState<A> =>
  key !== undefined && key !== state.asked && state.status !== "forbidden"
    ? { ...state, status: "loading" }
    : state;

/**
 * Whether to ask about the post `key` names: once it differs from the one
 * last asked about, and never again once the member was refused, which no
 * change to the post would alter.
 */
export const shouldAsk = <A>(state: PreviewState<A>, key: string | undefined): boolean =>
  key !== undefined && key !== state.asked && state.status !== "forbidden";
