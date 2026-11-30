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
import { changeSlug } from "#workspaces/atoms.ts";
import { isWorkspaceSlug } from "#workspaces/workspace-slug.ts";

import { InlineTextSetting } from "./inline-text-setting.tsx";

// The workspace's slug, its short name, which its addresses will go by
// once the server answers which workspace a slug names (they name its id
// until then): typed in place and saved once the person leaves the field,
// through the access model's ChangeSlug, which checks organization:update
// and that no other workspace holds it, or ever held it.
export const WorkspaceAddressRow = ({
  slug,
  workspaceId,
}: {
  readonly slug: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.address");
  const refusalText = useRefusalText();
  const change = useAtomSet(changeSlug, { mode: "promiseExit" });
  const router = useRouter();

  const save = async (chosen: string) => {
    const result = await change({ slug: chosen, workspaceId });

    if (Exit.isFailure(result)) {
      toast.error(refusalText(result));

      return false;
    }

    toast.success(t("changed", { slug: chosen }));
    router.refresh();

    return true;
  };

  return (
    <SettingsRow>
      <SettingsRowText>
        <SettingsRowLabel htmlFor="workspace-address">
          {t("label")}
        </SettingsRowLabel>
        <SettingsRowDescription id="workspace-address-hint">
          {t("description")} {t("hint")}
        </SettingsRowDescription>
      </SettingsRowText>
      <SettingsRowControl>
        <InlineTextSetting
          id="workspace-address"
          autoComplete="off"
          describedBy="workspace-address-hint"
          check={isWorkspaceSlug}
          value={slug}
          save={save}
        />
      </SettingsRowControl>
    </SettingsRow>
  );
};
