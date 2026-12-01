import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { buttonVariants } from "peal-ui/components/button";

import { SearchForm } from "#components/staff/search-form.tsx";
import { StaffEntriesView } from "#components/staff/staff-entries.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { afterOf, nextPageHref, queryOf } from "#staff/paging.ts";
import { staffEntries } from "#staff/reads.ts";
import { staffRead } from "#staff/server.ts";

const pathname = "/admin/audit";

// The staff's audit log (the audit logs model's `StaffEntries`), newest
// first: every action staff took, with their reason, kept a year;
// `?query=` keeps what was done to one thing (a workspace, a link's code,
// a person's id).
const AuditPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/audit">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const search = await searchParams;
  const query = queryOf(search["query"]);
  const after = afterOf(search["after"]);
  const t = await getTranslations("Staff.audit");

  const page = await staffRead((target) =>
    staffEntries(target, query === undefined ? {} : { targetId: query }, after)
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <SearchForm label={t("searchLabel")} pathname={pathname} query={query} />
      <StaffEntriesView
        entries={page.entries}
        next={
          page.cursor === null ? null : (
            <div>
              <Link
                href={nextPageHref(pathname, page.cursor, { query })}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("older")}
              </Link>
            </div>
          )
        }
      />
    </div>
  );
};

export default AuditPage;
