import { Html } from "effect/ui/html";
import { Shield } from "lucide";
import { icon } from "peal-ui/effect/icon";
import { uiAlert, uiCard } from "peal-ui/effect/primitives";
import type { SessionUser } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame } from "#pages/shell.ts";
import { localizePath } from "#routes.ts";

const staffLinks: readonly (readonly [string, string])[] = [
  ["/admin", "System"],
  ["/admin/workspaces", "Workspaces"],
  ["/admin/users", "Users"],
  ["/admin/short-links", "Short links"],
  ["/admin/billing-accounts", "Billing accounts"],
  ["/admin/contract-requests", "Contract requests"],
  ["/admin/audit", "Audit log"],
  ["/admin/rate-limits", "Rate limits"],
  ["/admin/legal", "Legal"],
];

export const renderStaffPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly pathname: string;
    readonly section: string;
    readonly user: SessionUser | null;
  },
) => {
  const tr = createTranslator(options.locale);

  const isStaff =
    options.user !== null &&
    (options.user.role?.split(",").some((r) => r.trim() === "admin") ?? false);

  if (!isStaff) {
    return plainFrame(
      h,
      { locale: options.locale, title: tr.t("NotFoundPage.title") },
      h.p.class("text-sm text-muted-foreground").children(tr.t("NotFoundPage.description")),
    );
  }

  return h.div.class("flex min-h-screen bg-background").children(
    h.aside.class("w-56 shrink-0 border-r border-border p-4").children(
      h.div
        .class("mb-4 flex items-center gap-2 font-semibold text-foreground")
        .children(icon(h, Shield, "size-4 text-brand"), "Staff Console"),
      h.nav
        .attr("aria-label", "Staff console")
        .class("flex flex-col gap-0.5")
        .children(
          ...staffLinks.map(([href, label]) =>
            h.a
              .key(href)
              .attr("href", localizePath(href, options.locale))
              .class(
                Html.classNames(
                  "rounded-md px-2.5 py-1.5 text-sm",
                  options.pathname === href
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                ),
              )
              .children(label),
          ),
        ),
    ),
    h.main.class("flex-1 p-6").children(
      h.div.class("mx-auto flex max-w-4xl flex-col gap-4").children(
        h.h1.class("text-lg font-semibold text-foreground").children(options.section),
        options.section === "Legal" &&
          uiAlert(h, {
            description: tr.t("Staff.legal.recorded"),
            title: tr.t("Staff.legal.recordedTitle"),
          }),
        uiCard(h).children(
          h.p
            .class("text-sm text-muted-foreground")
            .children(`${options.section} · ${options.user.email}`),
        ),
      ),
    ),
  );
};
