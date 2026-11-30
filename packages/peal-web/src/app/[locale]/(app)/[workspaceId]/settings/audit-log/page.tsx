import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { AuditLog } from "#components/audit-logs/audit-log.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The workspace's audit log: what its members and keys did, through the
// API, the command line, MCP or the app, kept 90 days.
const AuditLogPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/audit-log">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const t = await getTranslations("AuditLog");

  return (
    <SettingsGroup title={t("title")} description={t("description")}>
      <AuditLog workspaceId={membership.id} />
    </SettingsGroup>
  );
};

export const generateMetadata = workspacePageTitle("auditLog");

export default AuditLogPage;
