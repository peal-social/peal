"use client";

import { DateTime } from "effect";
import { ArrowUpIcon, CopyIcon, PaperclipIcon } from "lucide-react";
import { useFormatter, useTimeZone, useTranslations } from "next-intl";
import { maxMessageLength } from "peal-domain-agent/Limits";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { cn } from "peal-ui/lib/utils";
import { useId } from "react";
import type { KeyboardEvent, ReactNode, Ref } from "react";

import { relativeDayOf } from "#agent/history.ts";
import { writtenTextOf } from "#agent/skill-picker.ts";
import type { ApprovalEntry, Entry, Timeline } from "#agent/timeline.ts";
import { AgentMarkdown } from "#components/agent/agent-markdown.tsx";
import { MessageSkillsView } from "#components/agent/skill-picker-views.tsx";
import type { LinkComponent } from "#components/shell/sidebar-view.tsx";

// A conversation's views, which take their data and links as props, so
// tests render each state without a DOM. The agent model answers a
// message at once and the agent writes later: the conversation shows
// "Thinking…" while its session works, and each change it asks for as a
// card the person approves, as it was shown, or declines.

/** Where the chat's links lead: a post's page. */
export interface ChatLinks {
  readonly link: LinkComponent;
  readonly post: (postId: string) => string;
}

/**
 * Words that wait on work under way: a light passes along them (DESIGN.md,
 * "The agent"), and with reduced motion they stay still and muted.
 */
export const Shimmer = ({ children }: { readonly children: ReactNode }) => (
  <span className="text-shimmer">{children}</span>
);

/** What a card's buttons do. */
export interface ApprovalActions {
  /** Approves it as shown: its digest goes with the answer. */
  readonly approve: (approval: ApprovalEntry) => void;
  readonly decline: (approval: ApprovalEntry) => void;
}

// What each change is called, in the catalogue's words.
const kindOf = (approval: ApprovalEntry): "schedule" | "unschedule" =>
  approval.change._tag === "SchedulePost" ? "schedule" : "unschedule";

// The badge's word for where the change stands; none while it waits.
const badgeOf = (state: ApprovalEntry["state"]) => {
  if (state === "waiting") {
    return null;
  }

  return state === "refused" ? "notDone" : state;
};

/**
 * A change the agent asked for: what it does (its kind, its time, and the
 * server's summary of what the person approves), where it stands, and,
 * while it waits, **Approve** and **Decline**. A change not shown yet has
 * no digest, so nothing to approve.
 */
export const ApprovalCardView = ({
  actions,
  approval,
  busy,
  links,
}: {
  readonly actions: ApprovalActions;
  readonly approval: ApprovalEntry;
  /** An answer is on its way: nothing else can be answered meanwhile. */
  readonly busy: boolean;
  readonly links: ChatLinks;
}) => {
  const t = useTranslations("Agent");
  const format = useFormatter();
  const titleId = useId();
  const { link: AppLink } = links;
  const badge = badgeOf(approval.state);
  const { change } = approval;

  return (
    <section
      aria-labelledby={titleId}
      className="bg-card flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 id={titleId} className="text-sm font-semibold">
          {t("approval.title", { kind: kindOf(approval) })}
        </h3>
        {badge === null ? null : (
          <Badge variant="outline">
            {t("approval.state", { state: badge })}
          </Badge>
        )}
      </div>
      {/* What the server shows of the change: the words approved. */}
      {approval.summary === null ? null : (
        <p dir="auto" className="text-sm whitespace-pre-wrap">
          {approval.summary}
        </p>
      )}
      {change._tag === "SchedulePost" ? (
        <p className="text-muted-foreground text-sm">
          {t("approval.at", {
            at: format.dateTime(DateTime.toDate(change.at), {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })}
        </p>
      ) : null}
      {approval.state === "waiting" && approval.until !== null ? (
        <p className="text-muted-foreground text-xs">
          {t("approval.until", {
            at: format.dateTime(DateTime.toDate(approval.until), {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {approval.state === "waiting" && approval.digest !== null ? (
          <>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                actions.approve(approval);
              }}
            >
              {t("approval.approve")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                actions.decline(approval);
              }}
            >
              {t("approval.decline")}
            </Button>
          </>
        ) : null}
        <AppLink
          href={links.post(change.postId)}
          className="text-brand-text ml-auto text-sm underline-offset-2 hover:underline"
        >
          {t("approval.openPost")}
        </AppLink>
      </div>
    </section>
  );
};

/**
 * One message: the person's on the right, with its skills and how many
 * files it attached; the agent's as markdown, with **Copy**.
 */
export const MessageView = ({
  entry,
  link,
  onCopy,
}: {
  readonly entry: Entry;
  readonly link: LinkComponent;
  readonly onCopy?: ((text: string) => void) | undefined;
}) => {
  const t = useTranslations("Agent");

  if (entry._tag === "person") {
    const written = writtenTextOf(entry);

    return (
      <div className="flex flex-col items-end gap-1.5">
        {written === null ? null : (
          <p
            dir="auto"
            className="bg-muted max-w-[85%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap"
          >
            {written}
          </p>
        )}
        {entry.files === 0 ? null : (
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <PaperclipIcon aria-hidden className="size-3.5" />
            {t("files", { count: entry.files })}
          </p>
        )}
        <MessageSkillsView skills={entry.skills} />
      </div>
    );
  }

  return (
    <article className="flex flex-col gap-2">
      <AgentMarkdown link={link} text={entry.text} />
      {onCopy === undefined ? null : (
        <div>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("copy")}
            onClick={() => {
              onCopy(entry.text);
            }}
          >
            <CopyIcon aria-hidden />
          </Button>
        </div>
      )}
    </article>
  );
};

/** The day a chat began on, and its time: "Today 9:51 AM". */
export const DateLine = ({
  at,
  now,
}: {
  readonly at: DateTime.Utc;
  readonly now: DateTime.Utc;
}) => {
  const t = useTranslations("Agent");
  const format = useFormatter();
  const timeZone = useTimeZone() ?? "UTC";
  const date = DateTime.toDate(at);

  return (
    <p className="text-muted-foreground text-center text-xs">
      {t("dateLine", {
        date: format.dateTime(date, { dateStyle: "medium" }),
        day: relativeDayOf(at, now, timeZone),
        time: format.dateTime(date, { timeStyle: "short" }),
      })}
    </p>
  );
};

/**
 * A conversation: its messages, oldest first, under the day it began,
 * "Thinking…" while the agent works, then the changes it asked for, those
 * that wait first. `unread` says the agent's answers could not be read.
 */
export const TimelineView = ({
  actions,
  busy,
  links,
  now,
  onCopy,
  timeline,
  unread = false,
}: {
  readonly actions: ApprovalActions;
  readonly busy: boolean;
  readonly links: ChatLinks;
  /** The current time, after hydration; null before. */
  readonly now: DateTime.Utc | null;
  readonly onCopy?: ((text: string) => void) | undefined;
  readonly timeline: Timeline;
  readonly unread?: boolean;
}) => {
  const t = useTranslations("Agent");
  const [first] = timeline.entries;

  return (
    <div className="flex flex-col gap-6">
      {first === undefined || now === null ? null : (
        <DateLine at={first.at} now={now} />
      )}
      {timeline.entries.map((entry) => (
        <MessageView
          key={entry.key}
          entry={entry}
          link={links.link}
          onCopy={onCopy}
        />
      ))}
      {timeline.working ? (
        <p className="text-sm" aria-live="polite">
          <Shimmer>{t("thinking")}</Shimmer>
        </p>
      ) : null}
      {unread ? (
        <p role="alert" className="text-muted-foreground text-sm">
          {t("transcriptUnread")}
        </p>
      ) : null}
      {timeline.approvals.map((approval) => (
        <ApprovalCardView
          key={approval.approvalId}
          actions={actions}
          approval={approval}
          busy={busy}
          links={links}
        />
      ))}
    </div>
  );
};

/**
 * The composer: Enter sends, Shift+Enter breaks the line, and its round
 * button sends. While the menu over the text is open (`menu`, the "/"
 * menu), its keys are its own: Enter and Tab pick, Escape closes it, and
 * none sends or leaves the field.
 */
export const ComposerView = ({
  addMenu = null,
  attachments = null,
  disabled,
  inputRef,
  label,
  menu = null,
  isMenuOpen,
  onChange,
  onEscape,
  onSend,
  picked = false,
  placeholder,
  sending,
  value,
}: {
  /** The **+** menu, before the send button. */
  readonly addMenu?: ReactNode;
  /** The skills picked for the message, above the text. */
  readonly attachments?: ReactNode;
  readonly disabled: boolean;
  readonly inputRef?: Ref<HTMLTextAreaElement> | undefined;
  readonly label: string;
  /** The menu over the text, as the "/" menu draws it. */
  readonly menu?: ReactNode;
  /** Whether that menu is open, and so takes the keys it uses. */
  readonly isMenuOpen?: (() => boolean) | undefined;
  readonly onChange: (text: string) => void;
  readonly onEscape?: (() => void) | undefined;
  readonly onSend: () => void;
  /** Skills are picked: the message can go without text of its own. */
  readonly picked?: boolean;
  readonly placeholder: string;
  /** A message is on its way: the next waits. */
  readonly sending: boolean;
  readonly value: string;
}) => {
  const t = useTranslations("Agent");
  const empty = value.trim() === "" && !picked;
  const tooLong = value.length > maxMessageLength;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // The open menu took the key (Enter, Tab and the arrows) before the
    // field, or closes on it (Escape): it neither sends nor leaves.
    if (event.defaultPrevented) {
      return;
    }

    if (isMenuOpen?.() === true && event.key === "Escape") {
      return;
    }

    if (isMenuOpen?.() === true && event.key === "Enter") {
      event.preventDefault();

      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();

      // Leaving the field lets the chat's keys (⇧R, ⌘⌫) act.
      if (onEscape === undefined) {
        event.currentTarget.blur();
      } else {
        onEscape();
      }
    } else if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();

      if (!sending && !empty && !tooLong && !disabled) {
        onSend();
      }
    }
  };

  return (
    <div className="bg-card focus-within:border-ring focus-within:ring-ring/50 flex flex-col gap-2 rounded-xl border p-2 shadow-xs transition-colors focus-within:ring-3">
      {attachments}
      <textarea
        ref={inputRef}
        aria-label={label}
        dir="auto"
        disabled={disabled}
        rows={1}
        value={value}
        placeholder={placeholder}
        className="placeholder:text-muted-foreground field-sizing-content max-h-48 min-h-10 w-full resize-none bg-transparent px-2 pt-1.5 text-base outline-none disabled:cursor-not-allowed md:text-sm"
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
      />
      {menu}
      <div className="flex items-center justify-end gap-2">
        {addMenu}
        {/* Near the limit, how much is left; past it, sending waits. */}
        {value.length > maxMessageLength * 0.9 ? (
          <span
            aria-live="polite"
            className={cn(
              "text-xs tabular-nums",
              tooLong ? "text-destructive-text" : "text-muted-foreground"
            )}
          >
            {t("tooLong", { count: value.length, max: maxMessageLength })}
          </span>
        ) : null}
        <Button
          size="icon-sm"
          corners="round"
          aria-label={t("send")}
          disabled={disabled || sending || empty || tooLong}
          onClick={onSend}
        >
          <ArrowUpIcon aria-hidden />
        </Button>
      </div>
    </div>
  );
};
