import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Menu as MenuIcon, PanelLeftClose, PanelLeftOpen } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiDrawer } from "../overlays";
import { uiButton } from "../primitives";

export interface ShellBreadcrumb {
  readonly label: string;
  readonly href?: string;
}

/**
 * Dense keyboard-first workspace shell used by workspace pages (`peal-web/src/pages/shell.ts`):
 * - `8px` `--canvas` floor gutter (`p-2`)
 * - Collapsible `244px` / `52px` left sidebar rail on desktop
 * - `uiDrawer` mobile navigation overlay
 * - Inset `rounded-xl` `--surface-1` workspace frame (`border-border` + `surface-highlight`, zero shadow)
 * - Sticky `44px` location header (`h-11`) with breadcrumb trail + right actions
 */
export const uiWorkspaceShell = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly drawerKey: string;
    readonly title: string;
    readonly breadcrumbLabel?: string;
    readonly breadcrumbs?: readonly ShellBreadcrumb[];
    readonly collapsed?: boolean;
    readonly onToggleCollapsed?: Msg;
    readonly collapseLabel?: string;
    readonly expandLabel?: string;
    readonly mobileOpen: boolean;
    readonly onOpenMobile: Msg;
    readonly onCloseMobile: Msg;
    readonly mobileNavLabel?: string;
    readonly mobileMenuLabel?: string;
    readonly banner?: View.Input<Msg, R>;
    readonly sidebar: View.Input<Msg>;
    readonly mobileSidebar?: View.Input<Msg>;
    readonly sidebarBottom?: View.Input<Msg, R>;
    readonly actions?: View.Input<Msg, R>;
    readonly main: View.Input<Msg, R>;
    readonly bottomTray?: View.Input<Msg, R>;
    readonly overlays?: View.Input<Msg, R>;
    readonly className?: string;
  },
) => {
  const isCollapsed = options.collapsed === true;
  const crumbs = options.breadcrumbs ?? [];

  return h.div
    .attrs({
      "data-collapsed": isCollapsed ? "" : undefined,
      "data-slot": "workspace-shell",
    })
    .class(cx("flex h-dvh flex-col overflow-hidden bg-canvas text-foreground", options.className))
    .children(
      options.banner !== undefined && options.banner,
      h.div
        .class(
          cx(
            "flex min-h-0 flex-1 overflow-hidden pl-2 pr-2 pt-2 gap-0 md:pl-0",
            options.bottomTray !== undefined || options.sidebarBottom !== undefined
              ? "pb-0"
              : "pb-2",
          ),
        )
        .children(
          h.aside
            .attrs({
              "aria-label": options.mobileNavLabel ?? "Workspace navigation",
              "data-collapsed": isCollapsed ? "" : undefined,
              "data-slot": "workspace-rail",
            })
            .class(
              cx(
                "hidden shrink-0 flex-col overflow-hidden transition-[width] duration-100 md:flex",
                isCollapsed ? "w-13 px-2" : "w-61 px-3",
              ),
            )
            .children(
              h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(options.sidebar),
              options.sidebarBottom !== undefined &&
                h.div
                  .attr("data-slot", "workspace-rail-bottom")
                  .class("flex h-9 shrink-0 items-center justify-between gap-1 px-0.5")
                  .children(options.sidebarBottom),
            ),
          uiDrawer(h, {
            content: options.mobileOpen
              ? h.div
                  .class("flex flex-col gap-2")
                  .children(options.mobileSidebar ?? options.sidebar)
              : false,
            key: options.drawerKey,
            onClose: () => options.onCloseMobile,
            open: options.mobileOpen,
            side: "left",
            title: options.mobileNavLabel ?? "Navigation",
          }),
          h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
            h.div
              .attr("data-slot", "workspace-panel")
              .class(
                "hairline flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-card shadow-panel",
              )
              .children(
                h.header
                  .attr("data-slot", "workspace-header")
                  .class("hairline-b flex h-11 shrink-0 items-center justify-between gap-3 px-3.5")
                  .children(
                    h.div.class("flex min-w-0 items-center gap-1.5").children(
                      uiButton(h, {
                        ariaLabel: options.mobileMenuLabel ?? "Open navigation menu",
                        className: "md:hidden",
                        onPress: options.onOpenMobile,
                        size: "icon-xs",
                        variant: "ghost",
                      }).children(icon(h, MenuIcon, "size-4")),
                      options.onToggleCollapsed !== undefined &&
                        uiButton(h, {
                          ariaLabel: isCollapsed
                            ? (options.expandLabel ?? "Expand sidebar")
                            : (options.collapseLabel ?? "Collapse sidebar"),
                          className: "hidden md:inline-flex",
                          onPress: options.onToggleCollapsed,
                          size: "icon-xs",
                          variant: "ghost",
                        }).children(
                          icon(h, isCollapsed ? PanelLeftOpen : PanelLeftClose, "size-3.5"),
                        ),
                      h.nav
                        .attrs({
                          "aria-label": options.breadcrumbLabel ?? "Where you are",
                        })
                        .class("flex min-w-0 items-center gap-1.5")
                        .children(
                          ...crumbs.flatMap((crumb) => [
                            crumb.href !== undefined
                              ? h.a
                                  .attr("href", crumb.href)
                                  .class(
                                    "truncate rounded-md px-1 py-0.5 text-ui font-medium text-ink-tertiary transition-colors duration-150 hover:bg-surface-2 hover:text-foreground",
                                  )
                                  .children(crumb.label)
                              : h.span
                                  .class("truncate text-ui font-medium text-ink-tertiary")
                                  .children(crumb.label),
                            h.span
                              .attr("aria-hidden", "true")
                              .class("text-ui-xs text-ink-tertiary/60")
                              .children("›"),
                          ]),
                          h.h1
                            .class("truncate text-ui font-medium text-foreground")
                            .children(options.title),
                        ),
                    ),
                    options.actions !== undefined &&
                      h.div
                        .attr("data-slot", "workspace-header-actions")
                        .class("flex shrink-0 items-center gap-1.5")
                        .children(options.actions),
                  ),
                h.main
                  .attr("data-slot", "workspace-main")
                  .class("relative flex min-h-0 flex-1 flex-col overflow-y-auto")
                  .children(options.main),
              ),
            options.bottomTray !== undefined &&
              h.div
                .attr("data-slot", "workspace-bottom-tray")
                .class("flex h-9 shrink-0 items-center justify-end gap-1 px-1")
                .children(options.bottomTray),
          ),
        ),
      options.overlays !== undefined && options.overlays,
    );
};
