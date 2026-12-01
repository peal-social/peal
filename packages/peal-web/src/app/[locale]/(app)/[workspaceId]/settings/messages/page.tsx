import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { MessageSettingsPanel } from "#components/inbox/message-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// Whose direct messages Peal reads, and which applications may read them,
// for members who manage them (messages:manage), each switched in
// person. The inbox lists the conversations.
const MessageSettingsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/messages">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes("messages:manage")) {
    notFound();
  }

  return <MessageSettingsPanel workspaceId={membership.id} />;
};

export const generateMetadata = workspacePageTitle("messages");

export default MessageSettingsPage;
