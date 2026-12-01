import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { SearchForm } from "#components/staff/search-form.tsx";
import { redirect } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { queryOf } from "#staff/paging.ts";

// A workspace opened by its id or its slug, as a member who asks for help
// gives it (the server has no staff search of workspaces yet). Its page
// holds what staff read and do of it, and leads a slug to the workspace's
// id.
const WorkspaceLookupPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/workspaces">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const search = await searchParams;
  const query = queryOf(search["query"]);

  if (query !== undefined) {
    redirect({
      href: `/admin/workspaces/${encodeURIComponent(query)}`,
      locale,
    });
  }

  const t = await getTranslations("Staff.workspaces");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("lookupDescription")}</p>
      </div>
      <SearchForm
        label={t("lookupLabel")}
        pathname="/admin/workspaces"
        query={undefined}
        submit={t("open")}
      />
    </div>
  );
};

export default WorkspaceLookupPage;
