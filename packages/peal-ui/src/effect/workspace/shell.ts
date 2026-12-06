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
 * Dense keyboard-first workspace shell shared by both Workspace pages and the
 * Staff Console:
 * - `8px` `--canvas` floor gutter (`p-2`)
 * - Collapsible `232px` / `52px` left sidebar rail on desktop
 * - `uiDrawer` mobile navigation overlay
 * - Inset `rounded-xl` `--surface-1` workspace frame (`border-border` + `surface-highlight`, zero shadow)
 * - Sticky `44px` location header (`h-11`) with breadcrumb trail + right actions
 */
export const uiWorkspaceShell = <
  Msg,
  ActionsC extends View.Input<Msg, any> = undefined,
  MainC extends View.Input<Msg, any> = undefined,
  OverlayC extends View.Input<Msg, any> = undefined,
  BannerC extends View.Input<Msg, any> = undefined,
>(
  h: Html.H<Msg>,
  options: {
    readonly drawerKey: string;
    readonly title: string;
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
    readonly banner?: BannerC;
    readonly sidebar: View.Input<Msg>;
    readonly actions?: ActionsC;
    readonly main: MainC;
    readonly overlays?: OverlayC;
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
      h.div.class("flex min-h-0 flex-1 overflow-hidden p-2 gap-0").children(
        h.aside
          .attrs({
            "aria-label": options.mobileNavLabel ?? "Workspace navigation",
            "data-collapsed": isCollapsed ? "" : undefined,
            "data-slot": "workspace-rail",
          })
          .class(
            cx(
              "hidden shrink-0 flex-col overflow-hidden pr-2 transition-[width] duration-100 md:flex",
              isCollapsed ? "w-13" : "w-58",
            ),
          )
          .children(options.sidebar),
        uiDrawer(h, {
          content: h.div.class("flex flex-col gap-2").children(options.sidebar),
          key: options.drawerKey,
          onClose: () => options.onCloseMobile,
          open: options.mobileOpen,
          side: "left",
          title: options.mobileNavLabel ?? "Navigation",
        }),
        h.div
          .attr("data-slot", "workspace-panel")
          .class(
            "surface-highlight flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class(
                "flex h-11 shrink-0 items-center justify-between gap-3 border-b border-hairline-tertiary px-3",
              )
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
                      className: "hidden md:inline-flex text-ink-tertiary hover:text-foreground",
                      onPress: options.onToggleCollapsed,
                      size: "icon-xs",
                      variant: "ghost",
                    }).children(icon(h, isCollapsed ? PanelLeftOpen : PanelLeftClose, "size-3.5")),
                  ...crumbs.flatMap((crumb) => [
                    crumb.href !== undefined
                      ? h.a
                          .attr("href", crumb.href)
                          .class(
                            "truncate text-xs font-medium text-ink-tertiary transition-colors hover:text-foreground",
                          )
                          .children(crumb.label)
                      : h.span
                          .class("truncate text-xs font-medium text-ink-tertiary")
                          .children(crumb.label),
                    h.span
                      .attr("aria-hidden", "true")
                      .class("text-xs text-ink-tertiary/60")
                      .children("/"),
                  ]),
                  h.h1
                    .class("truncate text-sm font-semibold tracking-tight text-foreground")
                    .children(options.title),
                ),
                options.actions !== undefined &&
                  h.div
                    .attr("data-slot", "workspace-header-actions")
                    .class("flex shrink-0 items-center gap-1.5")
                    .children(options.actions),
              ),
            h.main
              .attr("data-slot", "workspace-main")
              .class("relative min-h-0 flex-1 overflow-y-auto")
              .children(options.main),
          ),
      ),
      options.overlays !== undefined && options.overlays,
    );
};
