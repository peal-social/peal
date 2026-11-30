import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { ShortLinksSettings } from "#components/short-links/short-links-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The workspace's short links: whether new posts shorten their links, which
// owners and admins choose, then the links its posts went out with and
// their clicks, each link's by day.
const ShortLinksPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/short-links">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  return (
    <ShortLinksSettings
      mayChange={membership.permissions.includes("organization:update")}
      workspaceId={membership.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("shortLinks");

export default ShortLinksPage;
