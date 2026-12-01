import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { NotificationPreferencesForm } from "#components/notices/notification-preferences-form.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// Which notifications the signed-in person also receives by email, in
// every workspace's settings: they are the person's own, whichever
// workspace shows them.
const NotificationSettingsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/notifications">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me } = await viewerOf(locale, workspaceId);

  return <NotificationPreferencesForm userId={me.user.id} />;
};

export const generateMetadata = workspacePageTitle("notificationSettings");

export default NotificationSettingsPage;
