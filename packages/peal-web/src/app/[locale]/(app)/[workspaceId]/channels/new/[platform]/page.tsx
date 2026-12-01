import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { ChannelPlatformSchema } from "peal-contract/platform";
import { connectSocialAccounts } from "peal-domain-social-accounts/Permissions";

import { NewChannel } from "#components/channels/new-channel.tsx";
import { routing } from "#i18n/routing.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The platform an address names, or none for a word no channel connects to.
const platformOf = (word: string) =>
  ChannelPlatformSchema.literals.find((platform) => platform === word);

export { platformPageTitle as generateMetadata } from "#shell/page-title.ts";

// One platform's form, under Channels › New channel in the breadcrumb;
// with `?account=`, it connects that channel again.
const ChannelPlatformPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/channels/new/[platform]">) => {
  const { locale, platform: word, workspaceId } = await params;
  const platform = platformOf(word);

  if (!hasLocale(routing.locales, locale) || platform === undefined) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  return (
    <NewChannel
      workspaceId={membership.id}
      canConnect={membership.permissions.includes(connectSocialAccounts)}
      platform={platform}
    />
  );
};

export default ChannelPlatformPage;
