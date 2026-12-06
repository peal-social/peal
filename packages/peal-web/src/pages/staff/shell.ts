import { Schema } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Shield } from "lucide";
import { icon } from "peal-ui/effect/icon";
import { uiSidebarItem, uiSidebarSection } from "peal-ui/effect/workspace/sidebar";
import type { SessionUser } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

export const StaffLocaleSchema = Schema.Literals(["en", "fr"]);

const staffNav: readonly (readonly [string, string])[] = [
  ["/admin", "Staff.nav.system"],
  ["/admin/workspaces", "Staff.nav.workspaces"],
  ["/admin/users", "Staff.nav.users"],
  ["/admin/short-links", "Staff.nav.shortLinks"],
  ["/admin/billing-accounts", "Staff.nav.billingAccounts"],
  ["/admin/contract-requests", "Staff.nav.contractRequests"],
  ["/admin/audit", "Staff.nav.audit"],
  ["/admin/rate-limits", "Staff.nav.rateLimits"],
  ["/admin/legal", "Staff.nav.legal"],
];

export const isStaffUser = (user: SessionUser | null): user is SessionUser =>
  user !== null && (user.role?.split(",").some((r) => r.trim() === "admin") ?? false);

export const staffShell = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly pathname: string;
    readonly title: string;
    readonly user: SessionUser;
  },
  ...children: readonly View.Child<Msg, R>[]
) => {
  const tr = createTranslator(options.locale);

  return h.div
    .attr("data-slot", "staff-shell")
    .class("flex h-dvh flex-col overflow-hidden bg-canvas text-foreground")
    .children(
      h.div.class("flex min-h-0 flex-1 overflow-hidden p-2").children(
        h.aside
          .attrs({
            "aria-label": tr.t("Staff.nav.label"),
            "data-slot": "workspace-rail",
          })
          .class("flex w-58 shrink-0 flex-col justify-between gap-3 overflow-y-auto pr-2")
          .children(
            h.div.class("flex flex-col gap-2").children(
              h.div
                .class("flex h-9 items-center gap-2 px-2 text-sm font-semibold text-foreground")
                .children(icon(h, Shield, "size-4 text-brand"), tr.t("Staff.title")),
              h.nav.attr("aria-label", tr.t("Staff.nav.label")).children(
                uiSidebarSection(h, {
                  children: staffNav.map(([href, key]) =>
                    uiSidebarItem(h, {
                      active: options.pathname === href,
                      href: localizePath(href, options.locale),
                      label: tr.t(key),
                    }),
                  ),
                  title: tr.t("Staff.nav.label"),
                }),
              ),
            ),
            h.p
              .class(
                "truncate border-t border-hairline-tertiary px-2 pt-2 text-xs text-ink-tertiary",
              )
              .children(tr.t("Staff.signedInAs", { email: options.user.email })),
          ),
        h.div
          .attr("data-slot", "workspace-panel")
          .class(
            "surface-highlight flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class(
                "flex h-11 shrink-0 items-center justify-between gap-3 border-b border-hairline-tertiary px-4",
              )
              .children(
                h.h1
                  .class("truncate text-sm font-semibold tracking-tight text-foreground")
                  .children(options.title),
              ),
            h.main
              .attr("data-slot", "workspace-main")
              .class("relative min-h-0 flex-1 overflow-y-auto p-6")
              .children(h.div.class("mx-auto flex max-w-4xl flex-col gap-4").children(...children)),
          ),
      ),
    );
};
