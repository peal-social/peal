import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { CommentRulesSettings } from "#components/comment-rules/comment-rules-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's comment rules (the inbox model's automations), for
// members who read the inbox (inbox:read); starting, pausing and stopping
// one takes inbox:reply.
const CommentRulesPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/comment-rules">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes("inbox:read")) {
    notFound();
  }

  return (
    <CommentRulesSettings
      mayChange={membership.permissions.includes("inbox:reply")}
      workspaceId={membership.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("commentRules");

export default CommentRulesPage;
