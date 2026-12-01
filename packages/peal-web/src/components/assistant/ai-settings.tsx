"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import {
  SettingsCard,
  SettingsCardBody,
  SettingsRow,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";
import { useState, useTransition } from "react";

import {
  connectProvider,
  disconnectProvider,
  setModel,
  unsetModel,
  workspaceProviders,
} from "#assistant/atoms.ts";
import {
  connectionErrorKey,
  connectionFailureOf,
  connectionRequestOf,
  connectionsOf,
  draftOf,
} from "#assistant/connections.ts";
import type {
  ConnectionErrorKey,
  SavedConnection,
} from "#assistant/connections.ts";
import {
  choicesOf,
  modelErrorKey,
  modelFailureOf,
  providerChoicesFor,
  startingModelOf,
} from "#assistant/models.ts";
import type { UseChoice } from "#assistant/models.ts";
import { connectable, takesModel } from "#assistant/provider-catalogue.ts";
import type { ProviderId } from "#assistant/provider-catalogue.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";

import {
  ConnectDialogView,
  ConnectionFormView,
  ConnectionRowView,
} from "./connection-views.tsx";
import { ModelRowView } from "./model-row-views.tsx";
import type { ModelChoice } from "./model-row-views.tsx";
import { useProviderName } from "./provider-fields.tsx";

// A provider's form, saved or new; saving or removing reads the providers
// again, which closes its dialog.
const ConnectionForm = ({
  onSaved,
  options,
  provider,
  saved,
  workspaceId,
}: {
  /** Called once the provider is saved. */
  readonly onSaved?: () => void;
  readonly options: readonly ProviderId[] | null;
  readonly provider: ProviderId;
  readonly saved: SavedConnection | null;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.connections");
  const nameOf = useProviderName();
  const save = useAtomSet(connectProvider, { mode: "promiseExit" });
  const remove = useAtomSet(disconnectProvider, { mode: "promiseExit" });
  const [draft, setDraft] = useState(() => draftOf(saved, provider));
  const [error, setError] = useState<ConnectionErrorKey | null>(null);
  const [saving, startSaving] = useTransition();
  const [removing, startRemoving] = useTransition();

  return (
    <ConnectionFormView
      draft={draft}
      error={error}
      options={options}
      removing={removing}
      saved={saved}
      saving={saving}
      onChange={(next) => {
        setDraft(next);
        setError(null);
      }}
      onRemove={() => {
        setError(null);
        startRemoving(async () => {
          const exit = await remove({ provider: draft.provider, workspaceId });

          if (Exit.isSuccess(exit)) {
            toast.success(t("removed", { name: nameOf(draft.provider) }));

            return;
          }

          setError(connectionErrorKey(connectionFailureOf(exit)));
        });
      }}
      onSave={() => {
        setError(null);

        const checked = connectionRequestOf(draft);

        if (checked._tag === "Refused") {
          setError(checked.key);

          return;
        }

        startSaving(async () => {
          const exit = await save({ request: checked.request, workspaceId });

          if (Exit.isSuccess(exit)) {
            // The key is never kept in the page once saved.
            setDraft({ ...draft, apiKey: "" });
            toast.success(t("saved", { name: nameOf(draft.provider) }));
            onSaved?.();

            return;
          }

          setError(connectionErrorKey(connectionFailureOf(exit)));
        });
      }}
    />
  );
};

// One use's row: a provider chosen with a model the catalogue suggests is
// saved at once; one that suggests none waits for the model typed.
const ModelRow = ({
  chosen,
  connections,
  workspaceId,
}: {
  readonly chosen: UseChoice;
  readonly connections: readonly SavedConnection[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Assistant.models");
  const nameOf = useProviderName();
  const choose = useAtomSet(setModel, { mode: "promiseExit" });
  const leave = useAtomSet(unsetModel, { mode: "promiseExit" });
  const [pending, setPending] = useState<ModelChoice | null>(null);
  const [busy, startBusy] = useTransition();
  const { capability } = chosen;
  const use = t(`uses.${capability}`);
  const shown: ModelChoice = pending ?? chosen;

  const failed = (exit: Exit.Exit<unknown, unknown>) => {
    toast.error(t(`errors.${modelErrorKey(modelFailureOf(exit))}`, { use }));
  };

  const saveModel = async (
    provider: ProviderId,
    model: string | null
  ): Promise<boolean> => {
    const exit = await choose({
      model,
      provider,
      use: capability,
      workspaceId,
    });

    if (Exit.isSuccess(exit)) {
      setPending(null);
      toast.success(
        model === null
          ? t("savedProvider", { provider: nameOf(provider), use })
          : t("saved", { model, provider: nameOf(provider), use })
      );

      return true;
    }

    failed(exit);

    return false;
  };

  return (
    <ModelRowView
      busy={busy}
      capability={capability}
      chosen={shown}
      providers={providerChoicesFor(capability, connections)}
      serverModel={chosen.serverModel}
      onModel={async (model) =>
        shown.provider === null
          ? await Promise.resolve(false)
          : await saveModel(shown.provider, model)
      }
      onProvider={(provider) => {
        startBusy(async () => {
          if (provider === null) {
            setPending(null);

            const exit = await leave({ use: capability, workspaceId });

            if (Exit.isSuccess(exit)) {
              toast.success(
                chosen.serverModel
                  ? t("unsetServer", { use })
                  : t("unsetOff", { use })
              );

              return;
            }

            failed(exit);

            return;
          }

          if (!takesModel(capability)) {
            await saveModel(provider, null);

            return;
          }

          const model = startingModelOf(provider, capability, chosen);

          if (model === null) {
            // Nothing to suggest: the field asks for the model.
            setPending({ model: null, provider });

            return;
          }

          await saveModel(provider, model);
        });
      }}
    />
  );
};

const Loading = ({
  description,
  title,
}: {
  readonly description: string;
  readonly title: string;
}) => (
  <SettingsGroup title={title} description={description}>
    <SettingsCard>
      <SettingsCardBody>
        <SettingsLoading />
      </SettingsCardBody>
    </SettingsCard>
  </SettingsGroup>
);

/**
 * The assistant's settings page, read once it has hydrated (the live read
 * takes the visitor's cookies), for members with assistant:configure: the
 * providers the workspace connected, each a row, with **Connect a
 * provider** at the section's end; then the model for each use, each a
 * row. Both come from the assistant model's `Providers` view.
 */
export const AiSettings = ({
  workspaceId,
}: {
  readonly workspaceId: string;
}) => {
  const connectionsT = useTranslations("Assistant.connections");
  const modelsT = useTranslations("Assistant.models");
  const hydrated = useHydrated();
  const result = useAtomValue(workspaceProviders(workspaceId));
  const refresh = useAtomRefresh(workspaceProviders(workspaceId));
  const providersTitle = connectionsT("title");
  const providersDescription = connectionsT("description");
  const modelsTitle = modelsT("title");
  const modelsDescription = modelsT("description");
  const [connecting, setConnecting] = useState(false);

  // A new form after each save, so the dialog opens again empty.
  const [round, setRound] = useState(0);

  const closeConnecting = () => {
    setConnecting(false);
    setRound((done) => done + 1);
  };

  if (!hydrated || AsyncResult.isInitial(result)) {
    return (
      <>
        <Loading title={providersTitle} description={providersDescription} />
        <Loading title={modelsTitle} description={modelsDescription} />
      </>
    );
  }

  if (!AsyncResult.isSuccess(result)) {
    return (
      <SettingsGroup title={providersTitle} description={providersDescription}>
        <SettingsCard>
          <SettingsCardBody>
            <SettingsLoadFailed onRetry={refresh} />
          </SettingsCardBody>
        </SettingsCard>
      </SettingsGroup>
    );
  }

  const connected = connectionsOf(result.value?.connections ?? {});
  const models = choicesOf(result.value?.choices ?? {});
  const offered = connectable(connected.map(({ provider }) => provider));
  const [first] = offered;

  return (
    <>
      <SettingsGroup
        title={providersTitle}
        description={providersDescription}
        actions={
          <ConnectDialogView
            disabled={first === undefined}
            onOpenChange={setConnecting}
            open={connecting}
          >
            {first === undefined ? null : (
              <ConnectionForm
                key={round}
                onSaved={closeConnecting}
                options={offered}
                provider={first}
                saved={null}
                workspaceId={workspaceId}
              />
            )}
          </ConnectDialogView>
        }
      >
        <SettingsCard>
          {connected.length === 0 ? (
            <SettingsRow>
              <SettingsRowDescription>
                {connectionsT("none")}
              </SettingsRowDescription>
            </SettingsRow>
          ) : (
            connected.map((connection) => (
              <ConnectionRowView
                key={`${connection.provider}@${connection.baseUrl}`}
                connection={connection}
              >
                <ConnectionForm
                  options={null}
                  provider={connection.provider}
                  saved={connection}
                  workspaceId={workspaceId}
                />
              </ConnectionRowView>
            ))
          )}
        </SettingsCard>
      </SettingsGroup>
      <SettingsGroup title={modelsTitle} description={modelsDescription}>
        <SettingsCard>
          {models.map((chosen) => (
            <ModelRow
              key={`${chosen.capability}@${String(chosen.provider)}@${String(chosen.model)}`}
              chosen={chosen}
              connections={connected}
              workspaceId={workspaceId}
            />
          ))}
        </SettingsCard>
      </SettingsGroup>
    </>
  );
};
