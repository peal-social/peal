import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { SettingsCard } from "peal-ui/components/settings";

import { WorkspaceNameRow } from "#components/settings/rename-workspace-form.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import { WorkspaceAddressRow } from "#components/settings/workspace-address-form.tsx";
import { WorkspaceDangerZone } from "#components/settings/workspace-danger-zone.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The workspace itself: its name and its slug, for those whose role allows
// changing them, then, for its owners, deleting it. Which posts wait for
// an approval comes back with the publishing model's screens; the short
// links' default is on their own page.
const WorkspacePage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership: workspace } = await viewerOf(locale, workspaceId);
  const mayUpdate = workspace.permissions.includes("organization:update");

  return (
    <>
      <SettingsGroup>
        <SettingsCard>
          <WorkspaceNameRow
            mayChange={mayUpdate}
            name={workspace.name}
            workspaceId={workspace.id}
          />
          {mayUpdate ? (
            <WorkspaceAddressRow
              slug={workspace.slug}
              workspaceId={workspace.id}
            />
          ) : null}
        </SettingsCard>
      </SettingsGroup>
      {workspace.permissions.includes("organization:delete") ? (
        <WorkspaceDangerZone name={workspace.name} workspaceId={workspace.id} />
      ) : null}
    </>
  );
};

export const generateMetadata = workspacePageTitle("general");

export default WorkspacePage;
