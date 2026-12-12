import type { Renderer, View } from "effect/ui";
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
 * - the `48px` icon rail (`rail`, `uiRail`) at the start, full height, from
 *   `640px` up; below `640px` the bottom tab bar (`bottomBar`, `uiBottomBar`)
 *   floats in its place and the frame keeps room under the panel for it
 * - wider than `880px` (`sidebar:`), the `244px` contextual sidebar beside the
 *   rail, hidden while `collapsed` (`⌘\`, `[`), and an `8px` `--canvas`
 *   gutter above and after the panel (`sidebar:pt-2 sidebar:pr-2`); below it
 *   the `36px` bottom tray when there is one, otherwise `8px`
 * - `uiDrawer` holding the contextual sidebar at `880px` and narrower, opened
 *   from the header
 * - Inset `rounded-xl` `--surface-1` workspace panel (hairline + `--shadow-panel`)
 *   wider than `880px`, full-bleed beside the rail at `880px` and narrower
 * - Sticky `43px` location header (`--workspace-header-height`) with breadcrumb
 *   trail + right actions; its `h1` takes focus from script (`tabindex="-1"`,
 *   `headingRef`) when what had it goes away, such as the drawer's menu button
 *   once the window is wider than `880px`
 */
export const uiWorkspaceShell = <Msg, R = never, RT = never>(
  h: Html.H<Msg>,
  options: {
    readonly drawerKey: string;
    readonly title: View.Input<Msg, RT>;
    /**
     * The title is an identifier (a post's "POST-A7A7"): `text-ui-id`, at
     * weight `450`, instead of `small` at weight `500`.
     */
    readonly titleIsIdentifier?: boolean;
    /**
     * Drawn in the `h1` after the title, such as a post's first line: it
     * truncates first, so the title keeps its width.
     */
    readonly titleDetail?: View.Input<Msg, R>;
    /** Drawn right after the breadcrumb, such as a page's ⋯ menu. */
    readonly titleAccessory?: View.Input<Msg, R>;
    readonly breadcrumbLabel?: string;
    readonly breadcrumbs?: readonly ShellBreadcrumb[];
    /** The contextual sidebar is hidden wider than `880px` (the rail stays). */
    readonly collapsed?: boolean;
    readonly onToggleCollapsed?: Msg;
    readonly collapseLabel?: string;
    readonly expandLabel?: string;
    readonly mobileOpen: boolean;
    readonly onOpenMobile: Msg;
    readonly onCloseMobile: Msg;
    /** Forwarded from the mobile drawer's `Settled` event (`false` once faded out). */
    readonly onSettledMobile?: (open: boolean) => Msg;
    /** The contextual sidebar's name: its landmark's and the drawer's title. */
    readonly mobileNavLabel?: string;
    readonly mobileMenuLabel?: string;
    readonly banner?: View.Input<Msg, R>;
    /** The icon rail (`uiRail`), from `640px` up. */
    readonly rail?: View.Input<Msg, R>;
    /** The bottom tab bar (`uiBottomBar`), below `640px`. */
    readonly bottomBar?: View.Input<Msg, R>;
    /** The contextual sidebar wider than `880px`. */
    readonly sidebar: View.Input<Msg, R>;
    /** The drawer's content at `880px` and narrower, the sidebar when left out. */
    readonly mobileSidebar?: View.Input<Msg, R>;
    readonly actions?: View.Input<Msg, R>;
    readonly main: View.Input<Msg, R>;
    readonly bottomTray?: View.Input<Msg, R>;
    readonly overlays?: View.Input<Msg, R>;
    readonly className?: string;
    /** The page heading (`h1`), for a caller that moves focus to it. */
    readonly headingRef?: Renderer.Ref<HTMLHeadingElement>;
  },
) => {
  const isCollapsed = options.collapsed === true;
  const crumbs = options.breadcrumbs ?? [];
  const hasBottomBar = options.bottomBar !== undefined;

  return h.div
    .attrs({
      "data-collapsed": isCollapsed ? "" : undefined,
      "data-slot": "workspace-shell",
    })
    .class(cx("flex h-dvh flex-col overflow-hidden bg-canvas text-foreground", options.className))
    .children(
      options.banner !== undefined && options.banner,
      h.div
        .attr("data-slot", "workspace-frame")
        .class(
          cx(
            "flex min-h-0 flex-1 overflow-hidden",
            // Below 640px the bottom tab bar floats over the frame's foot:
            // its 56px, 12px under it and the safe area stay clear.
            hasBottomBar && "max-sm:pb-(--bottom-bar-clearance)",
          ),
        )
        .children(
          options.rail,
          h.aside
            .attrs({
              "aria-label": options.mobileNavLabel ?? "Workspace navigation",
              "data-collapsed": isCollapsed ? "" : undefined,
              "data-slot": "context-sidebar",
            })
            .class(
              cx("hidden w-61 shrink-0 flex-col overflow-hidden", !isCollapsed && "sidebar:flex"),
            )
            .children(options.sidebar),
          uiDrawer(h, {
            // Drawn whatever the state: the kit keeps the drawer in the page
            // only while it shows, so its content stays through the fade-out.
            content: h.div
              .class("flex min-h-0 flex-1 flex-col gap-2")
              .children(options.mobileSidebar ?? options.sidebar),
            key: options.drawerKey,
            onClose: () => options.onCloseMobile,
            ...(options.onSettledMobile !== undefined
              ? { onSettled: options.onSettledMobile }
              : {}),
            open: options.mobileOpen,
            side: "left",
            title: options.mobileNavLabel ?? "Navigation",
          }),
          h.div
            .class(
              cx(
                "flex min-h-0 min-w-0 flex-1 flex-col sidebar:pt-2 sidebar:pr-2",
                options.bottomTray === undefined && "sidebar:pb-2",
                // With the contextual sidebar hidden the panel keeps an 8px
                // gutter from the rail too.
                isCollapsed && "sidebar:pl-2",
              ),
            )
            .children(
              h.div
                .attr("data-slot", "workspace-panel")
                .class(
                  "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card sidebar:hairline sidebar:rounded-xl sidebar:shadow-panel",
                )
                .children(
                  h.header
                    .attr("data-slot", "workspace-header")
                    .class(
                      "hairline-b flex min-h-12 shrink-0 items-center justify-between gap-2 px-3 md:h-(--workspace-header-height) md:min-h-(--workspace-header-height) md:gap-3 md:px-3.5",
                    )
                    .children(
                      h.div.class("flex min-w-0 items-center gap-1.5").children(
                        uiButton(h, {
                          ariaLabel: options.mobileMenuLabel ?? "Open navigation menu",
                          className: "sidebar:hidden",
                          onPress: options.onOpenMobile,
                          size: "icon-sm",
                          variant: "ghost",
                        }).children(icon(h, MenuIcon, "size-4")),
                        options.onToggleCollapsed !== undefined &&
                          uiButton(h, {
                            ariaLabel: isCollapsed
                              ? (options.expandLabel ?? "Expand sidebar")
                              : (options.collapseLabel ?? "Collapse sidebar"),
                            className: "not-sidebar:hidden",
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
                                      "max-w-24 truncate rounded-md px-1 py-0.5 sm:shrink-0 text-ui font-medium text-ink-tertiary transition-colors duration-150 hover:bg-surface-2 hover:text-foreground sm:max-w-none",
                                    )
                                    .children(crumb.label)
                                : h.span
                                    .class(
                                      "max-w-24 truncate text-ui font-medium text-ink-tertiary sm:max-w-none sm:shrink-0",
                                    )
                                    .children(crumb.label),
                              h.span
                                .attr("aria-hidden", "true")
                                .class("shrink-0 text-ui-xs text-ink-tertiary/60")
                                .children("›"),
                            ]),
                            (options.headingRef === undefined ? h.h1 : h.h1.ref(options.headingRef))
                              .attr("tabindex", "-1")
                              .class(
                                cx(
                                  "text-foreground outline-none",
                                  options.titleDetail === undefined
                                    ? "truncate"
                                    : "flex min-w-0 items-center gap-1.5",
                                ),
                              )
                              .children(
                                h.span
                                  .class(
                                    cx(
                                      options.titleDetail !== undefined && "shrink-0",
                                      options.titleIsIdentifier === true
                                        ? "text-ui-id"
                                        : "text-ui font-medium",
                                    ),
                                  )
                                  .children(options.title),
                                options.titleDetail,
                              ),
                          ),
                        options.titleAccessory,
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
                  .class(
                    cx(
                      "hairline-t h-9 shrink-0 items-center justify-end gap-1 px-2 sidebar:border-t-0 sidebar:px-1",
                      hasBottomBar ? "hidden sm:flex" : "flex",
                    ),
                  )
                  .children(options.bottomTray),
            ),
        ),
      options.bottomBar,
      options.overlays !== undefined && options.overlays,
    );
};
