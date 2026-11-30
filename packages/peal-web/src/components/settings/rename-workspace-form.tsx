"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit } from "effect";
import { useTranslations } from "next-intl";
import {
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";
import { toast } from "peal-ui/components/toast";

import { useRefusalText } from "#components/refusal-line.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { renameWorkspace } from "#workspaces/atoms.ts";

import { InlineTextSetting } from "./inline-text-setting.tsx";

// The workspace's name, typed in place and saved once the person leaves the
// field, through the access model's RenameWorkspace, which checks
// organization:update. Without it, the name is shown and said who may
// change it.
export const WorkspaceNameRow = ({
  mayChange,
  name,
  workspaceId,
}: {
  readonly mayChange: boolean;
  readonly name: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.general");
  const refusalText = useRefusalText();
  const rename = useAtomSet(renameWorkspace, { mode: "promiseExit" });
  const router = useRouter();

  const save = async (chosen: string) => {
    const result = await rename({ name: chosen, workspaceId });

    if (Exit.isFailure(result)) {
      toast.error(refusalText(result));

      return false;
    }

    toast.success(t("renamed", { name: chosen }));
    router.refresh();

    return true;
  };

  return (
    <SettingsRow>
      <SettingsRowText>
        <SettingsRowLabel htmlFor={mayChange ? "workspace-name" : undefined}>
          {t("title")}
        </SettingsRowLabel>
        <SettingsRowDescription id="workspace-name-hint">
          {mayChange ? t("description") : t("readOnly")}
        </SettingsRowDescription>
      </SettingsRowText>
      <SettingsRowControl>
        {mayChange ? (
          <InlineTextSetting
            id="workspace-name"
            autoComplete="organization"
            describedBy="workspace-name-hint"
            value={name}
            save={save}
          />
        ) : (
          <span className="text-sm">{name}</span>
        )}
      </SettingsRowControl>
    </SettingsRow>
  );
};
