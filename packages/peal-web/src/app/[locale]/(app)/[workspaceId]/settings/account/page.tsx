import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";

import { accountFacts } from "#auth/account-facts.ts";
import { needsPassword } from "#auth/password-state.ts";
import { DeleteAccount } from "#components/account/delete-account.tsx";
import { ExportDataRow } from "#components/account/export-data.tsx";
import { ProfileNameRow } from "#components/account/profile-form.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The signed-in person's profile, in every workspace's settings: their
// address and name, then their rights over their data, what cannot be
// undone last. Closing the account is the access model's `CloseAccount`.
// The copy of one's data and what the law keeps of a closed account have
// no read on this server yet: the export row says so, and the closing
// says nothing of a legal hold.
const ProfilePage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/account">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me } = await viewerOf(locale, workspaceId);
  const { user } = me;
  const t = await getTranslations("AccountSettings");
  const settings = await getTranslations("Settings");
  const passwordless = needsPassword(await accountFacts());

  return (
    <>
      <SettingsGroup>
        <SettingsCard>
          <SettingsRow>
            <SettingsRowText>
              <SettingsRowLabel>{t("profile.email")}</SettingsRowLabel>
              <SettingsRowDescription>
                {t("profile.emailHint")}
              </SettingsRowDescription>
            </SettingsRowText>
            <SettingsRowControl>
              <span className="text-sm">{user.email}</span>
            </SettingsRowControl>
          </SettingsRow>
          <ProfileNameRow name={user.name} />
        </SettingsCard>
      </SettingsGroup>
      <SettingsGroup title={t("export.title")}>
        <SettingsCard>
          <ExportDataRow inPerson={me.impersonatedBy === null} />
        </SettingsCard>
      </SettingsGroup>
      <SettingsGroup title={settings("dangerZone")}>
        <SettingsCard>
          <SettingsRow>
            <SettingsRowText>
              <SettingsRowLabel>{t("delete.title")}</SettingsRowLabel>
              <SettingsRowDescription>
                {passwordless
                  ? `${t("delete.description")} ${t("password.neededFirst")}`
                  : t("delete.description")}
              </SettingsRowDescription>
            </SettingsRowText>
            {passwordless || me.impersonatedBy !== null ? null : (
              <SettingsRowControl>
                <DeleteAccount
                  email={user.email}
                  legalHold={null}
                  userId={user.id}
                />
              </SettingsRowControl>
            )}
          </SettingsRow>
        </SettingsCard>
      </SettingsGroup>
    </>
  );
};

export const generateMetadata = workspacePageTitle("account");

export default ProfilePage;
