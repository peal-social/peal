import { getTranslations } from "next-intl/server";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";

import { DeleteWorkspace } from "#components/settings/delete-workspace.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";

/** What cannot be undone, last on the workspace's settings: deleting it, for its owners. */
export const WorkspaceDangerZone = async ({
  name,
  workspaceId,
}: {
  readonly name: string;
  readonly workspaceId: string;
}) => {
  const t = await getTranslations("WorkspaceSettings.delete");
  const settings = await getTranslations("Settings");

  return (
    <SettingsGroup title={settings("dangerZone")}>
      <SettingsCard>
        <SettingsRow>
          <SettingsRowText>
            <SettingsRowLabel>{t("title")}</SettingsRowLabel>
            <SettingsRowDescription>{t("description")}</SettingsRowDescription>
          </SettingsRowText>
          <SettingsRowControl>
            <DeleteWorkspace name={name} workspaceId={workspaceId} />
          </SettingsRowControl>
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  );
};
