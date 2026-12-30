import { pealIcon, pealIcons, socialPlatformMeta } from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import type {
  SampleConnection,
  SamplePost,
  SampleReviewBatchDecision,
  TargetDeliveryNote,
} from "../../state/WorkspaceData.ts";

/** "Instagram (@studio)", or the network alone when the account isn't connected any more. */
const accountLabelOf = (
  { accountId, platform }: Pick<TargetDeliveryNote, "accountId" | "platform">,
  connections: readonly SampleConnection[],
): string => {
  const { label } = socialPlatformMeta[platform];
  const handle = connections.find(({ id }) => id === accountId)?.handle;

  return handle === undefined ? label : `${label} (${handle})`;
};

const deliveryNotesOf = (post: SamplePost): readonly TargetDeliveryNote[] =>
  post.deliveryNotes ?? [];

export const hasDeliveryNotes = (post: SamplePost): boolean =>
  Array.isReadonlyArrayNonEmpty(deliveryNotesOf(post));

export const hasDeliveryWarnings = (post: SamplePost): boolean =>
  deliveryNotesOf(post).some(({ warnings }) => Array.isReadonlyArrayNonEmpty(warnings));

/** What each network that refused the post said, in its own words. */
export const renderFailureReasons = <M>(
  h: Html.H<M>,
  post: SamplePost,
  connections: readonly SampleConnection[],
) => {
  const refused = deliveryNotesOf(post).filter(({ failureReason }) => failureReason !== null);

  return (
    Array.isReadonlyArrayNonEmpty(refused) &&
    h.ul
      .attr("aria-label", "What each network said")
      .class("space-y-1 text-sm text-gray-600 dark:text-obsidian-300")
      .children(
        refused.map((note, position) =>
          h.li
            .key(`refused-${note.accountId}-${String(position)}`)
            .class("break-words whitespace-pre-wrap")
            .children(
              h.span
                .class("font-medium text-gray-950 dark:text-white")
                .children(`${accountLabelOf(note, connections)}: `),
              note.failureReason,
            ),
        ),
      )
  );
};

const NOTE_STRIP_CLASS =
  "flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/40";

/** The post is live, but something that goes with it isn't. */
export const renderDeliveryWarnings = <M>(
  h: Html.H<M>,
  post: SamplePost,
  connections: readonly SampleConnection[],
) => {
  const warnings = deliveryNotesOf(post).flatMap((note) =>
    note.warnings.map((warning, position) => ({
      key: `warning-${note.accountId}-${String(position)}`,
      text: `${accountLabelOf(note, connections)}: ${warning}`,
    })),
  );

  return (
    Array.isReadonlyArrayNonEmpty(warnings) &&
    h.div
      .attr("role", "status")
      .class(NOTE_STRIP_CLASS)
      .children(
        pealIcon(
          h,
          pealIcons.triangleAlert,
          "mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400",
        ),
        h.div.class("min-w-0 space-y-1").children(
          h.p
            .class("font-medium text-gray-950 dark:text-white")
            .children("Published with warnings"),
          warnings.map(({ key, text }) =>
            h.p.key(key).class("break-words text-gray-600 dark:text-obsidian-300").children(text),
          ),
        ),
      )
  );
};

/** What a client asked to change, on the post itself, so nobody has to look for it in the links. */
export const renderClientFeedback = <M>(
  h: Html.H<M>,
  { comment, commentTruncated, reviewerName }: SampleReviewBatchDecision,
) =>
  h.div
    .attr("role", "note")
    .class(NOTE_STRIP_CLASS)
    .children(
      pealIcon(
        h,
        pealIcons.triangleAlert,
        "mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400",
      ),
      h.div
        .class("min-w-0 space-y-1")
        .children(
          h.p
            .class("font-medium break-words text-gray-950 dark:text-white")
            .children(`${reviewerName} asked for changes`),
          comment !== null &&
            comment.trim().length > 0 &&
            h.p
              .class("break-words whitespace-pre-wrap text-gray-600 dark:text-obsidian-300")
              .children(commentTruncated === true ? `${comment}…` : comment),
        ),
    );
