import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { RateLimitsView } from "#components/staff/system-health.tsx";
import { routing } from "#i18n/routing.ts";
import { rateLimits } from "#staff/health.ts";
import { staffRead } from "#staff/server.ts";

// The public API's rate limits (`GET /staff/rate-limits`): what this
// server allows a key or an application a minute, and the callers that
// sent the most in a minute over the last ten, those past the limit marked.
const RateLimitsPage = async ({
  params,
}: PageProps<"/[locale]/admin/rate-limits">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const limits = await staffRead(rateLimits);
  const t = await getTranslations("Staff.rateLimits");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <RateLimitsView limits={limits} />
    </div>
  );
};

export default RateLimitsPage;
