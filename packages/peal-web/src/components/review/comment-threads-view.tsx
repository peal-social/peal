"use client";

import { DateTime } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "peal-ui/components/badge";
import type { ReactNode } from "react";

import type { Anchor, ShownAuthor, ShownThread } from "#review/threads.ts";

type Translate = ReturnType<typeof useTranslations<"Review">>;

/** A member's name, as the page knows it; none for one it does not know. */
export type MemberName = (userId: string) => string | null;

const noMemberName: MemberName = () => null;

/** Who commented or decided, as the page names them. */
export const reviewerName = (
  t: Translate,
  reviewer: ShownAuthor,
  memberName: MemberName = noMemberName
): string => {
  if (reviewer._tag === "Visitor") {
    return reviewer.name;
  }

  const known =
    reviewer.userId === undefined ? null : memberName(reviewer.userId);

  return known ?? t("reviewer.formerMember");
};

interface AboutProps {
  readonly anchor: Anchor | null;
  /** The channels by id, to say which one a comment is about. */
  readonly channelNames: ReadonlyMap<string, string>;
  /** Whether the channel's text still says the words, where it is known. */
  readonly located: boolean;
}

// The words a thread quotes, and whether the text still says them.
const About = ({ anchor, channelNames, located }: AboutProps) => {
  const t = useTranslations("Review");

  if (anchor === null) {
    return null;
  }

  const channel =
    channelNames.get(anchor.socialAccountId) ?? t("thread.aChannel");

  if (anchor.selection === null) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("thread.aboutChannel", { channel })}
      </p>
    );
  }

  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-muted-foreground text-xs">
        {t(located ? "thread.aboutWords" : "thread.aboutWordsGone", {
          channel,
        })}
      </figcaption>
      <blockquote
        dir="auto"
        className="border-l-2 pl-3 text-sm whitespace-pre-wrap"
      >
        {anchor.selection.quote}
      </blockquote>
    </figure>
  );
};

interface CommentViewProps {
  readonly author: ShownAuthor;
  readonly at: DateTime.Utc;
  readonly memberName: MemberName;
  readonly resolved: boolean;
  readonly text: string;
  readonly children?: ReactNode;
}

// One comment. Its text is what someone typed, possibly outside the
// workspace: it is rendered as text, never as markup.
const CommentView = ({
  at,
  author,
  children,
  memberName,
  resolved,
  text,
}: CommentViewProps) => {
  const t = useTranslations("Review");
  const format = useFormatter();

  return (
    <article className="flex flex-col gap-2">
      <header className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">
          {reviewerName(t, author, memberName)}
        </span>
        {author._tag === "Visitor" ? (
          <Badge variant="outline">{t("reviewer.visitorBadge")}</Badge>
        ) : null}
        <time
          className="text-muted-foreground text-xs"
          dateTime={DateTime.formatIso(at)}
        >
          {format.dateTime(DateTime.toDate(at), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
        {resolved ? (
          <Badge variant="secondary">{t("thread.resolved")}</Badge>
        ) : null}
      </header>
      {children}
      <p dir="auto" className="text-sm break-words whitespace-pre-wrap">
        {text}
      </p>
    </article>
  );
};

/**
 * One thread: the comment that started it, with what it is about, its
 * answers, indented, then what follows it (`children`: its answer form,
 * its resolve button).
 */
export const ThreadView = ({
  channelNames,
  children,
  located = true,
  memberName = noMemberName,
  shown,
}: {
  readonly channelNames: ReadonlyMap<string, string>;
  readonly children?: ReactNode;
  /** Whether the words the thread quotes are still in the channel's text. */
  readonly located?: boolean | undefined;
  readonly memberName?: MemberName | undefined;
  readonly shown: ShownThread;
}) => {
  const [root, ...answers] = shown.comments;

  return root === undefined ? null : (
    <li className="flex flex-col gap-3 rounded-lg border p-4">
      <CommentView
        at={root.at}
        author={root.author}
        memberName={memberName}
        resolved={shown.resolved}
        text={root.text}
      >
        <About
          anchor={shown.anchor}
          channelNames={channelNames}
          located={located}
        />
      </CommentView>
      {answers.length === 0 ? null : (
        <ul className="flex flex-col gap-3 border-l pl-4">
          {answers.map((answer, index) => (
            // Answers have no id: their place in the thread names them.
            <li key={`${shown.id}-${String(index + 1)}`}>
              <CommentView
                at={answer.at}
                author={answer.author}
                memberName={memberName}
                resolved={false}
                text={answer.text}
              />
            </li>
          ))}
        </ul>
      )}
      {children}
    </li>
  );
};

/** A post's comments, thread by thread, for a reader who only reads. */
export const CommentThreadsView = ({
  channelNames,
  memberName = noMemberName,
  threads,
}: {
  readonly channelNames: ReadonlyMap<string, string>;
  readonly memberName?: MemberName | undefined;
  readonly threads: readonly ShownThread[];
}) => {
  const t = useTranslations("Review");

  if (threads.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("thread.empty")}</p>;
  }

  return (
    <ul className="flex flex-col gap-4">
      {threads.map((shown) => (
        <ThreadView
          key={shown.id}
          channelNames={channelNames}
          memberName={memberName}
          shown={shown}
        />
      ))}
    </ul>
  );
};
