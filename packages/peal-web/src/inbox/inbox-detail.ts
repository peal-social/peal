import { DateTime } from "effect";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ExternalLink } from "lucide";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import { uiAvatar, uiBadge, uiLinkButton } from "peal-ui/effect/primitives";
import { detailSectionTitleClass, uiCommentComposer } from "peal-ui/effect/workspace/detail-page";
import type { createTranslator } from "#i18n/translator.ts";
import type { ReplyFit } from "#inbox/reply-text.ts";
import { initialsOf } from "#ui/initials.ts";

// What the inbox's detail pane draws from plain data (DESIGN.md, Inbox), so
// the page and the workbench draw the same rows and box.

/** When a comment, a review, a message or a reply was written: day, month, year and time. */
export const formatTimestamp = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(at));

/**
 * A reply's (or a message's) box as the composer card (DESIGN.md, Detail
 * pages, Comments): its label above the text, the count at the card's
 * bottom start ("22 / 500", said in full), what is too many in
 * `--destructive-text`, and the notes under the card.
 */
export const replyComposer = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly value: string;
    readonly fit: ReplyFit | null;
    readonly fullCount?: (fit: ReplyFit) => string;
    readonly notes: readonly (string | null)[];
    readonly busy: boolean;
    readonly blocked: boolean;
    readonly sendLabel: string;
    readonly tr: ReturnType<typeof createTranslator>;
    readonly onUpdate: (value: string) => Msg;
    readonly onSubmit: Msg;
  },
) => {
  const { fit, tr } = options;

  return uiCommentComposer(h, {
    blocked: options.blocked,
    busy: options.busy,
    id: options.id,
    invalid: fit !== null && !fit.empty && fit.remaining < 0,
    label: options.label,
    ...(fit === null
      ? {}
      : {
          meter: {
            fullText:
              options.fullCount?.(fit) ??
              tr.t("Inbox.box.count", {
                length: fit.length,
                maximum: fit.maximum,
                unit: fit.unit,
              }),
            ...(fit.remaining < 0
              ? { over: tr.t("Inbox.box.tooLong", { over: -fit.remaining }) }
              : {}),
            // A platform that counts bytes says so ("120 / 4,096 bytes").
            text: tr.t("Inbox.box.meter", {
              length: fit.length,
              maximum: fit.maximum,
              unit: fit.unit,
            }),
          },
        }),
    notes: options.notes.filter((note): note is string => note !== null),
    onSubmit: options.onSubmit,
    onUpdate: options.onUpdate,
    sendLabel: options.sendLabel,
    showLabel: true,
    value: options.value,
  });
};

/**
 * What was sent back from Peal under a comment, a review or in a
 * conversation, as a line of the row (no card): who sent it and when, its
 * state as a pill, its text, then what the state asks (a retry when nothing
 * went out; never a resend when it is unconfirmed, only the two answers).
 */
export const sentRow = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly from: string;
    readonly status: string;
    readonly tone: "destructive" | "outline" | "secondary";
    readonly text: string;
    readonly permalink?: { readonly href: string; readonly label: string } | null;
    readonly after?: View.Input<Msg>;
  },
) =>
  h.div
    .key(options.key)
    .attr("data-slot", "sent-reply")
    .class("hairline-l flex flex-col gap-1 ps-3")
    .children(
      h.div
        .class("flex flex-wrap items-center gap-2")
        .children(
          h.span.class("text-ui-xs font-normal text-ink-muted").children(options.from),
          uiBadge(h, options.status, options.tone),
        ),
      h.p
        .class("text-ui font-normal leading-copy break-words whitespace-pre-wrap text-foreground")
        .children(options.text),
      options.permalink !== undefined &&
        options.permalink !== null &&
        uiLinkButton(h, {
          className: "self-start",
          href: options.permalink.href,
          rel: "noopener noreferrer",
          size: "2xs",
          target: "_blank",
          variant: "ghost",
        }).children(icon(h, ExternalLink, "size-3"), options.permalink.label),
      options.after,
    );

/** A comment's author as an `18px` avatar: their initials. */
export const authorAvatar = <Msg>(h: Html.H<Msg>, key: string, name: string) =>
  uiAvatar(h, { alt: "", fallback: initialsOf(name), key: `avatar-${key}`, size: "xs" });

/** A detail's heading: the platform's `16px` mark and the title, as a section's heading. */
export const detailHeading = <Msg>(h: Html.H<Msg>, title: string, platform: string | null) =>
  h.div
    .class("flex min-w-0 items-center gap-2")
    .children(
      platform !== null && platformMark(h, platform, "size-4 shrink-0"),
      h.h2.class(Html.classNames(detailSectionTitleClass, "min-w-0")).children(title),
    );
