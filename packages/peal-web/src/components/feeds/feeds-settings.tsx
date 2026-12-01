"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { Preview } from "peal-domain-publishing/Feeds/PreviewFeed.query";
import { defaultTemplate } from "peal-domain-publishing/Feeds/Template";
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
import {
  SettingsCard,
  SettingsCardBody,
  SettingsRow,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";
import type { ReactNode, SubmitEvent } from "react";

import { newCommandId } from "#api/atoms.ts";
import { rosterAtom } from "#channels/accounts.ts";
import type { Channel } from "#channels/accounts.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import {
  changeFeed,
  createFeed,
  feedItems,
  moveFeed,
  pauseFeed,
  removeFeed,
  previewFeed,
  resumeFeed,
  workspaceFeeds,
} from "#feeds/atoms.ts";
import type { Feed, FeedDetails } from "#feeds/atoms.ts";
import { feedErrorOf } from "#feeds/feed-error.ts";
import { workspaceQueues } from "#queues/atoms.ts";
import type { Queue } from "#queues/slots.ts";

import { useFeedErrorText } from "./feed-error-text.ts";
import {
  FeedFieldsView,
  FeedItemsView,
  FeedItemView,
  FeedPreviewView,
} from "./feed-views.tsx";
import type { FeedDraft } from "./feed-views.tsx";

const emptyDraft: FeedDraft = {
  channelIds: [],
  mode: "draft",
  queueId: "",
  template: defaultTemplate,
  url: "",
};

// What a change answered: said in a toast, the refusal explained.
const useAnswered = () => {
  const explain = useFeedErrorText();

  return (exit: Exit.Exit<unknown, unknown>, done: string): boolean =>
    Option.match(feedErrorOf(exit), {
      onNone: () => {
        toast.success(done);

        return true;
      },
      onSome: (error) => {
        toast.error(explain(error));

        return false;
      },
    });
};

// Where a feed's posts go and what they say, as the form holds them.
const detailsOf = (
  draft: FeedDraft,
  channels: readonly Channel[]
): FeedDetails => ({
  // Only the channels the workspace still has: one gone is dropped.
  channelIds: draft.channelIds.filter((id) =>
    channels.some((channel) => channel.id === id)
  ),
  mode: draft.mode,
  queueId:
    draft.mode === "queue" && draft.queueId !== "" ? draft.queueId : null,
  template: draft.template,
});

// A feed's pause, resume and delete, for those who may change it.
const FeedActions = ({
  feed,
  onEdit,
  workspaceId,
}: {
  readonly feed: Feed;
  readonly onEdit: () => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Feeds");
  const pause = useAtomSet(pauseFeed, { mode: "promiseExit" });
  const resume = useAtomSet(resumeFeed, { mode: "promiseExit" });
  const remove = useAtomSet(removeFeed, { mode: "promiseExit" });
  const answered = useAnswered();
  const [busy, start] = useTransition();
  const on = { feedId: feed.id, workspaceId };

  return (
    <>
      <Button variant="outline" size="sm" onClick={onEdit}>
        {t("edit")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => {
          start(async () => {
            const pausing = feed.status === "active";

            answered(
              pausing ? await pause(on) : await resume(on),
              pausing ? t("paused") : t("resumed")
            );
          });
        }}
      >
        {feed.status === "active" ? t("pause") : t("resume")}
      </Button>
      <AlertDialog>
        <AlertDialogTrigger
          render={<Button variant="outline" size="sm" disabled={busy} />}
        >
          {t("delete")}
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("delete")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("deleteConfirm")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                start(async () => {
                  answered(await remove(on), t("deleted"));
                });
              }}
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

// What the edit form starts from: the feed as it is.
const draftOf = (feed: Feed): FeedDraft => ({
  channelIds: feed.channelIds,
  mode: feed.mode,
  queueId: feed.queueId ?? "",
  template: feed.template,
  url: feed.url,
});

// The form that changes where a feed's posts go and what they say, the
// way to put right a channel or a queue gone since; a new address moves
// the feed, which is read afresh from there.
const EditForm = ({
  channels,
  feed,
  mayQueue,
  onDone,
  queues,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly feed: Feed;
  readonly mayQueue: boolean;
  readonly onDone: () => void;
  readonly queues: readonly Queue[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Feeds");
  const change = useAtomSet(changeFeed, { mode: "promiseExit" });
  const move = useAtomSet(moveFeed, { mode: "promiseExit" });
  const answered = useAnswered();
  const [draft, setDraft] = useState(() => draftOf(feed));
  const [busy, start] = useTransition();

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const url = draft.url.trim();

    start(async () => {
      const changed = await change({
        ...detailsOf(draft, channels),
        feedId: feed.id,
        workspaceId,
      });

      const saved =
        Exit.isSuccess(changed) && url !== feed.url
          ? await move({ feedId: feed.id, url, workspaceId })
          : changed;

      if (answered(saved, t("saved"))) {
        onDone();
      }
    });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <FeedFieldsView
        channels={channels}
        disabled={busy}
        draft={draft}
        mayQueue={mayQueue}
        queues={queues}
        onChange={setDraft}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || draft.url.trim() === ""}>
          {t("save")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onDone}
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
};

// A feed's newest items, once read; nothing while they read.
const FeedItems = ({
  feedId,
  workspaceId,
}: {
  readonly feedId: string;
  readonly workspaceId: string;
}) => {
  const items = useAtomValue(feedItems(`${workspaceId} ${feedId}`));

  return AsyncResult.isSuccess(items) ? (
    <FeedItemsView items={items.value} />
  ) : null;
};

// A feed of the list, its edit form or its items shown on demand.
const FeedRow = ({
  channels,
  feed,
  highlighted,
  mayChange,
  mayQueue,
  queues,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly feed: Feed;
  readonly highlighted: boolean;
  readonly mayChange: boolean;
  readonly mayQueue: boolean;
  readonly queues: readonly Queue[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Feeds");
  const [editing, setEditing] = useState(false);
  const [showing, setShowing] = useState(false);

  return (
    <FeedItemView
      feed={feed}
      highlighted={highlighted}
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            aria-pressed={showing}
            onClick={() => {
              setShowing((open) => !open);
            }}
          >
            {t("showItems")}
          </Button>
          {mayChange ? (
            <FeedActions
              feed={feed}
              workspaceId={workspaceId}
              onEdit={() => {
                setEditing((open) => !open);
              }}
            />
          ) : null}
        </>
      }
      items={
        editing ? (
          <EditForm
            channels={channels}
            feed={feed}
            mayQueue={mayQueue}
            queues={queues}
            workspaceId={workspaceId}
            onDone={() => {
              setEditing(false);
            }}
          />
        ) : (
          showing && <FeedItems feedId={feed.id} workspaceId={workspaceId} />
        )
      }
    />
  );
};

// The last preview's answer, none before one is asked.
type Previewed = Exit.Exit<Preview, unknown> | null;

// What a preview answered: the posts the address would make, or why it
// could not be read or was refused.
const PreviewAnswer = ({
  exit,
}: {
  readonly exit: Exit.Exit<Preview, unknown>;
}) => {
  const t = useTranslations("Feeds");
  const explain = useFeedErrorText();

  if (Exit.isFailure(exit)) {
    return (
      <p role="alert" className="text-sm">
        {Option.match(feedErrorOf(exit), {
          onNone: () => t("failed"),
          onSome: explain,
        })}
      </p>
    );
  }

  return exit.value._tag === "Read" ? (
    <FeedPreviewView items={exit.value.items} title={exit.value.title} />
  ) : (
    <p role="alert" className="text-sm">
      {t("errors.unreadable", { reason: exit.value.failure })}
    </p>
  );
};

// The form that adds an address as a feed, under an id made once per
// feed, so a retry is the same feed.
const CreateForm = ({
  channels,
  mayQueue,
  queues,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly mayQueue: boolean;
  readonly queues: readonly Queue[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Feeds");
  const create = useAtomSet(createFeed, { mode: "promiseExit" });
  const answered = useAnswered();
  const preview = useAtomSet(previewFeed, { mode: "promiseExit" });
  const [draft, setDraft] = useState(emptyDraft);
  const [previewed, setPreviewed] = useState<Previewed>(null);
  const [feedId, setFeedId] = useState(newCommandId);
  const [busy, start] = useTransition();

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    start(async () => {
      const added = answered(
        await create({
          ...detailsOf(draft, channels),
          feedId,
          url: draft.url.trim(),
          workspaceId,
        }),
        t("added")
      );

      if (added) {
        setDraft(emptyDraft);
        setFeedId(newCommandId());
      }
    });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <FeedFieldsView
        channels={channels}
        disabled={busy}
        draft={draft}
        mayQueue={mayQueue}
        queues={queues}
        onChange={setDraft}
      />
      {draft.mode === "queue" ? (
        <p className="text-sm">{t("queueWarning")}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || draft.url.trim() === ""}>
          {t("add")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || draft.url.trim() === ""}
          onClick={() => {
            start(async () => {
              const exit = await preview({
                template: draft.template,
                url: draft.url.trim(),
                workspaceId,
              });

              setPreviewed(exit);
            });
          }}
        >
          {t("preview")}
        </Button>
      </div>
      {previewed === null ? null : <PreviewAnswer exit={previewed} />}
    </form>
  );
};

// The list's section: what a feed does and, to a member who may only
// read them, that changing them takes another role; then its card.
const FeedsGroup = ({
  children,
  mayChange,
}: {
  readonly children: ReactNode;
  readonly mayChange: boolean;
}) => {
  const t = useTranslations("Feeds");

  return (
    <SettingsGroup
      title={t("listTitle")}
      description={
        mayChange ? t("description") : `${t("description")} ${t("readOnly")}`
      }
    >
      {children}
    </SettingsGroup>
  );
};

// The page once the workspace's feeds, channels and queues are known.
const Loaded = ({
  highlighted,
  mayChange,
  mayQueue,
  workspaceId,
}: {
  readonly highlighted: string | null;
  readonly mayChange: boolean;
  readonly mayQueue: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Feeds");
  const feedsAtom = workspaceFeeds(workspaceId);
  const channelsAtom = rosterAtom(workspaceId);
  const feeds = useAtomValue(feedsAtom);
  const channels = useAtomValue(channelsAtom);
  const reloadFeeds = useAtomRefresh(feedsAtom);
  const reloadChannels = useAtomRefresh(channelsAtom);

  // A queue is a choice, not a need: none while they load or cannot be read.
  const queues = Option.getOrElse(
    AsyncResult.value(useAtomValue(workspaceQueues(workspaceId))),
    (): readonly Queue[] => []
  );

  if (AsyncResult.isFailure(feeds) || AsyncResult.isFailure(channels)) {
    return (
      <FeedsGroup mayChange={mayChange}>
        <SettingsLoadFailed
          onRetry={() => {
            reloadFeeds();
            reloadChannels();
          }}
        />
      </FeedsGroup>
    );
  }

  if (!(AsyncResult.isSuccess(feeds) && AsyncResult.isSuccess(channels))) {
    return (
      <FeedsGroup mayChange={mayChange}>
        <SettingsLoading />
      </FeedsGroup>
    );
  }

  return (
    <>
      <FeedsGroup mayChange={mayChange}>
        {feeds.value.items.length === 0 ? (
          <SettingsCard>
            <SettingsRow>
              <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
            </SettingsRow>
          </SettingsCard>
        ) : (
          <SettingsCard>
            <ul className="divide-y">
              {feeds.value.items.map((feed) => (
                <FeedRow
                  key={feed.id}
                  channels={channels.value}
                  feed={feed}
                  highlighted={feed.id === highlighted}
                  mayChange={mayChange}
                  mayQueue={mayQueue}
                  queues={queues}
                  workspaceId={workspaceId}
                />
              ))}
            </ul>
          </SettingsCard>
        )}
      </FeedsGroup>
      {mayChange ? (
        <SettingsGroup title={t("createTitle")}>
          <SettingsCard>
            <SettingsCardBody>
              <CreateForm
                channels={channels.value}
                mayQueue={mayQueue}
                queues={queues}
                workspaceId={workspaceId}
              />
            </SettingsCardBody>
          </SettingsCard>
        </SettingsGroup>
      ) : null}
    </>
  );
};

/**
 * The workspace's feeds: what a feed does, then the list with each
 * feed's state; for those who may make posts, a form to add an address,
 * and to change, pause, resume or delete each. Reading an address before
 * it is added, and what became of a feed's items, wait for the model's
 * reads.
 */
export const FeedsSettings = (props: {
  readonly highlighted: string | null;
  readonly mayChange: boolean;
  readonly mayQueue: boolean;
  readonly workspaceId: string;
}) =>
  useHydrated() ? (
    <Loaded {...props} />
  ) : (
    <FeedsGroup mayChange={props.mayChange}>
      <SettingsLoading />
    </FeedsGroup>
  );
