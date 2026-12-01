import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { AiSettings } from "#components/assistant/ai-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The assistant's settings: the AI providers the workspace connects with
// its own keys, and the model it uses for each use, for members with
// assistant:configure (owners and admins).
const AssistantSettingsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/assistant">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes("assistant:configure")) {
    notFound();
  }

  return <AiSettings workspaceId={membership.id} />;
};

export const generateMetadata = workspacePageTitle("assistant");

export default AssistantSettingsPage;
