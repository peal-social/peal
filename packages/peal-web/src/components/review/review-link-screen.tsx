"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useTimeZone, useTranslations } from "next-intl";
import { maxVisitorNameLength } from "peal-domain-publishing/Review/PlainText";
import type { Visited } from "peal-domain-publishing/Review/Visit.query";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import { Skeleton } from "peal-ui/components/skeleton";
import {
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";

import { newCommandId } from "#api/atoms.ts";
import { visitAtom, visitorComment, visitorDecide } from "#review/api.ts";
import { failureOfExit, failureText } from "#review/failure-text.ts";
import type { ReviewFailure } from "#review/failure-text.ts";
import { tokenOfFragment } from "#review/link-token.ts";
import { visitedPreviewOf } from "#review/previewed.ts";
import type { NewComment, ShownThread } from "#review/threads.ts";

import { CommentForm } from "./comment-form.tsx";
import { ReviewBoard } from "./review-board.tsx";

// The link's token is what follows the # in its address: browsers keep it
// to themselves, so it reaches no server's logs, and no other site. The
// page asks the model for what the link opens by the token's digest.

const subscribeToHash = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);

  return () => {
    window.removeEventListener("hashchange", onChange);
  };
};

const tokenInAddress = () => tokenOfFragment(window.location.hash);

// Before the page runs in the browser, the token is not known yet.
const noToken = () => null;

const Message = ({
  description,
  title,
}: {
  readonly description: string;
  readonly title: string;
}) => (
  <Alert>
    <AlertTitle>{title}</AlertTitle>
    <AlertDescription>{description}</AlertDescription>
  </Alert>
);

/** Why a link opens nothing, by the model's refusal. */
export const LinkRefusedView = ({
  failure,
}: {
  readonly failure: ReviewFailure | null;
}) => {
  const t = useTranslations("Review");

  if (failure?._tag === "LinkClosed") {
    return (
      <Message
        title={t("page.closed.title")}
        description={t("page.closed.reason", {
          reason: failure.reason ?? "other",
        })}
      />
    );
  }

  return failure?._tag === "LinkNotFound" ? (
    <Message
      title={t("page.notFound.title")}
      description={t("page.notFound.description")}
    />
  ) : (
    <Message
      title={t("page.failed.title")}
      description={t("page.failed.description")}
    />
  );
};

// The catalogue's words for where the post stands.
const statusWords = {
  Draft: "draft",
  PendingApproval: "awaitingApproval",
  Scheduled: "scheduled",
} as const;

/** The visitor's threads, as the review board shows them. */
export const visitedThreads = (visit: Visited): readonly ShownThread[] =>
  visit.threads.map((thread) => ({
    anchor: thread.anchor,
    comments: thread.comments,
    id: thread.threadId,
    resolved: thread.resolved,
  }));

interface OpenLinkProps {
  readonly visit: Visited;
  readonly token: string;
  /** Reads the link again: the post changed since the page showed it. */
  readonly onChanged: () => void;
}

// What the link shows, and what its holder may do.
const OpenLink = ({ onChanged, token, visit }: OpenLinkProps) => {
  const t = useTranslations("Review");
  const format = useFormatter();
  const timeZone = useTimeZone();
  const id = useId();
  const comment = useAtomSet(visitorComment, { mode: "promiseExit" });
  const decide = useAtomSet(visitorDecide, { mode: "promiseExit" });
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<ReviewFailure | null>(null);
  const [thanks, setThanks] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const mayWrite = visit.access !== "view";
  const named = name.trim() !== "";

  // Each channel under the name it shows, with its options; by its place where the model knows no name.
  const preview = useMemo(
    () =>
      visitedPreviewOf(visit.content, visit.accounts, (position) =>
        t("preview.channelNumber", { position })
      ),
    [visit, t]
  );

  const instant = (at: DateTime.Utc) =>
    format.dateTime(DateTime.toDate(at), {
      dateStyle: "full",
      timeStyle: "short",
    });

  const settled = (exit: Exit.Exit<unknown, unknown>) => {
    const failed = failureOfExit(exit);

    setFailure(failed);

    // A decision is for what this page showed: when the post says
    // something else now, the page shows it before anything is decided.
    if (failed?._tag === "ApprovalChanged") {
      onChanged();
    }

    return Exit.isSuccess(exit);
  };

  const onComment = async (draft: NewComment) =>
    settled(
      await comment({
        anchor: draft.anchor,
        name,
        text: draft.text,
        threadId: draft.threadId ?? newCommandId(),
        token,
      })
    );

  const approve = () => {
    const { approval } = visit;

    if (approval === null) {
      return;
    }

    startTransition(async () => {
      const exit = await decide({
        ...approval,
        decision: { _tag: "Approve" },
        name,
        token,
      });

      if (settled(exit) && Exit.isSuccess(exit)) {
        setThanks(
          t(
            exit.value.reply.status === "Draft"
              ? "page.approvedLate"
              : "page.approved"
          )
        );
      }
    });
  };

  const requestChanges = async (text: string) => {
    const { approval } = visit;

    if (approval === null) {
      return false;
    }

    const taken = settled(
      await decide({
        ...approval,
        decision: { _tag: "RequestChanges", text, threadId: newCommandId() },
        name,
        token,
      })
    );

    if (taken) {
      setThanks(t("page.changesSent"));
    }

    return taken;
  };

  const { schedule } = visit;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <p>
          {t("page.status", {
            at: schedule === null ? "" : instant(schedule.at),
            status: statusWords[visit.status],
            zone: timeZone ?? "UTC",
          })}
        </p>
        <p className="text-muted-foreground text-sm">
          {t("page.allows", { access: visit.access })}{" "}
          {t("page.expires", { at: instant(visit.expiresAt) })}
        </p>
      </div>
      {thanks === null ? null : (
        <Alert>
          <AlertDescription>
            <output>{thanks}</output>
          </AlertDescription>
        </Alert>
      )}
      {mayWrite ? (
        <fieldset className="flex flex-col gap-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">
            {t("page.identityLegend")}
          </legend>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-name`}>{t("page.nameLabel")}</Label>
            <Input
              id={`${id}-name`}
              autoComplete="name"
              maxLength={maxVisitorNameLength}
              value={name}
              aria-describedby={`${id}-name-hint`}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <p id={`${id}-name-hint`} className="text-muted-foreground text-xs">
              {t("page.nameHint")} {t("page.privacy")}
            </p>
          </div>
        </fieldset>
      ) : null}
      <ReviewBoard
        canComment={mayWrite}
        channels={preview.channels}
        failure={failure === null ? null : failureText(t, failure)}
        identityComplete={named}
        media={preview.media}
        poll={preview.poll}
        threads={visitedThreads(visit)}
        onComment={onComment}
      />
      {visit.access === "approve" ? (
        <section
          aria-labelledby={`${id}-decide`}
          className="flex flex-col gap-4 rounded-lg border p-4"
        >
          <h2 id={`${id}-decide`} className="text-lg font-semibold">
            {t("page.decideTitle")}
          </h2>
          {visit.approval === null ? (
            <p className="text-muted-foreground text-sm">
              {t("page.decided", { status: "none" })}
            </p>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                {t("page.decideIntro")}
              </p>
              <div>
                <Button
                  disabled={!named || isPending}
                  focusableWhenDisabled
                  onClick={approve}
                >
                  {isPending ? t("page.approving") : t("page.approve")}
                </Button>
              </div>
              <CommentForm
                complete={named}
                label={t("page.changesLabel")}
                submitLabel={t("page.requestChanges")}
                submittingLabel={t("form.sending")}
                onSubmit={requestChanges}
              />
            </>
          )}
        </section>
      ) : null}
    </div>
  );
};

// The link's page, by its token.
const LinkPage = ({ token }: { readonly token: string }) => {
  const t = useTranslations("Review");
  const query = visitAtom(token);
  const result = useAtomValue(query);
  const reload = useAtomRefresh(query);

  if (AsyncResult.isSuccess(result)) {
    return <OpenLink visit={result.value} token={token} onChanged={reload} />;
  }

  if (AsyncResult.isInitial(result)) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <span className="sr-only">{t("page.loading")}</span>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <LinkRefusedView failure={failureOfExit(Exit.failCause(result.cause))} />
  );
};

/**
 * The page behind a review link: one post, as each channel will receive
 * it, for someone without an account. The link's token is read from the
 * address in the browser, and only its digest is sent to Peal.
 */
export const ReviewLinkScreen = () => {
  const t = useTranslations("Review");
  const token = useSyncExternalStore(subscribeToHash, tokenInAddress, noToken);

  if (token === null) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <span className="sr-only">{t("page.loading")}</span>
        <Skeleton className="h-8 w-2/3" />
      </div>
    );
  }

  return token === "" ? (
    <Message
      title={t("page.noToken.title")}
      description={t("page.noToken.description")}
    />
  ) : (
    <LinkPage key={token} token={token} />
  );
};
