import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../../tokens/cx.ts";
import { PealMarkSvg } from "../PealMarkSvg.ts";

/** Exact 7 primary navigation sections of the Peal V2 control plane. */
export type PealNavId =
  | "calendar"
  | "compose"
  | "posts"
  | "media"
  | "ads"
  | "analytics"
  | "settings";

export interface PealNavItem {
  readonly badge?: string;
  readonly href: string;
  readonly id: PealNavId;
  readonly label: string;
}

export interface WorkspaceOption {
  readonly id: string;
  readonly name: string;
  readonly planLabel: string;
}

export interface AppShellOptions<
  M,
  C extends View.Children<M> = [],
  A extends View.Children<M> = [],
> {
  readonly activeNav: PealNavId;
  readonly activeWorkspace: WorkspaceOption;
  readonly children: C;
  readonly headerActions?: A;
  readonly mobileMenuOpen: boolean;
  readonly navItems: readonly PealNavItem[];
  readonly onNavigate: (id: PealNavId) => M;
  readonly onSelectWorkspace: (workspaceId: string) => M;
  readonly onToggleMobileMenu: M;
  readonly onToggleSidebar: M;
  readonly pageSubtitle?: string;
  readonly pageTitle: string;
  readonly sidebarCollapsed: boolean;
  readonly workspaces: readonly WorkspaceOption[];
}

const navIconPaths: Readonly<Record<PealNavId, string>> = {
  ads: "M3.5 14.5l4.5-4.5 3 3 5.5-6M13.5 7h3v3",
  analytics: "M4 16V10m4 6V5.5m4 10.5v-4m4 4V8",
  calendar:
    "M4 5.5h12a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1v-9a1 1 0 011-1zm3-2v3m6-3v3M3 9.5h14",
  compose: "M4 14.5V17h2.5L15.2 8.3l-2.5-2.5L4 14.5zm7.5-7.5l2.5 2.5",
  media:
    "M3.5 5.5h13a1 1 0 011 1v7a1 1 0 01-1 1h-13a1 1 0 01-1-1v-7a1 1 0 011-1zm2 7l2.7-2.7 2.1 2.1 2-2 2.2 2.6",
  posts: "M4 6h12M4 10h12M4 14h7.5",
  settings: "M10 7a3 3 0 100 6 3 3 0 000-6zm0-3.5V5m0 10v1.5M3.5 10H5m10 0h1.5",
};

const publishingIds = new Set<PealNavId>(["calendar", "compose", "posts", "media"]);
const growthIds = new Set<PealNavId>(["ads", "analytics"]);

const renderIcon = <M>(h: Html.H<M>, d: string, className = "h-4 w-4 shrink-0") =>
  h.svg
    .class(className)
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "1.6",
      viewBox: "0 0 20 20",
    })
    .children(h.path.attr("d", d));

const renderPanelLeftIcon = <M>(h: Html.H<M>) =>
  renderIcon(h, "M4 4.5h12a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1v-9a1 1 0 011-1zm4 0v11");

const renderNavItem = <M>(
  h: Html.H<M>,
  item: PealNavItem,
  active: boolean,
  collapsed: boolean,
  onNavigate: (id: PealNavId) => M,
) =>
  h.a
    .key(item.id)
    .attrs({
      "aria-current": active ? "page" : undefined,
      href: item.href,
      title: collapsed ? item.label : undefined,
    })
    .class(
      cx(
        "group flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15",
        active
          ? "bg-zinc-200/75 font-medium text-zinc-950"
          : "font-normal text-zinc-600 hover:bg-zinc-200/45 hover:text-zinc-950",
        collapsed && "justify-center px-0",
      ),
    )
    .on("click", onNavigate(item.id), { preventDefault: true })
    .children(
      renderIcon(
        h,
        navIconPaths[item.id],
        cx(
          "h-4 w-4 shrink-0",
          active ? "text-zinc-900" : "text-zinc-400 group-hover:text-zinc-700",
        ),
      ),
      !collapsed && h.span.class("min-w-0 flex-1 truncate").children(item.label),
      !collapsed &&
        item.badge !== undefined &&
        h.span
          .class(
            cx(
              "text-[11px] font-medium tabular-nums",
              item.badge === "!" ? "text-amber-600" : "text-zinc-400",
            ),
          )
          .children(item.badge),
    );

const renderSidebarNav = <M>(
  h: Html.H<M>,
  options: {
    readonly activeNav: PealNavId;
    readonly collapsed: boolean;
    readonly navItems: readonly PealNavItem[];
    readonly onNavigate: (id: PealNavId) => M;
  },
) => {
  const publishing = options.navItems.filter((item) => publishingIds.has(item.id));
  const growth = options.navItems.filter((item) => growthIds.has(item.id));
  const settingsItem = options.navItems.find((item) => item.id === "settings");

  return h.nav
    .attr("aria-label", "Primary navigation")
    .class("flex flex-1 flex-col justify-between gap-4 overflow-y-auto px-2 py-2")
    .children(
      h.div
        .class("space-y-5")
        .children(
          h.div
            .class("space-y-0.5")
            .children(
              !options.collapsed &&
                h.p.class("px-2 pb-1 text-[11px] font-medium text-zinc-400").children("Publishing"),
              ...publishing.map((item) =>
                renderNavItem(
                  h,
                  item,
                  item.id === options.activeNav,
                  options.collapsed,
                  options.onNavigate,
                ),
              ),
            ),
          h.div
            .class("space-y-0.5")
            .children(
              !options.collapsed &&
                h.p.class("px-2 pb-1 text-[11px] font-medium text-zinc-400").children("Growth"),
              ...growth.map((item) =>
                renderNavItem(
                  h,
                  item,
                  item.id === options.activeNav,
                  options.collapsed,
                  options.onNavigate,
                ),
              ),
            ),
        ),
      settingsItem !== undefined &&
        h.div
          .class("space-y-0.5 border-t border-zinc-200/70 pt-2")
          .children(
            renderNavItem(
              h,
              settingsItem,
              settingsItem.id === options.activeNav,
              options.collapsed,
              options.onNavigate,
            ),
          ),
    );
};

const renderWorkspaceSelector = <M>(
  h: Html.H<M>,
  options: {
    readonly activeWorkspace: WorkspaceOption;
    readonly collapsed: boolean;
    readonly id: string;
    readonly onNavigateHome: M;
    readonly onSelectWorkspace: (workspaceId: string) => M;
    readonly workspaces: readonly WorkspaceOption[];
  },
) =>
  h.div
    .class(
      cx("flex h-12 shrink-0 items-center px-2.5", options.collapsed ? "justify-center" : "gap-2"),
    )
    .children(
      h.a
        .attr("href", "/calendar")
        .attr("aria-label", "Peal home")
        .class(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-zinc-200/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15",
        )
        .on("click", options.onNavigateHome, { preventDefault: true })
        .children(PealMarkSvg(h, { idPrefix: options.id, size: 22 })),
      !options.collapsed &&
        h.div.class("relative min-w-0 flex-1").children(
          h.label.attr("for", options.id).class("sr-only").children("Workspace"),
          h.select
            .attr("id", options.id)
            .class(
              "h-8 w-full appearance-none truncate rounded-md border border-transparent bg-transparent pr-6 pl-1.5 text-[13px] font-semibold tracking-[-0.01em] text-zinc-950 transition-colors hover:bg-zinc-200/50 focus:border-zinc-300 focus:bg-white focus:outline-none cursor-pointer",
            )
            .value(options.activeWorkspace.id)
            .on("change", ({ value }) => options.onSelectWorkspace(value))
            .children(
              options.workspaces.map((workspace) =>
                h.option.key(workspace.id).attr("value", workspace.id).children(workspace.name),
              ),
            ),
          renderIcon(
            h,
            "M6.5 8l3.5 3.5L13.5 8",
            "pointer-events-none absolute top-1/2 right-1.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400",
          ),
        ),
    );

/**
 * Calm minimalist shadcn `sidebar-07` + `dashboard-01` inset application shell in pure Effect UI.
 * Soft zinc outer rail, icon-collapsible sidebar, floating rounded white inset canvas,
 * and minimal breadcrumb header bar with zero visual clutter.
 */
export const AppShell = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
) =>
  h.div.class("flex min-h-screen bg-zinc-50/90 text-zinc-950").children(
    // Calm desktop sidebar rail (collapsible to icon rail)
    h.aside
      .attr("aria-label", "Workspace sidebar")
      .class(
        cx(
          "hidden md:flex md:flex-col md:shrink-0 bg-transparent transition-[width] duration-150 select-none",
          options.sidebarCollapsed ? "w-[56px]" : "w-[232px]",
        ),
      )
      .children(
        renderWorkspaceSelector(h, {
          activeWorkspace: options.activeWorkspace,
          collapsed: options.sidebarCollapsed,
          id: "workspace-switcher-desktop",
          onNavigateHome: options.onNavigate("calendar"),
          onSelectWorkspace: options.onSelectWorkspace,
          workspaces: options.workspaces,
        }),
        renderSidebarNav(h, {
          activeNav: options.activeNav,
          collapsed: options.sidebarCollapsed,
          navItems: options.navItems,
          onNavigate: options.onNavigate,
        }),
        !options.sidebarCollapsed &&
          h.div
            .class("px-3.5 py-3 text-[11px] text-zinc-500")
            .children(
              h.p
                .class("truncate font-medium text-zinc-700")
                .children(options.activeWorkspace.name),
              h.p.class("truncate text-zinc-400").children(options.activeWorkspace.planLabel),
            ),
      ),

    // Mobile sheet drawer
    options.mobileMenuOpen &&
      h.div.class("fixed inset-0 z-40 flex md:hidden").children(
        h.button
          .attrs({ "aria-label": "Close navigation drawer", type: "button" })
          .class("fixed inset-0 bg-zinc-950/30 backdrop-blur-[1px]")
          .on("click", options.onToggleMobileMenu),
        h.aside
          .attr("aria-label", "Mobile navigation")
          .class(
            "relative z-50 flex w-68 max-w-[82vw] flex-col border-r border-zinc-200 bg-zinc-50 shadow-xl",
          )
          .children(
            h.div.class("flex items-center justify-between pr-2").children(
              renderWorkspaceSelector(h, {
                activeWorkspace: options.activeWorkspace,
                collapsed: false,
                id: "workspace-switcher-mobile",
                onNavigateHome: options.onNavigate("calendar"),
                onSelectWorkspace: options.onSelectWorkspace,
                workspaces: options.workspaces,
              }),
              h.button
                .attrs({ "aria-label": "Close navigation", type: "button" })
                .class(
                  "inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 cursor-pointer",
                )
                .on("click", options.onToggleMobileMenu)
                .children(renderIcon(h, "M5.5 5.5l9 9m0-9l-9 9", "h-4 w-4")),
            ),
            renderSidebarNav(h, {
              activeNav: options.activeNav,
              collapsed: false,
              navItems: options.navItems,
              onNavigate: options.onNavigate,
            }),
            h.div
              .class("border-t border-zinc-200/70 px-4 py-3 text-[11px] text-zinc-500")
              .children(options.activeWorkspace.planLabel),
          ),
      ),

    // Floating rounded white SidebarInset canvas
    h.div
      .class(
        "flex min-w-0 flex-1 flex-col bg-white md:my-2 md:mr-2 md:rounded-xl md:border md:border-zinc-200/80 md:shadow-[0_1px_2px_rgba(0,0,0,0.03)]",
      )
      .children(
        h.header
          .class(
            "sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-zinc-100 bg-white/95 px-4 backdrop-blur-xs md:rounded-t-xl md:px-6",
          )
          .children(
            h.div.class("flex min-w-0 items-center gap-2").children(
              // Desktop sidebar collapse trigger (PanelLeft icon)
              h.button
                .attrs({
                  "aria-label": options.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
                  type: "button",
                })
                .class(
                  "hidden h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 md:inline-flex cursor-pointer",
                )
                .on("click", options.onToggleSidebar)
                .children(renderPanelLeftIcon(h)),
              // Mobile sidebar sheet trigger
              h.button
                .attrs({
                  "aria-expanded": options.mobileMenuOpen ? "true" : "false",
                  "aria-label": "Open navigation menu",
                  type: "button",
                })
                .class(
                  "inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 md:hidden cursor-pointer",
                )
                .on("click", options.onToggleMobileMenu)
                .children(renderPanelLeftIcon(h)),
              h.span.attr("aria-hidden", "true").class("h-4 w-px bg-zinc-200"),
              h.nav
                .attr("aria-label", "Breadcrumb")
                .class("flex min-w-0 items-center gap-1.5 text-[13px]")
                .children(
                  h.span
                    .class("hidden truncate text-zinc-400 sm:inline")
                    .children(options.activeWorkspace.name),
                  h.span
                    .attr("aria-hidden", "true")
                    .class("hidden text-zinc-300 sm:inline")
                    .children("/"),
                  h.h1
                    .class("truncate font-medium tracking-[-0.01em] text-zinc-950")
                    .children(options.pageTitle),
                ),
            ),
            options.headerActions !== undefined &&
              h.div.class("flex shrink-0 items-center gap-2").children(options.headerActions),
          ),
        h.main
          .class("mx-auto w-full max-w-5xl flex-1 px-4 py-6 md:px-8 md:py-7")
          .children(options.children),
      ),
  );
