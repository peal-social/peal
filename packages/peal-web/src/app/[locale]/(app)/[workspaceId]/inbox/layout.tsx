import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { InboxSplit } from "#components/inbox/inbox-split.tsx";
import { routing } from "#i18n/routing.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The workspace's inbox, a split view: the comments people leave under its
// published posts and its social accounts' direct messages listed beside
// the one open, for members who may read them (inbox:read; the messages,
// messages:read). Whose messages Peal reads is chosen in the settings
// (`settings/messages`, messages:manage).
const InboxLayout = async ({
  children,
  params,
}: LayoutProps<"/[locale]/[workspaceId]/inbox">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const may = new Set(membership.permissions);

  if (!may.has("inbox:read")) {
    notFound();
  }

  return (
    <InboxSplit
      mayChooseChannels={may.has("messages:manage")}
      mayReadMessages={may.has("messages:read")}
      workspaceId={membership.id}
    >
      {children}
    </InboxSplit>
  );
};

export default InboxLayout;
