import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { buttonVariants } from "peal-ui/components/button";

import { Instant } from "#components/staff/instant.tsx";
import { SearchForm } from "#components/staff/search-form.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { queryOf } from "#staff/paging.ts";
import { staffRead } from "#staff/server.ts";
import { offsetOf, searchUsers } from "#staff/users.ts";

const pathname = "/admin/users";

// The accounts, newest first, found by their address or name: each opens
// its page. Reads only (the server's `GET /staff/users`).
const UsersPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/users">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const search = await searchParams;
  const query = queryOf(search["query"]);
  const offset = offsetOf(search["offset"]);
  const t = await getTranslations("Staff.users");
  const page = await staffRead((target) => searchUsers(target, query, offset));

  const nextQuery = new URLSearchParams();

  if (query !== undefined) {
    nextQuery.set("query", query);
  }

  if (page.nextOffset !== null) {
    nextQuery.set("offset", String(page.nextOffset));
  }

  const next =
    page.nextOffset === null ? null : `${pathname}?${nextQuery.toString()}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <SearchForm label={t("searchLabel")} pathname={pathname} query={query} />
      {page.items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("none")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {page.items.map((user) => (
            <li
              key={user.userId}
              className="flex flex-col gap-1 px-4 py-3 text-sm"
            >
              <Link
                href={`${pathname}/${encodeURIComponent(user.userId)}`}
                className="font-medium underline underline-offset-4"
              >
                {user.name ?? user.userId}
              </Link>
              <span className="text-muted-foreground">
                {user.email ?? ""}
                {user.banned ? ` · ${t("banned")}` : ""}
                {user.createdAt === null ? null : (
                  <>
                    {" · "}
                    <Instant value={user.createdAt} />
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {next === null ? null : (
        <div>
          <Link href={next} className={buttonVariants({ variant: "outline" })}>
            {t("more")}
          </Link>
        </div>
      )}
    </div>
  );
};

export default UsersPage;
