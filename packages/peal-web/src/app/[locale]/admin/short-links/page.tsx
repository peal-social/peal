import { DateTime } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isShortCode } from "peal-domain-short-links/Link/Link.id";
import { OversightState } from "peal-domain-short-links/Link/Oversight.view";

import { staffView } from "#api/staff.ts";
import { Instant } from "#components/staff/instant.tsx";
import { SearchForm } from "#components/staff/search-form.tsx";
import { Fact, Section } from "#components/staff/section.tsx";
import { ShortLinkSwitch } from "#components/staff/short-link-switch.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { queryOf } from "#staff/paging.ts";
import { staffRead } from "#staff/server.ts";
import { shortLinkCodeOf } from "#staff/short-link-code.ts";

const pathname = "/admin/short-links";

// A short link named by its code, or its whole address, as the short
// links model's staff see it (`Oversight`): where it leads, whose post
// holds it, and the last time staff turned it off or on, with their
// reason; then the switch, which asks for a reason too.
const ShortLinksPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/short-links">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const search = await searchParams;
  const query = queryOf(search["query"]);
  const code = query === undefined ? "" : shortLinkCodeOf(query);
  const t = await getTranslations("Staff.shortLinks");

  let shown = null;

  if (query !== undefined && !isShortCode(code)) {
    shown = <p className="text-muted-foreground">{t("notACode")}</p>;
  } else if (query !== undefined) {
    const link = await staffRead((target) =>
      staffView(target, {
        key: code,
        model: "short-links",
        name: "Oversight",
        state: OversightState,
      })
    );

    shown =
      link === null || link._tag === "Unknown" ? (
        <p className="text-muted-foreground">{t("unknown")}</p>
      ) : (
        <Section title={t("linkTitle", { code })}>
          <div className="flex flex-col gap-6">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Fact label={t("destination")}>
                <span className="break-all">{link.destination}</span>
              </Fact>
              <Fact label={t("workspace")}>
                <Link
                  href={`/admin/workspaces/${encodeURIComponent(link.workspaceId)}`}
                  className="font-mono underline underline-offset-4"
                >
                  {link.workspaceId}
                </Link>
              </Fact>
              <Fact label={t("post")}>
                <code className="font-mono">{link.postId}</code>
              </Fact>
              <Fact label={t("socialAccount")}>
                <code className="font-mono">{link.socialAccountId}</code>
              </Fact>
              <Fact label={t("created")}>
                <Instant value={DateTime.formatIso(link.createdAt)} />
              </Fact>
              {link.lastSwitch === null ? null : (
                <Fact label={t("lastSwitch")}>
                  {t("switchedBy", {
                    by: link.lastSwitch.by,
                    disabled: String(link.lastSwitch.disabled),
                  })}{" "}
                  <Instant value={DateTime.formatIso(link.lastSwitch.at)} />
                  {": "}
                  {link.lastSwitch.reason}
                </Fact>
              )}
            </dl>
            <ShortLinkSwitch
              key={code}
              code={code}
              status={{
                disabled: link.disabledAt !== null,
                disabledAt:
                  link.disabledAt === null
                    ? null
                    : DateTime.formatIso(link.disabledAt),
              }}
            />
          </div>
        </Section>
      );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <SearchForm label={t("searchLabel")} pathname={pathname} query={query} />
      {shown}
    </div>
  );
};

export default ShortLinksPage;
