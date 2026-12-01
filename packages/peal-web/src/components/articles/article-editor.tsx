"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit, Option } from "effect";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import { toast } from "peal-ui/components/toast";
import { useMemo, useState, useTransition } from "react";

import {
  createArticle,
  deleteArticle,
  editArticle,
  newArticleId,
  retryArticle,
  scheduleArticle,
  unpublishArticle,
  unscheduleArticle,
  updateArticleOnSite,
} from "#articles/api.ts";
import type { Article } from "#articles/api.ts";
import {
  articleFailureOf,
  contentOf,
  draftOf,
  whenOf,
} from "#articles/article-draft.ts";
import type { ArticleDraft, ArticleFailure } from "#articles/article-draft.ts";
import { articlePathOf, blogPathOf } from "#articles/blog-paths.ts";
import type { Site } from "#articles/sites.ts";
import { ArticleFields } from "#components/articles/article-fields.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";

const FailureAlert = ({ failure }: { readonly failure: ArticleFailure }) => {
  const t = useTranslations("Articles.editor");

  return (
    <Alert variant="destructive">
      <AlertDescription>
        {failure._tag === "error"
          ? t(`errors.${failure.key}`, { code: "" })
          : failure.violations
              .map((violation) => t(`violations.${violation}`))
              .join(" ")}
      </AlertDescription>
    </Alert>
  );
};

const Unpublish = ({
  disabled,
  onConfirm,
}: {
  readonly disabled: boolean;
  readonly onConfirm: () => void;
}) => {
  const t = useTranslations("Articles.editor");

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={<Button type="button" variant="outline" disabled={disabled} />}
      >
        {t("unpublish")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("unpublishTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("unpublishDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {t("unpublish")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * Where the article stands, as the editor reads it. The blogs model
 * changes what a draft or a failed article says; a scheduled one goes
 * back to draft first.
 */
export const standingOf = (article: Article | undefined) => {
  const status = article?.status;
  const tag = status?._tag ?? "Draft";
  const removed = status?._tag === "Published" && status.unpublishedAt !== null;

  return {
    editable: tag === "Draft" || tag === "Failed",
    onSite: tag === "Published" && !removed,
    retriable: tag === "Failed" || tag === "Unconfirmed",
    tag,
    /** A change of its post on the site is under way. */
    changing: article?.change !== null && article?.change !== undefined,
  };
};

// What the editor tells once a request worked.
type Done =
  | "deleted"
  | "saved"
  | "scheduled"
  | "unpublishRequested"
  | "unscheduled"
  | "updateRequested";

// The requests the editor makes, each telling how it ended.
const useArticleRequests = (workspaceId: string) => {
  const workspaceHref = useWorkspaceHref();
  const t = useTranslations("Articles.editor");
  const router = useRouter();
  const [failure, setFailure] = useState<ArticleFailure | null>(null);
  const [isPending, startTransition] = useTransition();

  const run = (
    request: () => Promise<Exit.Exit<unknown, unknown> | ArticleFailure>,
    done: Done,
    after?: () => void
  ) => {
    setFailure(null);

    startTransition(async () => {
      const ended = await request();

      if (!Exit.isExit(ended)) {
        setFailure(ended);

        return;
      }

      Option.match(articleFailureOf(ended), {
        onNone: () => {
          toast.success(t(done));
          after?.();
        },
        onSome: setFailure,
      });
    });
  };

  const goTo = (path: string) => {
    router.push(workspaceHref(workspaceId, path));
  };

  return { failure, goTo, isPending, run };
};

type Standing = ReturnType<typeof standingOf>;

interface PealHandlers {
  readonly handleDelete: () => void;
  readonly handleRetry: () => void;
  readonly handleSave: () => void;
  readonly handleSend: () => void;
  readonly handleUnschedule: () => void;
}

// What may be done while the article is Peal's: saved, sent, taken back,
// sent again, deleted.
const PealActions = ({
  disabled,
  handlers,
  isNew,
  may,
  sendsNow,
  standing,
}: {
  readonly disabled: boolean;
  readonly handlers: PealHandlers;
  readonly isNew: boolean;
  readonly may: (permission: string) => boolean;
  readonly sendsNow: boolean;
  readonly standing: Standing;
}) => {
  const t = useTranslations("Articles.editor");
  const schedules = may("post:schedule");
  const writes = isNew ? may("post:create") : may("post:update");

  return (
    <>
      {standing.editable && writes ? (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={handlers.handleSave}
        >
          {t("save")}
        </Button>
      ) : null}
      {standing.editable && schedules ? (
        <Button type="button" disabled={disabled} onClick={handlers.handleSend}>
          {sendsNow ? t("sendNow") : t("schedule")}
        </Button>
      ) : null}
      {standing.tag === "Scheduled" && schedules ? (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={handlers.handleUnschedule}
        >
          {t("unschedule")}
        </Button>
      ) : null}
      {standing.retriable && schedules ? (
        <Button
          type="button"
          disabled={disabled}
          onClick={handlers.handleRetry}
        >
          {t("retry")}
        </Button>
      ) : null}
      {!isNew && standing.tag !== "Publishing" && may("post:delete") ? (
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={handlers.handleDelete}
        >
          {t("delete")}
        </Button>
      ) : null}
    </>
  );
};

// What may be done once the article is on its site, while no change of
// its post there is under way.
const SiteActions = ({
  disabled,
  onUnpublish,
  onUpdate,
}: {
  readonly disabled: boolean;
  readonly onUnpublish: () => void;
  readonly onUpdate: () => void;
}) => {
  const t = useTranslations("Articles.editor");

  return (
    <>
      <Button type="button" disabled={disabled} onClick={onUpdate}>
        {t("updateOnSite")}
      </Button>
      <Unpublish disabled={disabled} onConfirm={onUnpublish} />
    </>
  );
};

// Where the article stands, said under the actions.
const StatusNotes = ({
  article,
}: {
  readonly article: Article | undefined;
}) => {
  const t = useTranslations("Articles.editor");
  const status = article?.status;

  return (
    <>
      {status?._tag === "Published" && status.permalink !== null ? (
        <p className="text-muted-foreground text-sm">
          {t("permalink")}{" "}
          <a
            href={status.permalink}
            className="underline"
            target="_blank"
            rel="noreferrer noopener"
          >
            {status.permalink}
          </a>
        </p>
      ) : null}
      {article?.change === null || article?.change === undefined ? null : (
        <p className="text-muted-foreground text-sm">
          {t("changeUnderway", { change: article.change._tag })}
        </p>
      )}
      {status?._tag === "Unconfirmed" ? (
        <p className="text-sm">
          {status.reason === "severalOnSite"
            ? t("toCheckSeveral")
            : t("toCheckNote")}
        </p>
      ) : null}
      {status?._tag === "Failed" ? (
        <p className="text-destructive text-sm">
          {status.code === "sitePlanRequired"
            ? t("failedPlanRequired")
            : t("failedNote", { code: status.code ?? status.reason })}
        </p>
      ) : null}
    </>
  );
};

interface ArticleEditorProps {
  readonly article?: Article;
  /** The website a new article starts on: the blog it is written from. */
  readonly site: string;
  readonly permissions: readonly string[];
  readonly sites: readonly Site[];
  readonly workspaceId: string;
}

/**
 * Writes an article for one of the workspace's websites, then does what
 * follows where it stands: saved and scheduled while it is Peal's, sent
 * again once it failed, updated or taken off its site once it is there.
 * Every command goes under an id this editor keeps for its retries, so an
 * answer lost on the way sends nothing twice.
 */
export const ArticleEditor = ({
  article,
  permissions,
  site,
  sites,
  workspaceId,
}: ArticleEditorProps) => {
  const t = useTranslations("Articles.editor");
  const timeZone = browserTimeZone();

  const [draft, setDraft] = useState<ArticleDraft>(() =>
    draftOf(article, site, timeZone)
  );

  const { failure, goTo, isPending, run } = useArticleRequests(workspaceId);

  // A new article's id, drawn once, so a retry of its creation names it.
  const drawn = useMemo(() => newArticleId(), []);
  const articleId = article?.id ?? drawn;

  const standing = standingOf(article);
  const may = (permission: string) => permissions.includes(permission);
  const target = { articleId, workspaceId };

  const create = useAtomSet(createArticle, { mode: "promiseExit" });
  const edit = useAtomSet(editArticle, { mode: "promiseExit" });
  const remove = useAtomSet(deleteArticle, { mode: "promiseExit" });
  const schedule = useAtomSet(scheduleArticle, { mode: "promiseExit" });
  const unschedule = useAtomSet(unscheduleArticle, { mode: "promiseExit" });
  const retry = useAtomSet(retryArticle, { mode: "promiseExit" });
  const unpublish = useAtomSet(unpublishArticle, { mode: "promiseExit" });

  const updateOnSite = useAtomSet(updateArticleOnSite, {
    mode: "promiseExit",
  });

  const handleChange = (change: Partial<ArticleDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };

  const bodyRefused: ArticleFailure = {
    _tag: "violations",
    violations: ["bodyInvalid"],
  };

  // A new article opens at its own address once made, in its site's blog.
  const opened = () => {
    if (article === undefined) {
      goTo(articlePathOf({ id: articleId, socialAccountId: draft.site }));
    }
  };

  const saved = async () => {
    const content = contentOf(draft);

    if (Option.isNone(content)) {
      return bodyRefused;
    }

    return article === undefined
      ? await create({ ...target, content: content.value, site: draft.site })
      : await edit({ ...target, content: content.value });
  };

  const updated = async () => {
    const content = contentOf(draft);

    return Option.isNone(content)
      ? bodyRefused
      : await updateOnSite({ ...target, content: content.value });
  };

  const handleSend = () => {
    run(
      async () => {
        const when = whenOf(draft, timeZone);

        if (Option.isNone(when)) {
          return {
            _tag: "error",
            key: "InvalidTimeZone",
          } satisfies ArticleFailure;
        }

        const written: Exit.Exit<unknown, unknown> | ArticleFailure =
          await saved();

        return Exit.isExit(written) && Exit.isSuccess(written)
          ? await schedule({ ...target, when: when.value })
          : written;
      },
      "scheduled",
      opened
    );
  };

  const readOnly = standing.onSite
    ? !may("post:publish") || standing.changing
    : !standing.editable ||
      !may(article === undefined ? "post:create" : "post:update");

  const sendsNow = draft.time === "" || draft.siteStatus === "future";

  return (
    <div className="flex flex-col gap-6">
      {failure === null ? null : <FailureAlert failure={failure} />}
      <ArticleFields
        choosesSite={article === undefined}
        draft={draft}
        onChange={handleChange}
        readOnly={readOnly}
        schedules={standing.editable}
        sites={sites}
        timeZone={timeZone}
        workspaceId={workspaceId}
      />
      <p className="text-muted-foreground text-xs">{t("imagesUnavailable")}</p>
      <div className="flex flex-wrap gap-2">
        <PealActions
          disabled={isPending}
          handlers={{
            handleDelete: () => {
              run(
                async () => await remove(target),
                "deleted",
                () => {
                  goTo(blogPathOf(draft.site));
                }
              );
            },
            handleRetry: () => {
              run(async () => await retry(target), "scheduled");
            },
            handleSave: () => {
              run(saved, "saved", opened);
            },
            handleSend,
            handleUnschedule: () => {
              run(async () => await unschedule(target), "unscheduled");
            },
          }}
          isNew={article === undefined}
          may={may}
          sendsNow={sendsNow}
          standing={standing}
        />
        {standing.onSite && !standing.changing && may("post:publish") ? (
          <SiteActions
            disabled={isPending}
            onUnpublish={() => {
              run(async () => await unpublish(target), "unpublishRequested");
            }}
            onUpdate={() => {
              run(updated, "updateRequested");
            }}
          />
        ) : null}
      </div>
      <StatusNotes article={article} />
    </div>
  );
};
