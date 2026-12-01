"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { limits } from "peal-domain-publishing/Saved/Saved.aggregate";
import { Button } from "peal-ui/components/button";
import {
  SettingsCard,
  SettingsCardBody,
  SettingsRow,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useId, useMemo, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import { newCommandId } from "#api/atoms.ts";
import { rosterAtom } from "#channels/accounts.ts";
import type { Channel } from "#channels/accounts.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { DeleteSavedItem } from "#components/settings/delete-saved-item.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import { browserTimeZone, timeZoneChoices } from "#posts/zoned-time.ts";
import {
  createQueue,
  deleteQueue,
  updateQueue,
  workspaceQueues,
} from "#queues/atoms.ts";
import {
  previewOf,
  queueDetailsOf,
  queueDraftOf,
  timetableChanged,
  unavailableOf,
} from "#queues/slots.ts";
import type { Queue, QueueDraft } from "#queues/slots.ts";
import { savedItemErrorOf } from "#settings/saved-item-error.ts";
import type { SavedItemError } from "#settings/saved-item-error.ts";

import { QueueReshuffle } from "./queue-reshuffle.tsx";
import {
  QueueFieldsView,
  QueueItemView,
  UpcomingSlotsView,
} from "./queue-views.tsx";

/** How many coming slots a queue shows where it is listed. */
const shownSlots = 3;

// Every zone to choose from, the browser's and the queue's first.
const useZones = (zone: string) =>
  useMemo(() => timeZoneChoices(browserTimeZone(), zone), [zone]);

// A queue's coming slots, worked out from the times its posts hold.
const Upcoming = ({ queue }: { readonly queue: Queue }) => (
  <UpcomingSlotsView
    timeZone={queue.timeZone}
    upcoming={{
      _tag: "loaded",
      preview: previewOf(queue, DateTime.nowUnsafe(), shownSlots),
    }}
  />
);

// A queue's form: everything it holds, saved together.
const EditForm = ({
  channels,
  onClose,
  onSaved,
  queue,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly onClose: () => void;
  /** Saved: whether the save gave the queue other times or another zone. */
  readonly onSaved: (retimed: boolean) => void;
  readonly queue: Queue;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Queues");
  const settings = useTranslations("Settings");
  const update = useAtomSet(updateQueue, { mode: "promiseExit" });
  const [error, setError] = useState<SavedItemError | null>(null);
  const [isPending, startTransition] = useTransition();

  const [draft, setDraft] = useState<QueueDraft>(() =>
    queueDraftOf(queue, channels)
  );

  const zones = useZones(queue.timeZone);
  const details = queueDetailsOf(draft);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isNone(details)) {
      return;
    }

    startTransition(async () => {
      const exit = await update({
        ...details.value,
        queueId: queue.id,
        workspaceId,
      });

      Option.match(savedItemErrorOf(exit, true), {
        onNone: () => {
          toast.success(t("saved"));
          onSaved(timetableChanged(queue, draft));
        },
        onSome: setError,
      });
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <QueueFieldsView
        channels={channels}
        draft={draft}
        dropped={unavailableOf(queue, channels).length}
        error={error}
        disabled={isPending}
        idPrefix={queue.id}
        zones={zones}
        onChange={setDraft}
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          disabled={isPending || Option.isNone(details)}
          focusableWhenDisabled
        >
          {isPending ? settings("saving") : t("save")}
        </Button>
        <Button variant="outline" disabled={isPending} onClick={onClose}>
          {settings("cancel")}
        </Button>
      </div>
    </form>
  );
};

// One queue, with its form once the member opened it.
const QueueRow = ({
  channels,
  mayManage,
  mayReshuffle,
  queue,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly mayManage: boolean;
  readonly mayReshuffle: boolean;
  readonly queue: Queue;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Queues");
  const nameId = useId();
  const remove = useAtomSet(deleteQueue, { mode: "promiseExit" });
  const [editing, setEditing] = useState(false);
  // Its times changed at a save: its waiting posts may be moved onto them.
  const [retimed, setRetimed] = useState(false);

  const actions = mayManage ? (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-describedby={nameId}
        aria-expanded={editing}
        onClick={() => {
          setEditing(!editing);
        }}
      >
        {t("edit")}
      </Button>
      <DeleteSavedItem
        describedBy={nameId}
        kind="queue"
        title={t("deleteTitle", { name: queue.name })}
        description={t("deleteDescription")}
        deleted={t("deleted")}
        remove={async () => await remove({ queueId: queue.id, workspaceId })}
      />
    </>
  ) : undefined;

  return (
    <QueueItemView
      channels={channels}
      queue={queue}
      nameId={nameId}
      upcoming={<Upcoming queue={queue} />}
      actions={actions}
    >
      {editing ? (
        <EditForm
          channels={channels}
          queue={queue}
          workspaceId={workspaceId}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={(changed) => {
            setEditing(false);
            setRetimed(retimed || changed);
          }}
        />
      ) : null}
      {retimed && mayReshuffle ? (
        <QueueReshuffle queue={queue} workspaceId={workspaceId} />
      ) : null}
    </QueueItemView>
  );
};

const emptyDraft = (timeZone: string): QueueDraft => ({
  channelIds: [],
  isDefault: false,
  name: "",
  slots: [],
  timeZone,
});

// A new queue: a name, a zone (the browser's to start with), its slots and
// channels. Its id is made once per queue, so a retry is the same queue.
const CreateForm = ({
  channels,
  workspaceId,
}: {
  readonly channels: readonly Channel[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Queues");
  const create = useAtomSet(createQueue, { mode: "promiseExit" });
  const [error, setError] = useState<SavedItemError | null>(null);
  const [isPending, startTransition] = useTransition();
  const [queueId, setQueueId] = useState(newCommandId);

  const [draft, setDraft] = useState<QueueDraft>(() =>
    emptyDraft(browserTimeZone())
  );

  const zones = useZones(draft.timeZone);
  const details = queueDetailsOf(draft);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isNone(details)) {
      return;
    }

    startTransition(async () => {
      const exit = await create({ ...details.value, queueId, workspaceId });

      if (Exit.isSuccess(exit)) {
        setError(null);
        setQueueId(newCommandId());
        setDraft(emptyDraft(draft.timeZone));
        toast.success(t("created"));
      } else {
        setError(
          Option.getOrElse(
            savedItemErrorOf(exit, true),
            (): SavedItemError => ({ key: "unknown" })
          )
        );
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <QueueFieldsView
        channels={channels}
        draft={draft}
        dropped={0}
        error={error}
        disabled={isPending}
        idPrefix="new"
        zones={zones}
        onChange={setDraft}
      />
      <div>
        <Button
          type="submit"
          disabled={isPending || Option.isNone(details)}
          focusableWhenDisabled
        >
          {isPending ? t("creating") : t("create")}
        </Button>
      </div>
    </form>
  );
};

// The page once the workspace's queues and channels are known.
const Loaded = ({
  mayManage,
  mayReshuffle,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly mayReshuffle: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Queues");
  const queuesAtom = workspaceQueues(workspaceId);
  const channelsAtom = rosterAtom(workspaceId);
  const queues = useAtomValue(queuesAtom);
  const channels = useAtomValue(channelsAtom);
  const reloadQueues = useAtomRefresh(queuesAtom);
  const reloadChannels = useAtomRefresh(channelsAtom);

  if (AsyncResult.isFailure(queues) || AsyncResult.isFailure(channels)) {
    return (
      <SettingsLoadFailed
        onRetry={() => {
          reloadQueues();
          reloadChannels();
        }}
      />
    );
  }

  if (!(AsyncResult.isSuccess(queues) && AsyncResult.isSuccess(channels))) {
    return <SettingsLoading />;
  }

  return (
    <>
      <SettingsGroup
        title={t("listTitle")}
        description={
          // What a queue is and how its slots are taken, then, to those who
          // may only read, why they cannot change one.
          [
            t("description"),
            t("rules", { max: limits.queue }),
            ...(mayManage ? [] : [t("readOnly")]),
          ].join(" ")
        }
      >
        <SettingsCard>
          {queues.value.length === 0 ? (
            <SettingsRow>
              <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
            </SettingsRow>
          ) : (
            <ul className="divide-y">
              {queues.value.map((queue) => (
                <QueueRow
                  key={queue.id}
                  channels={channels.value}
                  mayManage={mayManage}
                  mayReshuffle={mayReshuffle}
                  queue={queue}
                  workspaceId={workspaceId}
                />
              ))}
            </ul>
          )}
        </SettingsCard>
      </SettingsGroup>
      {mayManage ? (
        <SettingsGroup title={t("createTitle")}>
          <SettingsCard>
            <SettingsCardBody>
              <CreateForm channels={channels.value} workspaceId={workspaceId} />
            </SettingsCardBody>
          </SettingsCard>
        </SettingsGroup>
      ) : null}
    </>
  );
};

/**
 * The workspace's queues: the list with each queue's coming slots, and
 * for those who may change posts a form to add one, and to change or
 * delete each. Saving a queue moves none of its posts: once its times
 * changed, those who may schedule are offered to move its waiting posts
 * onto them (`QueueReshuffle`).
 */
export const QueuesSettings = ({
  mayManage,
  mayReshuffle,
  workspaceId,
}: {
  readonly mayManage: boolean;
  /** Whether the member may move the posts a queue placed (post:schedule). */
  readonly mayReshuffle: boolean;
  readonly workspaceId: string;
}) => {
  const hydrated = useHydrated();

  return (
    <div className="flex flex-col gap-8">
      {hydrated ? (
        <Loaded
          mayManage={mayManage}
          mayReshuffle={mayReshuffle}
          workspaceId={workspaceId}
        />
      ) : (
        <SettingsLoading />
      )}
    </div>
  );
};
