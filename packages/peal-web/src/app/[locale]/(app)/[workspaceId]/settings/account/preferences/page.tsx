import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { SettingsCard } from "peal-ui/components/settings";

import { LanguageRow } from "#components/account/language-form.tsx";
import { TimeFormatRow } from "#components/account/time-format-form.tsx";
import { ConsentSetting } from "#components/measurement/consent-controls.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// How Peal reads for the signed-in person, in every workspace's settings:
// their language and how this browser writes times, each applied as it is
// chosen, and whether the web app may link what they do to them
// (`ConsentSetting`, which renders nothing where the app does not measure
// them).
const PreferencesPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/account/preferences">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me } = await viewerOf(locale, workspaceId);

  return (
    <SettingsGroup>
      <SettingsCard>
        <LanguageRow saved={me.user.locale} />
        <TimeFormatRow />
        <ConsentSetting />
      </SettingsCard>
    </SettingsGroup>
  );
};

export const generateMetadata = workspacePageTitle("preferences");

export default PreferencesPage;
