import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  ArrowLeft,
  ArrowRightLeft,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  ChevronRight,
  Film,
  FileText,
  FolderOpen,
  HelpCircle,
  Home,
  Inbox,
  KeyRound,
  LogOut,
  Megaphone,
  Menu as MenuIcon,
  Minus,
  PenSquare,
  Plus,
  Radio,
  Search,
  Settings,
  Shield,
  Sparkles,
  Users,
  Webhook,
  X,
} from "lucide";
import type { IconNode } from "lucide";
import { icon } from "peal-ui/effect/icon";
import { pealMark } from "peal-ui/effect/peal-mark";
import { uiButton, uiKbd, uiLinkButton, uiThemeToggle } from "peal-ui/effect/primitives";
import type { ThemePreference } from "peal-ui/lib/theme";
import type { SessionUser } from "#app-context.ts";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import { crumbHrefOf, navigationOf } from "#shell/navigation.ts";
import type { Navigation, Page } from "#shell/navigation.ts";

export { pealMark } from "peal-ui/effect/peal-mark";

/** Centered plain frame for auth, legal, OAuth, and public pages. */
export const plainFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: Locale;
    readonly path?: string;
    readonly title?: string;
    readonly subtitle?: string;
    readonly wide?: boolean;
  },
  content: View.Content<Msg, R>,
) =>
  h.div
    .class("flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10")
    .children(
      h.main.class(Html.classNames("w-full", options.wide ? "max-w-2xl" : "max-w-sm")).children(
        h.div
          .class("mb-6 flex flex-col items-center gap-2 text-center")
          .children(
            h.a
              .attr("href", localizePath("/", options.locale))
              .class("inline-flex items-center gap-2 font-semibold text-foreground")
              .children(pealMark(h, "size-7"), h.span("Peal")),
            options.title !== undefined &&
              h.h1
                .class("mt-2 text-xl font-semibold tracking-tight text-foreground")
                .children(options.title),
            options.subtitle !== undefined &&
              h.p.class("text-sm text-muted-foreground").children(options.subtitle),
          ),
        h.div
          .class(
            "surface-highlight rounded-xl border border-border bg-card p-6 text-sm text-card-foreground",
          )
          .children(content),
        h.div
          .class("mt-5 flex items-center justify-center gap-3 text-xs text-muted-foreground")
          .children(
            h.a
              .attr("href", localizePath(options.path ?? "/login", "en"))
              .class(
                Html.classNames(
                  "hover:text-foreground",
                  options.locale === "en" && "font-medium text-foreground",
                ),
              )
              .children("English"),
            h.span.attr("aria-hidden", "true").children("·"),
            h.a
              .attr("href", localizePath(options.path ?? "/login", "fr"))
              .class(
                Html.classNames(
                  "hover:text-foreground",
                  options.locale === "fr" && "font-medium text-foreground",
                ),
              )
              .children("Français"),
          ),
      ),
    );

/** Setup frame for `/` (first workspace) and `/create` (no sidebar, no bottom bar). */
export const setupFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly user: SessionUser;
    readonly backHref: string | null;
    readonly onSignOut: Msg;
  },
  content: View.Content<Msg, R>,
) =>
  h.div.class("flex min-h-screen flex-col bg-background").children(
    h.header
      .class("flex h-14 items-center justify-between border-b border-border/60 px-6")
      .children(
        h.div.class("flex items-center gap-3").children(
          pealMark(h, "size-6"),
          h.span.class("text-sm font-semibold text-foreground").children("Peal"),
          options.backHref !== null &&
            h.a
              .attr("href", localizePath(options.backHref, options.locale))
              .class(
                "ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground",
              )
              .children(icon(h, ArrowLeft, "size-3.5"), options.tr.t("AppPage.back")),
        ),
        h.div.class("flex items-center gap-3 text-xs text-muted-foreground").children(
          h.span(options.user.email),
          uiButton(h, {
            onPress: options.onSignOut,
            size: "xs",
            variant: "ghost",
          }).children(icon(h, LogOut, "size-3.5"), options.tr.t("UserMenu.signOut")),
        ),
      ),
    h.main
      .class("flex flex-1 items-center justify-center px-4 py-10")
      .children(h.div.class("w-full max-w-lg").children(content)),
  );

const pageIconMap: Partial<Record<Page, IconNode>> = {
  ads: Megaphone,
  agent: Bot,
  analytics: BarChart3,
  apiKeys: KeyRound,
  blogs: BookOpen,
  channels: Radio,
  editor: Film,
  home: Home,
  inbox: Inbox,
  media: FolderOpen,
  notifications: Bell,
  partner: Users,
  platforms: Sparkles,
  posts: FileText,
  webhooks: Webhook,
};

export interface WorkspaceFrameOptions<Msg, R = never> {
  readonly locale: Locale;
  readonly tr: Translator;
  readonly user: SessionUser;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly pathname: string;
  readonly permissions: readonly string[];
  readonly unreadNotifications: number;
  readonly mobileMenuOpen: boolean;
  readonly agentPanelOpen?: boolean;
  readonly onToggleAgentPanel?: Msg;
  readonly onCloseAgentPanel?: Msg;
  readonly onToggleMobileMenu: Msg;
  readonly onSignOut: Msg;
  readonly onOpenCommandMenu?: Msg;
  readonly onOpenShortcuts?: Msg;
  readonly onStopImpersonating?: Msg;
  readonly theme?: ThemePreference;
  readonly onChangeTheme?: (preference: ThemePreference) => Msg;
  readonly actions?: View.Content<Msg, R>;
  readonly pageTitleOverride?: string;
}

/**
 * Signed-in workspace frame (DESIGN.md, "The frame"):
 * - Impersonation banner when staff is acting as another account
 * - Left sidebar on page background with workspace header, Search, New post,
 *   mode groups / drill-down section links, and Settings at foot
 * - Main white rounded panel with 48px header (breadcrumb, one `<h1>`, actions)
 *   and scrolling `relative` content pane
 * - Bottom bar across the window with AccountMenu, ModeSwitch (PealCreative / PealAPI),
 *   Help, and Agent link
 */
export const workspaceFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: WorkspaceFrameOptions<Msg, R>,
  content: View.Content<Msg, R>,
) => {
  const nav: Navigation = navigationOf({
    pathname: options.pathname,
    permissions: options.permissions,
    workspace: options.workspaceId,
  });

  const pageLabel = (page: string): string =>
    options.tr.has(`WorkspaceShell.pages.${page}`)
      ? options.tr.t(`WorkspaceShell.pages.${page}`)
      : options.tr.t(`WorkspaceShell.sections.${page}`);

  const activeTitle =
    options.pageTitleOverride ??
    (nav.breadcrumb.page === null ? "Peal" : pageLabel(nav.breadcrumb.page));

  const linkHref = (path: string): string => localizePath(path, options.locale);

  const sidebarContent = h.nav
    .attr("aria-label", options.tr.t("WorkspaceShell.label"))
    .class("relative flex h-full flex-col gap-2.5 px-3 pt-2 pb-2 text-sm")
    .children(
      // Workspace head (48px per DESIGN.md)
      h.div.class("flex h-12 shrink-0 items-center justify-between gap-2 px-1").children(
        h.a
          .attr("href", linkHref(`/${options.workspaceId}`))
          .class("flex min-w-0 items-center gap-2 font-semibold text-foreground")
          .children(
            pealMark(h, "size-6 shrink-0"),
            h.span.class("truncate tracking-tight").children(options.workspaceName),
          ),
        h.a
          .attr("href", linkHref("/create"))
          .attr("aria-label", options.tr.t("WorkspaceShell.workspaces.create"))
          .class(
            "rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
          )
          .children(icon(h, Plus, "size-4")),
      ),
      // Quick actions: Search & New post
      h.div.class("flex flex-col gap-1.5").children(
        options.onOpenCommandMenu !== undefined &&
          uiButton(h, {
            className: "w-full justify-between text-muted-foreground font-normal",
            onPress: options.onOpenCommandMenu,
            size: "default",
            variant: "outline",
          }).children(
            h.span
              .class("inline-flex items-center gap-2")
              .children(icon(h, Search, "size-3.5"), options.tr.t("CommandMenu.trigger")),
            uiKbd(h, "⌘K"),
          ),
        uiLinkButton(h, {
          className: "w-full justify-start",
          href: linkHref(`/${options.workspaceId}/posts/new`),
          size: "default",
          variant: "default",
        }).children(icon(h, PenSquare, "size-3.5"), options.tr.t("WorkspaceShell.pages.newPost")),
      ),
      // Navigation list (section drill-down or top-level mode groups)
      h.div.class("relative flex-1 overflow-y-auto pr-1").children(
        nav.section === null
          ? h.div.class("flex flex-col gap-3").children(
              ...nav.groups.map((group, gi) =>
                h.div
                  .key(String(gi))
                  .class("flex flex-col gap-0.5")
                  .children(
                    group.group !== null &&
                      h.p
                        .class(
                          "px-2 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground",
                        )
                        .children(options.tr.t(`WorkspaceShell.groups.${group.group}`)),
                    ...group.links.map((item) => {
                      const ic = pageIconMap[item.page];

                      return h.a
                        .key(item.page)
                        .attr("href", linkHref(item.href))
                        .attr("aria-current", item.current ? "page" : undefined)
                        .class(
                          Html.classNames(
                            "flex h-8.5 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors",
                            item.current
                              ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                              : "text-sidebar-foreground hover:bg-sidebar-accent/60",
                          ),
                        )
                        .children(
                          ic !== undefined &&
                            icon(
                              h,
                              ic,
                              Html.classNames(
                                "size-4 shrink-0",
                                item.current ? "text-foreground" : "text-muted-foreground",
                              ),
                            ),
                          h.span.class("truncate").children(pageLabel(item.page)),
                        );
                    }),
                  ),
              ),
            )
          : h.div.class("flex flex-col gap-3").children(
              h.a
                .attr("href", linkHref(`/${options.workspaceId}`))
                .class(
                  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground",
                )
                .children(
                  icon(h, ArrowLeft, "size-3.5"),
                  options.tr.t("WorkspaceShell.back", {
                    section: options.tr.t(`WorkspaceShell.sections.${nav.section}`),
                  }),
                ),
              ...nav.sectionGroups.map((group, gi) =>
                h.div
                  .key(String(gi))
                  .class("flex flex-col gap-0.5")
                  .children(
                    group.group !== null &&
                      h.p
                        .class(
                          "px-2 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground",
                        )
                        .children(options.tr.t(`WorkspaceShell.sectionGroups.${group.group}`)),
                    ...group.links.map((item) =>
                      h.a
                        .key(item.page)
                        .attr("href", linkHref(item.href))
                        .attr("aria-current", item.current ? "page" : undefined)
                        .class(
                          Html.classNames(
                            "flex h-8.5 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors",
                            item.current
                              ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                              : "text-sidebar-foreground hover:bg-sidebar-accent/60",
                          ),
                        )
                        .children(pageLabel(item.page)),
                    ),
                  ),
              ),
            ),
      ),
      // Settings link at sidebar foot (when not already in Settings section)
      nav.section !== "settings" &&
        h.a
          .attr("href", linkHref(nav.settings.href))
          .class(
            "flex h-8.5 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60",
          )
          .children(
            icon(h, Settings, "size-4 text-muted-foreground"),
            options.tr.t("WorkspaceShell.sections.settings"),
          ),
    );

  const isStaff = options.user.role?.split(",").some((r) => r.trim() === "admin") ?? false;

  const otherMode = nav.mode === "studio" ? "api" : "studio";
  const otherModeHref = nav.modes[otherMode];

  return h.div.class("flex h-screen flex-col overflow-hidden bg-background").children(
    // Impersonation banner
    options.user.impersonatedBy !== null &&
      h.div
        .attr("role", "status")
        .class(
          "flex items-center justify-between gap-3 border-b border-warning/30 bg-warning-tint px-4 py-1.5 text-xs font-medium text-warning-text",
        )
        .children(
          h.span(
            options.tr.t("Impersonation.notice", {
              email: options.user.email,
              name: options.user.name || options.user.email,
            }),
          ),
          options.onStopImpersonating !== undefined &&
            uiButton(h, {
              onPress: options.onStopImpersonating,
              size: "xs",
              variant: "outline",
            }).children(options.tr.t("Impersonation.stop")),
        ),
    // Middle row: sidebar + white panel
    h.div.class("flex min-h-0 flex-1").children(
      // Desktop sidebar (240px per DESIGN.md)
      h.aside.class("hidden w-60 shrink-0 md:block").children(sidebarContent),
      // Mobile drawer overlay
      options.mobileMenuOpen &&
        h.div.class("fixed inset-0 z-40 flex md:hidden").children(
          h.div
            .class("w-64 border-e border-border bg-background shadow-overlay")
            .children(sidebarContent),
          uiButton(h, {
            ariaLabel: "Close menu",
            className:
              "h-full flex-1 rounded-none border-0 bg-background/60 backdrop-blur-xs hover:bg-background/60",
            onPress: options.onToggleMobileMenu,
            variant: "ghost",
          }),
        ),
      // Main rounded panel (12px radius, 1px hairline border — DESIGN.md)
      h.div
        .class(
          "surface-highlight m-2 ml-0 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card",
        )
        .children(
          // 48px panel header
          h.header
            .class(
              "flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4",
            )
            .children(
              h.div.class("flex min-w-0 items-center gap-2").children(
                uiButton(h, {
                  ariaLabel: options.tr.t("WorkspaceShell.openMenu"),
                  className: "md:hidden",
                  onPress: options.onToggleMobileMenu,
                  size: "icon-sm",
                  variant: "ghost",
                }).children(icon(h, MenuIcon, "size-4")),
                h.nav
                  .attr("aria-label", options.tr.t("WorkspaceShell.breadcrumb"))
                  .class("flex min-w-0 items-center gap-1")
                  .children(
                    ...nav.breadcrumb.trail.map((crumb) =>
                      h.span
                        .key(crumb)
                        .class("inline-flex items-center gap-1 text-sm text-muted-foreground")
                        .children(
                          h.a
                            .attr(
                              "href",
                              linkHref(crumbHrefOf(options.workspaceId, crumb, nav.site)),
                            )
                            .class("hover:text-foreground")
                            .children(pageLabel(crumb)),
                          icon(h, ChevronRight, "size-3.5"),
                        ),
                    ),
                    h.h1
                      .class("truncate text-sm font-semibold text-foreground")
                      .children(activeTitle),
                  ),
              ),
              options.actions !== undefined &&
                h.div.class("flex shrink-0 items-center gap-1.5").children(options.actions),
            ),
          // Scrolling pane (`relative` per AGENTS.md)
          h.main.class("relative min-h-0 flex-1 overflow-y-auto").children(content),
        ),
    ),
    // Bottom bar across the window (44px per DESIGN.md)
    h.footer
      .class(
        "flex h-11 shrink-0 items-center justify-between gap-3 bg-background px-3 text-xs text-muted-foreground",
      )
      .children(
        h.div.class("flex items-center gap-1.5").children(
          h.a
            .attr("href", linkHref(`/${options.workspaceId}/settings/account`))
            .class(
              "inline-flex items-center gap-2 rounded-lg px-2 py-1 text-foreground transition-colors hover:bg-accent",
            )
            .children(
              h.span
                .class(
                  "relative flex size-5 items-center justify-center rounded-full bg-brand-tint text-[10px] font-semibold text-brand-text",
                )
                .children(
                  (options.user.name || options.user.email).slice(0, 1).toUpperCase(),
                  options.unreadNotifications > 0 &&
                    h.span.class("absolute -top-0.5 -right-0.5 size-2 rounded-full bg-brand"),
                ),
              h.span
                .class("max-w-32 truncate font-medium")
                .children(options.user.name || options.user.email),
            ),
          h.a
            .attr("href", linkHref(`/${options.workspaceId}/notifications`))
            .class(
              "inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground",
            )
            .children(
              icon(h, Bell, "size-3.5"),
              options.unreadNotifications > 0 &&
                h.span
                  .class("font-medium text-foreground tabular-nums")
                  .children(String(options.unreadNotifications)),
            ),
          otherModeHref !== null &&
            h.a
              .attr("href", linkHref(otherModeHref))
              .class(
                "inline-flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground",
              )
              .children(
                icon(h, ArrowRightLeft, "size-3.5"),
                nav.mode === "studio" ? "PealCreative" : "PealAPI",
              ),
          isStaff &&
            h.a
              .attr("href", linkHref("/admin"))
              .class(
                "inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground",
              )
              .children(icon(h, Shield, "size-3.5"), "Admin"),
        ),
        h.div.class("flex items-center gap-2").children(
          options.theme !== undefined &&
            options.onChangeTheme !== undefined &&
            uiThemeToggle(h, {
              compact: true,
              onChange: options.onChangeTheme,
              preference: options.theme,
            }),
          options.onOpenShortcuts !== undefined &&
            uiButton(h, {
              ariaLabel: "Keyboard shortcuts",
              onPress: options.onOpenShortcuts,
              size: "xs",
              variant: "ghost",
            }).children(uiKbd(h, "?")),
          h.a
            .attr("href", "https://peal.social/docs")
            .attrs({ rel: "noreferrer", target: "_blank" })
            .class(
              "inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground",
            )
            .children(icon(h, HelpCircle, "size-3.5"), options.tr.t("WorkspaceShell.docs")),
          options.onToggleAgentPanel !== undefined
            ? uiButton(h, {
                onPress: options.onToggleAgentPanel,
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Bot, "size-3.5"), options.tr.t("WorkspaceShell.pages.agent"))
            : h.a
                .attr("href", linkHref(`/${options.workspaceId}/agent`))
                .class(
                  "inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground",
                )
                .children(icon(h, Bot, "size-3.5"), options.tr.t("WorkspaceShell.pages.agent")),
          uiButton(h, {
            onPress: options.onSignOut,
            size: "xs",
            variant: "ghost",
          }).children(icon(h, LogOut, "size-3.5"), options.tr.t("UserMenu.signOut")),
        ),
      ),
    options.agentPanelOpen === true &&
      h.section
        .attrs({
          "aria-label": "Peal's agent",
          role: "region",
        })
        .class(
          "fixed right-4 bottom-14 z-40 flex h-[420px] w-full max-w-sm flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg",
        )
        .children(
          h.div
            .class("flex h-11 shrink-0 items-center justify-between border-b border-border px-3")
            .children(
              h.span
                .class("inline-flex items-center gap-2 text-xs font-semibold text-foreground")
                .children(
                  icon(h, Bot, "size-4 text-brand"),
                  options.tr.t("WorkspaceShell.pages.agent"),
                ),
              h.div.class("flex items-center gap-1").children(
                options.onToggleAgentPanel !== undefined &&
                  uiButton(h, {
                    ariaLabel: "Minimize",
                    onPress: options.onToggleAgentPanel,
                    size: "icon-xs",
                    variant: "ghost",
                  }).children(icon(h, Minus, "size-3.5")),
                options.onCloseAgentPanel !== undefined &&
                  uiButton(h, {
                    ariaLabel: "Close",
                    onPress: options.onCloseAgentPanel,
                    size: "icon-xs",
                    variant: "ghost",
                  }).children(icon(h, X, "size-3.5")),
              ),
            ),
          h.div
            .class("flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center")
            .children(
              h.p
                .class("text-sm font-semibold text-foreground")
                .children(options.tr.t("Agent.welcome")),
              h.p
                .class("text-xs text-muted-foreground")
                .children(options.tr.t("Agent.welcomeLine")),
              uiLinkButton(h, {
                href: linkHref(`/${options.workspaceId}/agent`),
                size: "sm",
                variant: "outline",
              }).children(options.tr.t("WorkspaceShell.pages.agent")),
            ),
        ),
  );
};
