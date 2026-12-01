import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { readSocialAccounts } from "peal-domain-social-accounts/Permissions";

import { PlatformsScreen } from "#components/platforms/platforms-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// PealAPI's Platforms page, for members who may read the workspace's
// social accounts: not found otherwise.
const PlatformsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/platforms">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes(readSocialAccounts)) {
    notFound();
  }

  return <PlatformsScreen workspaceId={membership.id} />;
};

export const generateMetadata = workspacePageTitle("platforms");

export default PlatformsPage;
