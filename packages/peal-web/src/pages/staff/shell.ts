import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { Query, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { LogOut, Shield } from "lucide";
import { icon } from "peal-ui/effect/icon";
import { uiButton, uiLinkButton } from "peal-ui/effect/primitives";
import { uiSidebarItem, uiSidebarSection } from "peal-ui/effect/workspace/sidebar";
import type { AnyReadFailure } from "#api/ui-errors.ts";
import { SignOutCommand } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import { staffReadFailureAlert } from "#staff/errors.ts";
import { afterOf, nextPageHref } from "#staff/paging.ts";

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

const StaffSignOutMsg = UiSchema.TaggedEnum({
  Clicked: {},
});

const StaffSignOutButton = Html.component({
  message: StaffSignOutMsg,
  model: Schema.Struct({
    signingOut: Schema.Boolean,
  }),
  name: "StaffSignOutButton",
  props: Schema.Struct({
    locale: StaffLocaleSchema,
  }),
}).make({
  init: () => ({ signingOut: false }),
  update: {
    Clicked: ($) =>
      $.model.signingOut
        ? $.model
        : $.evolve({ signingOut: true }).run(
            SignOutCommand.make({
              redirectTo: localizePath("/login", $.props.locale),
            }).pipe(Command.asNoop),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiButton(h, {
      className: "w-full justify-start",
      disabled: model.signingOut,
      onPress: StaffSignOutMsg.Clicked(),
      size: "xs",
      variant: "ghost",
    }).children(icon(h, LogOut, "size-3.5"), tr.t("UserMenu.signOut"));
  },
});

export const staffShell = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly onSignOut?: Msg;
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
      h.div
        .class("flex min-h-0 flex-1 flex-col overflow-hidden sidebar:flex-row sidebar:p-2")
        .children(
          h.aside
            .attrs({
              "aria-label": tr.t("Staff.nav.label"),
              "data-slot": "workspace-rail",
            })
            .class(
              "hairline-b flex shrink-0 flex-col justify-between gap-2 overflow-y-auto px-3 py-2 sidebar:w-61 sidebar:border-b-0 sidebar:px-0 sidebar:py-0 sidebar:pr-2",
            )
            .children(
              h.div.class("flex flex-col gap-2").children(
                h.div
                  .class("flex h-9 items-center gap-2 px-2 text-sm font-semibold text-foreground")
                  .children(icon(h, Shield, "size-4 text-brand"), tr.t("Staff.title")),
                h.nav
                  .attr("aria-label", tr.t("Staff.nav.label"))
                  .class("max-h-36 overflow-y-auto sidebar:max-h-none")
                  .children(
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
              h.div.class("hairline-t flex flex-col gap-1.5 px-1 pt-2").children(
                h.p
                  .class("truncate px-1.5 text-ui-xs text-ink-tertiary")
                  .children(tr.t("Staff.signedInAs", { email: options.user.email })),
                uiLinkButton(h, {
                  className: "w-full justify-start",
                  href: localizePath("/", options.locale),
                  size: "xs",
                  variant: "ghost",
                }).children(tr.t("UserMenu.app")),
                options.onSignOut !== undefined
                  ? uiButton(h, {
                      className: "w-full justify-start",
                      onPress: options.onSignOut,
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, LogOut, "size-3.5"), tr.t("UserMenu.signOut"))
                  : StaffSignOutButton(h, {
                      key: "staff-sign-out",
                      props: { locale: options.locale },
                    }),
              ),
            ),
          h.div
            .attr("data-slot", "workspace-panel")
            .class(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card sidebar:hairline sidebar:rounded-xl sidebar:shadow-panel",
            )
            .children(
              h.header
                .attr("data-slot", "workspace-header")
                .class(
                  "hairline-b flex min-h-12 shrink-0 items-center justify-between gap-3 px-3.5 md:h-(--workspace-header-height) md:min-h-(--workspace-header-height)",
                )
                .children(
                  h.h1
                    .class("truncate text-ui font-medium text-foreground")
                    .children(options.title),
                ),
              h.main
                .attr("data-slot", "workspace-main")
                .class("relative flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6")
                .children(
                  h.div.class("mx-auto flex max-w-4xl flex-col gap-4").children(...children),
                ),
            ),
        ),
    );
};

/**
 * Shared footer for cursor-paged staff infinite lists (`StaffAuditPage`,
 * `StaffLegalPage`, `StaffWorkspaceWebhooksPanel`):
 * - Surfaces `more._tag === "Failed"` via `staffReadFailureAlert` with retry
 * - Renders `Posts.List.loadMore` button for `$.loadMore(...)`
 * - Renders a bookmarkable cursor link via `afterOf` + `nextPageHref`
 */
export const staffInfiniteFooter = <Msg, E extends AnyReadFailure>(
  h: Html.H<Msg>,
  options: {
    readonly kept?: Readonly<Record<string, string | undefined>> | undefined;
    readonly lastCursor: string | null | undefined;
    readonly locale: Locale;
    readonly more: Query.More<E>;
    readonly olderLabel: string;
    readonly onLoadMore: Msg;
    readonly pathname: string;
    readonly tr: Translator;
    readonly waiting: boolean;
  },
) => {
  const { kept, lastCursor, locale, more, olderLabel, onLoadMore, pathname, tr, waiting } = options;

  if (more._tag === "Failed") {
    return staffReadFailureAlert(h, more.error, {
      locale,
      onRetry: onLoadMore,
      tr,
    });
  }

  if (more._tag !== "Available" && more._tag !== "Loading") {
    return null;
  }

  const cursor = afterOf(lastCursor ?? undefined);
  const href =
    cursor === undefined ? null : nextPageHref(localizePath(pathname, locale), cursor, kept);

  return h.div.class("flex flex-wrap items-center justify-center gap-2").children(
    uiButton(h, {
      disabled: waiting || more._tag === "Loading",
      onPress: onLoadMore,
      size: "sm",
      variant: "outline",
    }).children(tr.t("Posts.List.loadMore")),
    href !== null &&
      uiLinkButton(h, {
        href,
        size: "xs",
        variant: "ghost",
      }).children(olderLabel),
  );
};
