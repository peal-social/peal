import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { connectSocialAccounts } from "peal-domain-social-accounts/Permissions";

import { NewChannel } from "#components/channels/new-channel.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// Where a member picks a platform and connects an account on it. The
// platforms this server connects load in the browser, with the member's
// session.
const NewChannelPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/channels/new">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  return (
    <NewChannel
      workspaceId={membership.id}
      canConnect={membership.permissions.includes(connectSocialAccounts)}
    />
  );
};

export const generateMetadata = workspacePageTitle("channels");

export default NewChannelPage;
