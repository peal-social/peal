import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../../tokens/cx.ts";
import { PealBadge } from "../PealBadge.ts";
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
  ads: "M4 14l4-4 3 3 5-6M14 7h2v2",
  analytics: "M4 15V9m4 6V5m4 10v-3m4 3V7",
  calendar: "M4 6h12v10H4V6zm3-3v3m6-3v3M4 10h12",
  compose: "M4 14.5V17h2.5L15 8.5 12.5 6 4 14.5zM11.5 7l2.5 2.5",
  media: "M3.5 5.5h13v10h-13v-10zm2.5 8l3-3 2.5 2.5 2-2 2.5 2.5",
  posts: "M4 6h12M4 10h12M4 14h8",
  settings: "M10 6.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zm0-3v1.5m0 10v1.5M3.5 10H5m10 0h1.5",
};

const renderNavIcon = <M>(h: Html.H<M>, id: PealNavId) =>
  h.svg
    .class("h-4 w-4 shrink-0")
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "1.6",
      viewBox: "0 0 20 20",
    })
    .children(h.path.attr("d", navIconPaths[id]));

const renderNavList = <M>(
  h: Html.H<M>,
  options: {
    readonly activeNav: PealNavId;
    readonly collapsed: boolean;
    readonly navItems: readonly PealNavItem[];
    readonly onNavigate: (id: PealNavId) => M;
  },
) =>
  h.nav
    .attr("aria-label", "Primary navigation")
    .class("flex-1 space-y-1 px-2.5 py-3")
    .children(
      options.navItems.map((item) => {
        const active = item.id === options.activeNav;

        return h.a
          .key(item.id)
          .attrs({
            "aria-current": active ? "page" : undefined,
            href: item.href,
            title: options.collapsed ? item.label : undefined,
          })
          .class(
            cx(
              "group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee]",
              active
                ? "bg-[#eef1fe] text-[#2840bd]"
                : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950",
              options.collapsed && "justify-center px-2",
            ),
          )
          .on("click", options.onNavigate(item.id), { preventDefault: true })
          .children(
            renderNavIcon(h, item.id),
            !options.collapsed && h.span.class("min-w-0 flex-1 truncate").children(item.label),
            !options.collapsed &&
              item.badge !== undefined &&
              h.span
                .class(
                  cx(
                    "rounded-full px-1.5 py-0.5 text-[11px] font-medium",
                    active ? "bg-white text-[#2840bd]" : "bg-neutral-100 text-neutral-600",
                  ),
                )
                .children(item.badge),
          );
      }),
    );

/** Responsive Peal V2 application shell with collapsible 7-item sidebar and 390px mobile drawer. */
export const AppShell = <M, C extends View.Children<M> = [], A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: AppShellOptions<M, C, A>,
) =>
  h.div.class("flex min-h-screen bg-[#fafafa] text-neutral-950").children(
    // Desktop sidebar
    h.aside
      .attr("aria-label", "Workspace sidebar")
      .class(
        cx(
          "hidden md:flex md:flex-col md:shrink-0 border-r border-neutral-200 bg-white transition-[width] duration-150",
          options.sidebarCollapsed ? "w-[68px]" : "w-60",
        ),
      )
      .children(
        h.div
          .class(
            cx(
              "flex h-14 items-center border-b border-neutral-200 px-3",
              options.sidebarCollapsed ? "justify-center" : "justify-between",
            ),
          )
          .children(
            h.a
              .attr("href", "/calendar")
              .class(
                "flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee] rounded-md",
              )
              .on("click", options.onNavigate("calendar"), { preventDefault: true })
              .children(
                PealMarkSvg(h, { idPrefix: "desktop-sidebar", size: 28 }),
                !options.sidebarCollapsed &&
                  h.span
                    .class("text-base font-semibold tracking-tight text-neutral-950")
                    .children("Peal"),
              ),
            !options.sidebarCollapsed &&
              h.button
                .attrs({
                  "aria-label": "Collapse sidebar",
                  type: "button",
                })
                .class(
                  "rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer",
                )
                .on("click", options.onToggleSidebar)
                .children("«"),
          ),
        !options.sidebarCollapsed &&
          h.div.class("border-b border-neutral-100 px-3 py-3").children(
            h.label
              .attr("for", "workspace-switcher-desktop")
              .class("block text-[11px] font-medium uppercase tracking-wider text-neutral-500")
              .children("Workspace"),
            h.div.class("mt-1.5 flex items-center gap-2").children(
              h.select
                .attr("id", "workspace-switcher-desktop")
                .class(
                  "w-full rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 text-xs font-medium text-neutral-900 focus:border-[#415eee] focus:outline-none",
                )
                .value(options.activeWorkspace.id)
                .on("change", ({ value }) => options.onSelectWorkspace(value))
                .children(
                  options.workspaces.map((workspace) =>
                    h.option.key(workspace.id).attr("value", workspace.id).children(workspace.name),
                  ),
                ),
            ),
            h.div
              .class("mt-2 flex items-center justify-between")
              .children(
                PealBadge(h, { label: options.activeWorkspace.planLabel, tone: "blue" }),
                h.span.class("text-[11px] text-neutral-500").children("English · USD"),
              ),
          ),
        renderNavList(h, {
          activeNav: options.activeNav,
          collapsed: options.sidebarCollapsed,
          navItems: options.navItems,
          onNavigate: options.onNavigate,
        }),
        options.sidebarCollapsed &&
          h.div.class("border-t border-neutral-100 p-2.5 flex justify-center").children(
            h.button
              .attrs({
                "aria-label": "Expand sidebar",
                type: "button",
              })
              .class(
                "rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer",
              )
              .on("click", options.onToggleSidebar)
              .children("»"),
          ),
      ),

    // Mobile drawer backdrop + panel
    options.mobileMenuOpen &&
      h.div.class("fixed inset-0 z-40 flex md:hidden").children(
        h.button
          .attrs({ "aria-label": "Close navigation drawer", type: "button" })
          .class("fixed inset-0 bg-neutral-950/35 backdrop-blur-[1px]")
          .on("click", options.onToggleMobileMenu),
        h.aside
          .attr("aria-label", "Mobile navigation")
          .class(
            "relative z-50 flex w-72 max-w-[85vw] flex-col border-r border-neutral-200 bg-white shadow-xl",
          )
          .children(
            h.div
              .class("flex h-14 items-center justify-between border-b border-neutral-200 px-4")
              .children(
                h.div
                  .class("flex items-center gap-2.5")
                  .children(
                    PealMarkSvg(h, { idPrefix: "mobile-drawer", size: 26 }),
                    h.span
                      .class("text-base font-semibold tracking-tight text-neutral-950")
                      .children("Peal"),
                  ),
                h.button
                  .attrs({ "aria-label": "Close navigation", type: "button" })
                  .class("rounded-md px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-100")
                  .on("click", options.onToggleMobileMenu)
                  .children("✕"),
              ),
            h.div
              .class("border-b border-neutral-100 px-4 py-3")
              .children(
                h.div
                  .class("flex items-center justify-between gap-2")
                  .children(
                    h.span
                      .class("text-xs font-semibold text-neutral-900")
                      .children(options.activeWorkspace.name),
                    PealBadge(h, { label: options.activeWorkspace.planLabel, tone: "blue" }),
                  ),
              ),
            renderNavList(h, {
              activeNav: options.activeNav,
              collapsed: false,
              navItems: options.navItems,
              onNavigate: options.onNavigate,
            }),
          ),
      ),

    // Main column
    h.div.class("flex min-w-0 flex-1 flex-col").children(
      h.header
        .class(
          "sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-white/95 px-4 py-2 backdrop-blur-xs md:px-6",
        )
        .children(
          h.div.class("flex min-w-0 items-center gap-3").children(
            h.button
              .attrs({
                "aria-expanded": options.mobileMenuOpen ? "true" : "false",
                "aria-label": "Open navigation menu",
                type: "button",
              })
              .class(
                "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 md:hidden cursor-pointer",
              )
              .on("click", options.onToggleMobileMenu)
              .children("☰"),
            h.div
              .class("min-w-0")
              .children(
                h.h1
                  .class("truncate text-base font-semibold tracking-tight text-neutral-950")
                  .children(options.pageTitle),
                options.pageSubtitle !== undefined &&
                  h.p.class("truncate text-xs text-neutral-500").children(options.pageSubtitle),
              ),
          ),
          options.headerActions !== undefined &&
            h.div.class("flex shrink-0 items-center gap-2").children(options.headerActions),
        ),
      h.main
        .class("mx-auto w-full max-w-6xl flex-1 px-4 py-5 md:px-6 md:py-6")
        .children(options.children),
    ),
  );
