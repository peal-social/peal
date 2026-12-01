import { Effect } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { privacyUrlConfig } from "#billing/terms.ts";
import { WorkspaceHome } from "#components/home/workspace-home.tsx";
import { ConsentCard } from "#components/measurement/consent-controls.tsx";
import { routing } from "#i18n/routing.ts";
import { hrefOf } from "#shell/navigation.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The workspace's home: connecting channels and assistants, and a
// quickstart for an agent or an app, under the question about the web
// app's measurement while the person has not answered it (`ConsentCard`,
// which renders nothing where the app does not measure them).
const WorkspaceHomePage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const privacyUrl = await Effect.runPromise(privacyUrlConfig);

  return (
    <div className="flex flex-col gap-8">
      <ConsentCard privacyUrl={privacyUrl} />
      <WorkspaceHome
        channelsHref={hrefOf(membership.id, "channels")}
        keysHref={
          membership.permissions.includes("apiKey:read")
            ? hrefOf(membership.id, "apiKeys")
            : null
        }
      />
    </div>
  );
};

export const generateMetadata = workspacePageTitle("home");

export default WorkspaceHomePage;
