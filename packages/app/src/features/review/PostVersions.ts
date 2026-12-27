import { socialPlatformMeta } from "@peal/ui/app";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Predicate from "effect/Predicate";
import type { Html } from "effect/ui/html";
import type { ReviewPart, ReviewTarget } from "../../state/ReviewContent.ts";
import type { SamplePost } from "../../state/WorkspaceData.ts";

export interface ReviewMediaItem {
  readonly altText?: string | undefined;
  readonly contentType?: string | undefined;
  readonly dimensions?: string | undefined;
  readonly fileName?: string | undefined;
  readonly id: string;
  readonly publicUrl?: string | undefined;
}

const mediaKindLabel = (contentType: string | undefined): "image" | "video" | "other" => {
  const normalized = contentType?.toLowerCase() ?? "";
  if (normalized.startsWith("image/")) {
    return "image";
  }

  if (normalized.startsWith("video/")) {
    return "video";
  }

  return "other";
};

const formatFriendlyMediaType = (contentType: string): string => {
  const normalized = contentType.toLowerCase();
  if (normalized.startsWith("image/")) {
    return "Image";
  }

  if (normalized.startsWith("video/")) {
    return "Video";
  }

  if (normalized === "application/pdf") {
    return "PDF";
  }

  return "File";
};

const formatAttachmentMeta = (resolved: ReviewMediaItem | undefined): string | null => {
  if (resolved === undefined) {
    return null;
  }

  const parts: string[] = [];
  if (resolved.contentType !== undefined && resolved.contentType.length > 0) {
    parts.push(formatFriendlyMediaType(resolved.contentType));
  }
  if (
    resolved.dimensions !== undefined &&
    resolved.dimensions.length > 0 &&
    resolved.dimensions !== "Original"
  ) {
    parts.push(resolved.dimensions);
  }

  return Array.match(parts, { onEmpty: () => null, onNonEmpty: () => parts.join(" · ") });
};

const renderAttachmentVisual = <M>(
  h: Html.H<M>,
  resolved: ReviewMediaItem | undefined,
  alt: string,
) => {
  const publicUrl = resolved?.publicUrl;
  if (publicUrl === undefined || publicUrl.length === 0) {
    return false;
  }

  const kind = mediaKindLabel(resolved?.contentType);
  if (kind === "image") {
    return h.img
      .attrs({
        alt,
        loading: "lazy",
        src: publicUrl,
      })
      .class("max-h-64 w-full bg-gray-100 object-contain dark:bg-obsidian-950");
  }

  if (kind === "video") {
    return h.video
      .attrs({
        controls: "",
        playsinline: "",
        preload: "metadata",
        src: publicUrl,
      })
      .class("max-h-64 w-full bg-black object-contain");
  }

  return h.a
    .attrs({ href: publicUrl, rel: "noopener noreferrer", target: "_blank" })
    .class("block px-3 pt-2 text-xs font-medium text-[#415eee] underline-offset-2 hover:underline")
    .children("Open file");
};

export const renderMediaAttachment = <M>(
  h: Html.H<M>,
  {
    key,
    mediaId,
    ownAltText,
    resolved,
  }: {
    readonly key: string;
    readonly mediaId: string;
    readonly ownAltText?: string | undefined;
    readonly resolved: ReviewMediaItem | undefined;
  },
) => {
  const title = resolved?.fileName ?? mediaId;
  const altText = ownAltText?.trim() || resolved?.altText;
  const alt = altText ?? title;
  const metaText = formatAttachmentMeta(resolved);
  const showAltSubtitle = altText !== undefined && altText.length > 0 && altText !== title;

  return h.div
    .key(key)
    .class(
      "overflow-hidden rounded-xl border border-gray-200 bg-gray-50/80 dark:border-obsidian-700 dark:bg-obsidian-950/60",
    )
    .children(
      renderAttachmentVisual(h, resolved, alt),
      h.div
        .class("flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 text-xs")
        .children(
          h.div
            .class("min-w-0")
            .children(
              h.p
                .class("truncate font-medium text-gray-800 dark:text-obsidian-100")
                .children(title),
              showAltSubtitle &&
                h.p
                  .class("break-words text-[11px] text-gray-500 dark:text-obsidian-400")
                  .children(alt),
            ),
          metaText !== null &&
            h.span
              .class(
                "shrink-0 font-mono text-[11px] tabular-nums text-gray-500 dark:text-obsidian-400",
              )
              .children(metaText),
        ),
    );
};

const isBlankPart = (part: ReviewPart): boolean =>
  part.text.trim().length === 0 && part.mediaIds.length === 0;

const sameAltText = (left: ReviewPart, right: ReviewPart): boolean =>
  left.mediaIds.every(
    (id) =>
      (left.altTextByMediaId?.[id]?.trim() ?? "") === (right.altTextByMediaId?.[id]?.trim() ?? ""),
  );

const isSamePart = (left: ReviewPart, right: ReviewPart | undefined): boolean =>
  right !== undefined &&
  left.text.trim() === right.text.trim() &&
  sameAltText(left, right) &&
  left.mediaIds.length === right.mediaIds.length &&
  left.mediaIds.every((id, index) => id === right.mediaIds[index]);

/** Rebuilds the X thread for posts that only carry the composer's two override fields. */
const composerXParts = (post: SamplePost, shared: readonly ReviewPart[]): readonly ReviewPart[] => {
  const followUp = post.xThreadFollowUpOverride?.trim() ?? "";
  const replies =
    followUp.length > 0
      ? [{ mediaIds: shared[1]?.mediaIds ?? [], text: followUp }, ...shared.slice(2)]
      : shared.slice(1);

  return [
    {
      mediaIds: shared[0]?.mediaIds ?? [],
      text: post.xOverrideText.trim() || (shared[0]?.text ?? post.text),
    },
    ...(post.xReplyRemoved === true ? [] : replies),
  ];
};

const omittedPartsLabel = (
  network: string,
  { omittedCount, ownPartCount }: { readonly omittedCount: number; readonly ownPartCount: number },
): string => {
  if (ownPartCount === 0) {
    return `Post content omitted on ${network}`;
  }
  if (omittedCount === 1) {
    return `Self-reply omitted on ${network}`;
  }

  return `${String(omittedCount)} self-replies omitted on ${network}`;
};

const visibleParts = (parts: readonly ReviewPart[]): readonly ReviewPart[] =>
  parts.filter((part) => !isBlankPart(part));

const isSameVersion = (left: readonly ReviewPart[], right: readonly ReviewPart[]): boolean =>
  left.length === right.length && left.every((part, index) => isSamePart(part, right[index]));

/** One account as a reviewer knows it, such as `LinkedIn · @acme`. */
export const reviewTargetLabel = (
  target: Pick<ReviewTarget, "accountId" | "accountLabel" | "platform">,
): string => {
  const network = socialPlatformMeta[target.platform].label;
  const account = target.accountLabel ?? target.accountId;

  return account.length > 0 ? `${network} · ${account}` : network;
};

interface OwnVersion {
  readonly parts: readonly ReviewPart[];
  readonly targets: readonly ReviewTarget[];
}

interface PostVersions {
  readonly own: readonly OwnVersion[];
  readonly sharedTargets: readonly ReviewTarget[];
}

/** Splits a post's accounts into those publishing the shared text and each distinct other version. */
const groupPostVersions = (
  shared: readonly ReviewPart[],
  targets: readonly ReviewTarget[],
): PostVersions => {
  const sharedParts = visibleParts(shared);
  const own: OwnVersion[] = [];
  const sharedTargets: ReviewTarget[] = [];

  for (const target of targets) {
    const parts = visibleParts(target.parts ?? shared);
    if (isSameVersion(parts, sharedParts)) {
      sharedTargets.push(target);
      continue;
    }

    const at = own.findIndex((version) => isSameVersion(version.parts, parts));
    const existing = own[at];
    if (existing === undefined) {
      own.push({ parts, targets: [target] });
    } else {
      own[at] = { ...existing, targets: [...existing.targets, target] };
    }
  }

  return { own, sharedTargets };
};

/** Media a reviewer has to see before approving, which this page cannot show. */
export const missingReviewMedia = (
  shared: readonly ReviewPart[],
  targets: readonly ReviewTarget[],
  mediaById: ReadonlyMap<string, ReviewMediaItem>,
): readonly string[] => {
  const { own, sharedTargets } = groupPostVersions(shared, targets);
  const shown = [
    ...(sharedTargets.length > 0 || Array.isReadonlyArrayEmpty(targets) ? shared : []),
    ...own.flatMap((version) => version.parts),
  ].flatMap((part) => part.mediaIds);
  const covers = pipe(
    targets,
    Array.map((target) => target.coverMediaId),
    Array.filter(Predicate.isNotUndefined),
  );

  return [...new Set([...shown, ...covers])].filter(
    (mediaId) => (mediaById.get(mediaId)?.publicUrl ?? "").length === 0,
  );
};

type RenderMedia<M> = (
  mediaId: string,
  key: string,
  altText?: string,
) => ReturnType<typeof renderMediaAttachment<M>>;

export const renderOwnVersion = <M>(
  h: Html.H<M>,
  input: {
    readonly heading: string;
    readonly keyPrefix: string;
    readonly network: string;
    readonly parts: readonly ReviewPart[];
    readonly renderMedia: RenderMedia<M>;
    readonly shared: readonly ReviewPart[];
  },
) => {
  const { heading, keyPrefix, network, parts, renderMedia, shared } = input;
  const omittedCount = Math.max(0, shared.length - parts.length);

  return h.div
    .key(keyPrefix)
    .class(
      "space-y-1 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs dark:border-obsidian-700 dark:bg-obsidian-800",
    )
    .children(
      h.p.class("font-medium text-gray-700 dark:text-obsidian-200").children(heading),
      ...parts.map((part, index) => {
        const sharedPart = shared[index];
        const mediaOmitted = (sharedPart?.mediaIds.length ?? 0) > 0 && part.mediaIds.length === 0;
        const mediaUnchanged =
          sharedPart !== undefined && isSamePart(part, { ...sharedPart, text: part.text });

        return h.div
          .key(`${keyPrefix}-part-${String(index)}`)
          .class(index > 0 ? "space-y-1 border-l-2 border-[#415eee]/40 pl-2" : "space-y-1")
          .children(
            h.p
              .class("whitespace-pre-wrap wrap-anywhere text-gray-600 dark:text-obsidian-300")
              .children(part.text),
            mediaOmitted &&
              h.p
                .class("italic text-gray-500 dark:text-obsidian-400")
                .children(`Media omitted on ${network}`),
            ...(mediaUnchanged
              ? []
              : part.mediaIds.map((mediaId, mediaIdx) =>
                  renderMedia(
                    mediaId,
                    `${keyPrefix}-part-${String(index)}-media-${String(mediaIdx)}`,
                    part.altTextByMediaId?.[mediaId],
                  ),
                )),
          );
      }),
      omittedCount > 0 &&
        h.p
          .class("border-l-2 border-amber-400/60 pl-2 italic text-gray-600 dark:text-obsidian-300")
          .children(omittedPartsLabel(network, { omittedCount, ownPartCount: parts.length })),
    );
};

const renderTargetSettings = <M>(
  h: Html.H<M>,
  target: ReviewTarget,
  keyPrefix: string,
  renderMedia: RenderMedia<M>,
) =>
  h.div
    .key(`${keyPrefix}-settings-${target.platform}-${target.accountId}`)
    .class("space-y-1 text-xs text-gray-600 break-words dark:text-obsidian-300")
    .children(
      h.p
        .class("font-medium text-gray-700 dark:text-obsidian-200")
        .children(`Settings for ${reviewTargetLabel(target)}`),
      ...target.settings.map((setting) =>
        h.p.key(`setting-${setting.label}`).children(`${setting.label}: ${setting.value}`),
      ),
      ...(target.coverMediaId !== undefined
        ? [
            h.p.key("cover-label").children("Cover image"),
            renderMedia(target.coverMediaId, `${keyPrefix}-cover-${target.accountId}`),
          ]
        : []),
    );

const accountsHeading = (sharedTargets: readonly ReviewTarget[], sent: boolean): string =>
  Array.match(sharedTargets, {
    onEmpty: () => "Not published as is: every account has its own version below",
    onNonEmpty: () =>
      `${sent ? "Sent" : "Goes"} to ${sharedTargets.map(reviewTargetLabel).join(", ")}`,
  });

/**
 * Shows exactly what each account will publish: the shared text with the accounts that use it, then
 * every other version, then the publishing settings of each account.
 */
export const renderPostVersions = <M>(
  h: Html.H<M>,
  input: {
    /** X parts of a post known only through the composer's fields. */
    readonly explicitXParts?: readonly ReviewPart[] | undefined;
    readonly keyPrefix: string;
    readonly mediaById: ReadonlyMap<string, ReviewMediaItem>;
    readonly post: SamplePost;
    readonly shared: readonly ReviewPart[];
    readonly targets?: readonly ReviewTarget[] | undefined;
  },
) => {
  const { keyPrefix, mediaById, post, targets } = input;
  const renderMedia: RenderMedia<M> = (mediaId, key, altText) =>
    renderMediaAttachment(h, {
      key,
      mediaId,
      ownAltText: altText,
      resolved: mediaById.get(mediaId),
    });
  const shared = visibleParts(input.shared);
  const xParts = visibleParts(input.explicitXParts ?? composerXParts(post, shared));
  const versions =
    targets !== undefined && targets.length > 0 ? groupPostVersions(shared, targets) : null;

  return h.div.class("space-y-3").children(
    versions !== null &&
      h.p
        .class("text-[11px] font-medium text-gray-500 break-words dark:text-obsidian-400")
        .children(accountsHeading(versions.sharedTargets, post.status === "published")),
    ...input.shared.map((part, partIdx) => {
      const isReplyPart = partIdx > 0;

      return h.div
        .key(`${keyPrefix}-part-${String(partIdx)}`)
        .class(
          isReplyPart
            ? "space-y-2 border-l-2 border-[#415eee]/40 pl-3 dark:border-[#415eee]/50"
            : "space-y-2",
        )
        .children(
          isReplyPart &&
            h.p
              .class("text-[11px] font-medium text-gray-500 dark:text-obsidian-400")
              .children(`Self-reply · ${String(partIdx + 1)}/${String(input.shared.length)}`),
          h.p
            .class(
              "whitespace-pre-wrap wrap-anywhere text-[13px] leading-relaxed text-gray-800 dark:text-obsidian-200",
            )
            .children(part.text),
          part.mediaIds.length > 0 &&
            h.div
              .class("space-y-2")
              .children(
                part.mediaIds.map((mediaId, mediaIdx) =>
                  renderMedia(
                    mediaId,
                    `${keyPrefix}-part-${String(partIdx)}-media-${String(mediaIdx)}-${mediaId}`,
                    part.altTextByMediaId?.[mediaId],
                  ),
                ),
              ),
        );
    }),
    ...(versions !== null
      ? versions.own.map((version, index) =>
          renderOwnVersion(h, {
            heading: `Own version for ${version.targets.map(reviewTargetLabel).join(", ")}`,
            keyPrefix: `${keyPrefix}-own-${String(index)}`,
            network: [
              ...new Set(
                version.targets.map((target) => socialPlatformMeta[target.platform].label),
              ),
            ].join(" and "),
            parts: version.parts,
            renderMedia,
            shared,
          }),
        )
      : []),
    versions === null &&
      !isSameVersion(xParts, shared) &&
      renderOwnVersion(h, {
        heading: "X override",
        keyPrefix: `${keyPrefix}-x`,
        network: "X",
        parts: xParts,
        renderMedia,
        shared,
      }),
    ...(targets ?? [])
      .filter((target) => target.settings.length > 0 || target.coverMediaId !== undefined)
      .map((target) => renderTargetSettings(h, target, keyPrefix, renderMedia)),
  );
};
