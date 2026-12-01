import { Effect } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { connectSocialAccounts } from "peal-domain-social-accounts/Permissions";

import { ChannelsSettings } from "#components/channels/channels-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { docsUrlConfig } from "#shell/docs-url.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's channels: the accounts it posts to, the social accounts
// model's roster, read live in the browser with the member's session.
// Members with social-accounts:connect rename, turn off and on, reconnect
// and disconnect them; connecting one starts at New channel
// (`channels/new`).
const ChannelsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/channels">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const mayConnect = membership.permissions.includes(connectSocialAccounts);
  const docsUrl = await Effect.runPromise(docsUrlConfig);

  return (
    <ChannelsSettings
      workspaceId={membership.id}
      canConnect={mayConnect}
      canDisconnect={mayConnect}
      docsHref={
        docsUrl === null
          ? null
          : new URL(
              locale === "fr" ? "fr/guides/channels" : "guides/channels",
              docsUrl.endsWith("/") ? docsUrl : `${docsUrl}/`
            ).href
      }
    />
  );
};

export const generateMetadata = workspacePageTitle("channels");

export default ChannelsPage;
