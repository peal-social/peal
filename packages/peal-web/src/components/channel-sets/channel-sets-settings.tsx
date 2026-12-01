"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { limits } from "peal-domain-publishing/Saved/Saved.aggregate";
import { Button } from "peal-ui/components/button";
import {
  SettingsCard,
  SettingsCardBody,
  SettingsRow,
  SettingsRowDescription,
  SettingsSection,
  SettingsSectionDescription,
  SettingsSectionHeader,
  SettingsSectionTitle,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import {
  createChannelSet,
  deleteChannelSet,
  updateChannelSet,
  workspaceChannelSets,
} from "#channel-sets/atoms.ts";
import {
  channelSetDetailsOf,
  editableChannelIds,
  missingChannels,
} from "#channel-sets/selection.ts";
import type { ChannelSet } from "#channel-sets/selection.ts";
import { rosterAtom } from "#channels/accounts.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { DeleteSavedItem } from "#components/settings/delete-saved-item.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import { socialChannelsOf } from "#posts/shapes.ts";
import type { SocialChannel } from "#posts/shapes.ts";
import { savedItemErrorOf } from "#settings/saved-item-error.ts";
import type { SavedItemError } from "#settings/saved-item-error.ts";

import {
  ChannelSetFieldsView,
  ChannelSetItemView,
} from "./channel-set-views.tsx";
import type { ChannelSetDraft } from "./channel-set-views.tsx";

// A set's form: its name and channels, saved together. The options the
// set keeps stay with the channels it keeps.
const EditForm = ({
  channels,
  onClose,
  set,
  workspaceId,
}: {
  readonly channels: readonly SocialChannel[];
  readonly onClose: () => void;
  readonly set: ChannelSet;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelSets");
  const settings = useTranslations("Settings");
  const update = useAtomSet(updateChannelSet, { mode: "promiseExit" });
  const [error, setError] = useState<SavedItemError | null>(null);
  const [isPending, startTransition] = useTransition();

  const [draft, setDraft] = useState<ChannelSetDraft>(() => ({
    channelIds: editableChannelIds(set, channels),
    name: set.name,
  }));

  const details = channelSetDetailsOf(
    draft.name,
    draft.channelIds,
    set.options
  );

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isNone(details)) {
      return;
    }

    startTransition(async () => {
      const exit = await update({
        details: details.value,
        setId: set.id,
        workspaceId,
      });

      Option.match(savedItemErrorOf(exit), {
        onNone: () => {
          toast.success(t("saved"));
          onClose();
        },
        onSome: setError,
      });
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <ChannelSetFieldsView
        channels={channels}
        draft={draft}
        dropped={missingChannels(set, channels).length}
        error={error}
        disabled={isPending}
        idPrefix={set.id}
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

// One set, with its form once the member opened it.
const SetRow = ({
  channels,
  mayManage,
  set,
  workspaceId,
}: {
  readonly channels: readonly SocialChannel[];
  readonly mayManage: boolean;
  readonly set: ChannelSet;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelSets");
  const nameId = useId();
  const remove = useAtomSet(deleteChannelSet, { mode: "promiseExit" });
  const [editing, setEditing] = useState(false);

  return (
    <ChannelSetItemView
      channels={channels}
      set={set}
      nameId={nameId}
      {...(mayManage
        ? {
            actions: (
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
                  kind="channelSet"
                  title={t("deleteTitle", { name: set.name })}
                  description={t("deleteDescription")}
                  deleted={t("deleted")}
                  remove={async () =>
                    await remove({
                      setId: set.id,
                      workspaceId,
                    })
                  }
                />
              </>
            ),
          }
        : {})}
    >
      {editing ? (
        <EditForm
          channels={channels}
          set={set}
          workspaceId={workspaceId}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </ChannelSetItemView>
  );
};

// A new set: a name, and the channels ticked.
const CreateForm = ({
  channels,
  workspaceId,
}: {
  readonly channels: readonly SocialChannel[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelSets");
  const create = useAtomSet(createChannelSet, { mode: "promiseExit" });
  const [error, setError] = useState<SavedItemError | null>(null);
  const [isPending, startTransition] = useTransition();

  const [draft, setDraft] = useState<ChannelSetDraft>({
    channelIds: [],
    name: "",
  });

  const details = channelSetDetailsOf(draft.name, draft.channelIds, []);

  // The set's id, made once per save, so a retry is the same set.
  const [newSetId, setNewSetId] = useState(() =>
    globalThis.crypto.randomUUID()
  );

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isNone(details)) {
      return;
    }

    startTransition(async () => {
      const exit = await create({
        details: details.value,
        setId: newSetId,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        setNewSetId(globalThis.crypto.randomUUID());
        setError(null);
        setDraft({ channelIds: [], name: "" });
        toast.success(t("created"));
      } else {
        setError(
          Option.getOrElse(savedItemErrorOf(exit), (): SavedItemError => ({
            key: "unknown",
          }))
        );
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <ChannelSetFieldsView
        channels={channels}
        draft={draft}
        dropped={0}
        error={error}
        disabled={isPending}
        idPrefix="new"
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

// The page once the workspace's channels and sets are known.
const Loaded = ({
  mayManage,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ChannelSets");
  const setsAtom = workspaceChannelSets(workspaceId);
  const channelsAtom = rosterAtom(workspaceId);
  const sets = useAtomValue(setsAtom);
  const channels = useAtomValue(channelsAtom);
  const reloadSets = useAtomRefresh(setsAtom);
  const reloadChannels = useAtomRefresh(channelsAtom);

  if (AsyncResult.isFailure(sets) || AsyncResult.isFailure(channels)) {
    return (
      <SettingsLoadFailed
        onRetry={() => {
          reloadSets();
          reloadChannels();
        }}
      />
    );
  }

  if (!(AsyncResult.isSuccess(sets) && AsyncResult.isSuccess(channels))) {
    return <SettingsLoading />;
  }

  return (
    <>
      <SettingsSection aria-labelledby="channel-sets-title">
        <SettingsSectionHeader>
          <div className="min-w-0 flex-1">
            <SettingsSectionTitle id="channel-sets-title">
              {t("listTitle")}
            </SettingsSectionTitle>
            <SettingsSectionDescription>
              {t("description")} {t("rules", { max: limits.set })}
              {mayManage ? null : <> {t("readOnly")}</>}
            </SettingsSectionDescription>
          </div>
        </SettingsSectionHeader>
        <SettingsCard>
          {sets.value.length === 0 ? (
            <SettingsRow>
              <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
            </SettingsRow>
          ) : (
            <ul className="divide-y">
              {sets.value.map((set) => (
                <SetRow
                  key={set.id}
                  channels={socialChannelsOf(channels.value)}
                  mayManage={mayManage}
                  set={set}
                  workspaceId={workspaceId}
                />
              ))}
            </ul>
          )}
        </SettingsCard>
      </SettingsSection>
      {mayManage ? (
        <SettingsSection aria-labelledby="create-channel-set-title">
          <SettingsSectionHeader>
            <SettingsSectionTitle id="create-channel-set-title">
              {t("createTitle")}
            </SettingsSectionTitle>
          </SettingsSectionHeader>
          <SettingsCard>
            <SettingsCardBody>
              <CreateForm
                channels={socialChannelsOf(channels.value)}
                workspaceId={workspaceId}
              />
            </SettingsCardBody>
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </>
  );
};

/**
 * The workspace's channel sets: the list, under what sets are for, their
 * limits and, to a member who may not change posts, why nothing can be
 * changed; then for those who may change
 * posts a form to add one, and to change or delete each.
 */
export const ChannelSetsSettings = ({
  mayManage,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const hydrated = useHydrated();

  return hydrated ? (
    <Loaded mayManage={mayManage} workspaceId={workspaceId} />
  ) : (
    <SettingsLoading />
  );
};
