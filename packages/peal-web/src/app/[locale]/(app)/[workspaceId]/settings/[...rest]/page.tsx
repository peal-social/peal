import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { NotAvailableYet } from "#components/not-available-yet.tsx";
import { routing } from "#i18n/routing.ts";
import { isParkedPage } from "#shell/parked-pages.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A page of a workspace's settings not on the domain models yet
// (`parkedPages`, parked.ts): "Not available yet" in the settings' frame,
// for its members. Any other address is not found.
const ParkedSettingsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/[...rest]">) => {
  const { locale, rest, workspaceId } = await params;

  if (
    !hasLocale(routing.locales, locale) ||
    !isParkedPage(["settings", ...rest])
  ) {
    notFound();
  }

  await viewerOf(locale, workspaceId);

  return <NotAvailableYet />;
};

export default ParkedSettingsPage;
