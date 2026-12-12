import { Effect, Queue, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import type { Query, View } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { LogOut, Menu as MenuIcon, Shield } from "lucide";
import { icon } from "peal-ui/effect/icon";
import { uiDrawer } from "peal-ui/effect/overlays";
import { uiButton, uiLinkButton } from "peal-ui/effect/primitives";
import { uiSidebarItem, uiSidebarSection } from "peal-ui/effect/workspace/sidebar";
import { sidebarWideQuery } from "peal-ui/lib/design-tokens";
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

const StaffHeading = Html.ref("StaffHeading", "h1");

// Close the Staff mobile drawer automatically if the viewport widens past
// 880px while open, matching WorkspaceArea's sidebarWideQuery behavior.
const widenedPastSidebarStream = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.matchMedia !== "function") {
        return () => {};
      }

      const query = globalThis.matchMedia(sidebarWideQuery);
      const listener = (event: MediaQueryListEvent) => {
        if (event.matches) {
          Queue.offerUnsafe(queue, undefined);
        }
      };

      query.addEventListener("change", listener);

      if (query.matches) {
        Queue.offerUnsafe(queue, undefined);
      }

      return () => {
        query.removeEventListener("change", listener);
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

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

const StaffShellMsg = UiSchema.TaggedEnum({
  ClickedSignOut: {},
  ClosedMobile: {},
  OpenedMobile: {},
  SyncedRoute: { routeKey: Schema.String },
  WidenedPastSidebar: {},
});

const StaffShellEvent = UiSchema.TaggedEnum({
  RequestedSignOut: {},
});

export const StaffShell = Html.component({
  events: StaffShellEvent,
  message: StaffShellMsg,
  model: Schema.Struct({
    mobileOpen: Schema.Boolean,
    routeKey: Schema.String,
  }),
  name: "StaffShell",
  props: Schema.Struct({
    customSignOut: Schema.Boolean,
    locale: StaffLocaleSchema,
    pathname: Schema.String,
    title: Schema.String,
    userEmail: Schema.String,
  }),
  restore: (model) => ({ ...model, mobileOpen: false }),
  slots: ["content"],
}).make({
  init: ({ props }) => ({ mobileOpen: false, routeKey: props.pathname }),
  subscriptions: ({ model, props }) => [
    Subscription.make("staff-route", props.pathname, () =>
      Stream.make(StaffShellMsg.SyncedRoute({ routeKey: props.pathname })),
    ),
    ...(model.mobileOpen
      ? [
          Subscription.make("staff-widened-past-sidebar", "drawer-open", () =>
            widenedPastSidebarStream.pipe(Stream.as(StaffShellMsg.WidenedPastSidebar())),
          ),
        ]
      : []),
  ],
  update: {
    ClickedSignOut: ($) => $.evolve({ mobileOpen: false }).emit(StaffShellEvent.RequestedSignOut()),
    ClosedMobile: ($) => $.evolve({ mobileOpen: false }),
    OpenedMobile: ($) => $.evolve({ mobileOpen: true }),
    SyncedRoute: ($, { routeKey }) =>
      $.model.routeKey === routeKey ? $.model : $.evolve({ mobileOpen: false, routeKey }),
    WidenedPastSidebar: ($) =>
      $.model.mobileOpen
        ? $.evolve({ mobileOpen: false }).run(
            HtmlCommand.focus(StaffHeading, (found) => found).pipe(Command.asNoop),
          )
        : $.model,
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const renderNav = (closeOnFollow: boolean) =>
      h.nav
        .attr("aria-label", tr.t("Staff.nav.label"))
        .class("flex flex-col")
        .children(
          uiSidebarSection(h, {
            children: staffNav.map(([href, key]) =>
              uiSidebarItem(h, {
                active: h.props.pathname === href,
                href: localizePath(href, h.props.locale),
                label: tr.t(key),
                ...(closeOnFollow ? { onPress: StaffShellMsg.ClosedMobile() } : {}),
              }),
            ),
            title: tr.t("Staff.nav.label"),
          }),
        );

    const renderFooter = (closeOnFollow: boolean) => {
      const appLink = uiLinkButton(h, {
        className: "w-full justify-start",
        href: localizePath("/", h.props.locale),
        size: "xs",
        variant: "ghost",
      });

      return h.div.class("hairline-t flex flex-col gap-1.5 px-1 pt-2").children(
        h.p
          .class("truncate px-1.5 text-ui-xs text-ink-tertiary")
          .children(tr.t("Staff.signedInAs", { email: h.props.userEmail })),
        (closeOnFollow
          ? appLink.on("click", ({ alt, button, ctrl, meta, shift }) =>
              button !== 0 || alt || ctrl || meta || shift
                ? undefined
                : StaffShellMsg.ClosedMobile(),
            )
          : appLink
        ).children(tr.t("UserMenu.app")),
        h.props.customSignOut
          ? uiButton(h, {
              className: "w-full justify-start",
              onPress: StaffShellMsg.ClickedSignOut(),
              size: "xs",
              variant: "ghost",
            }).children(icon(h, LogOut, "size-3.5"), tr.t("UserMenu.signOut"))
          : StaffSignOutButton(h, {
              key: closeOnFollow ? "staff-sign-out-mobile" : "staff-sign-out-desktop",
              props: { locale: h.props.locale },
            }),
      );
    };

    return h.div
      .attr("data-slot", "staff-shell")
      .class("flex h-dvh flex-col overflow-hidden bg-canvas text-foreground")
      .children(
        h.div.class("flex min-h-0 flex-1 overflow-hidden sidebar:p-2").children(
          h.aside
            .attrs({
              "aria-label": tr.t("Staff.nav.label"),
              "data-slot": "workspace-rail",
            })
            .class(
              "hidden w-61 shrink-0 flex-col justify-between gap-2 overflow-y-auto pr-2 sidebar:flex",
            )
            .children(
              h.div
                .class("flex flex-col gap-2")
                .children(
                  h.div
                    .class("flex h-9 items-center gap-2 px-2 text-ui font-semibold text-foreground")
                    .children(icon(h, Shield, "size-4 text-brand"), tr.t("Staff.title")),
                  renderNav(false),
                ),
              renderFooter(false),
            ),
          uiDrawer(h, {
            closeLabel: tr.t("Shortcuts.close"),
            content: h.div
              .class("flex min-h-0 flex-1 flex-col justify-between gap-4")
              .children(renderNav(true), renderFooter(true)),
            key: "staff-mobile-drawer",
            onClose: () => StaffShellMsg.ClosedMobile(),
            open: model.mobileOpen,
            side: "left",
            title: tr.t("Staff.nav.label"),
          }),
          h.div
            .attr("data-slot", "workspace-panel")
            .class(
              "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card sidebar:hairline sidebar:rounded-xl sidebar:shadow-panel",
            )
            .children(
              h.header
                .attr("data-slot", "workspace-header")
                .class(
                  "hairline-b flex min-h-12 shrink-0 items-center justify-between gap-2 px-3 sidebar:h-(--workspace-header-height) sidebar:min-h-(--workspace-header-height) sidebar:gap-3 sidebar:px-3.5",
                )
                .children(
                  h.div.class("flex min-w-0 items-center gap-1.5").children(
                    uiButton(h, {
                      ariaLabel: tr.t("WorkspaceShell.openMenu"),
                      className: "sidebar:hidden",
                      onPress: StaffShellMsg.OpenedMobile(),
                      size: "icon-sm",
                      variant: "ghost",
                    }).children(icon(h, MenuIcon, "size-4")),
                    h.h1
                      .ref(StaffHeading)
                      .attr("tabindex", "-1")
                      .class("truncate text-ui font-medium text-foreground outline-none")
                      .children(h.props.title),
                  ),
                ),
              h.main
                .attr("data-slot", "workspace-main")
                // The page lays out its own view bar and column (`staffPage`).
                .class("relative flex min-h-0 flex-1 flex-col overflow-y-auto")
                .children(h.slots.content),
            ),
        ),
      );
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
  ...children: readonly View.Input<Msg, R>[]
) => {
  const onSignOut = options.onSignOut;

  return StaffShell(h, {
    key: "staff-shell",
    ...(onSignOut !== undefined
      ? {
          onEmit: {
            RequestedSignOut: () => onSignOut,
          },
        }
      : {}),
    props: {
      customSignOut: onSignOut !== undefined,
      locale: options.locale,
      pathname: options.pathname,
      title: options.title,
      userEmail: options.user.email,
    },
    slots: {
      content: h.div.class("contents").children(...children),
    },
  });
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
