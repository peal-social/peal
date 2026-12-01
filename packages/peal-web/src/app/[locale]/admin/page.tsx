import { Effect } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { SystemHealthView } from "#components/staff/system-health.tsx";
import { routing } from "#i18n/routing.ts";
import { postsDue, serverHealth } from "#staff/health.ts";
import { staffRead } from "#staff/server.ts";

// The console's first page, the server's health: whether it can serve, its
// release, the posts overdue and due within the hour in every workspace
// (publishing's `Due`), Effect Cluster's runners and the work they have
// waiting, and the crons (`GET /staff/health`).
const SystemPage = async ({ params }: PageProps<"/[locale]/admin">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { due, health } = await staffRead((target) =>
    Effect.all({ due: postsDue(target), health: serverHealth(target) })
  );

  const t = await getTranslations("Staff.system");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <SystemHealthView due={due} health={health} />
    </div>
  );
};

export default SystemPage;
