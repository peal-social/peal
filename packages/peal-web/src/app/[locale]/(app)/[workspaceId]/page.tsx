import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { WorkspaceHome } from "#components/home/workspace-home.tsx";
import { routing } from "#i18n/routing.ts";
import { hrefOf } from "#shell/navigation.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The workspace's home: connecting channels and assistants, and a
// quickstart for an agent or an app. The question about the web app's
// measurement comes back with the measurement's port.
const WorkspaceHomePage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  return (
    <WorkspaceHome
      channelsHref={hrefOf(membership.id, "channels")}
      keysHref={
        membership.permissions.includes("apiKey:read")
          ? hrefOf(membership.id, "apiKeys")
          : null
      }
    />
  );
};

export const generateMetadata = workspacePageTitle("home");

export default WorkspaceHomePage;
