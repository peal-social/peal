import { Duration } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import {
  maxAttempts,
  maxEndpoints,
  retention,
} from "peal-domain-webhooks/Limits";
import { manageWebhooks, readWebhooks } from "peal-domain-webhooks/Permissions";

import { WebhooksSettings } from "#components/webhooks/webhooks-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's webhook endpoints and their deliveries, for members who may
// read them. Changing anything takes webhooks:manage.
const WebhooksPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/webhooks">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const may = new Set(membership.permissions);

  if (!may.has(readWebhooks)) {
    notFound();
  }

  const t = await getTranslations("Webhooks");
  const mayManage = may.has(manageWebhooks);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t("description")}</p>
      <p className="text-muted-foreground text-sm">
        {t("rules", {
          attempts: maxAttempts,
          days: Duration.toDays(retention),
          max: maxEndpoints,
        })}
      </p>
      {mayManage ? null : (
        <p className="text-muted-foreground text-sm">{t("readOnly")}</p>
      )}
      <WebhooksSettings workspaceId={membership.id} mayManage={mayManage} />
    </div>
  );
};

export const generateMetadata = workspacePageTitle("webhooks");

export default WebhooksPage;
