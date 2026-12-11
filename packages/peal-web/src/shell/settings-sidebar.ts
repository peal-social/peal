import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Settings } from "lucide";
import { uiSkeleton } from "peal-ui/effect/primitives";
import { uiSettingsSidebar } from "peal-ui/effect/workspace/sidebar";
import type { SettingsSidebarGroup } from "peal-ui/effect/workspace/sidebar";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import { navigationOf } from "#shell/navigation.ts";
import { settingsPageIcons } from "#shell/settings-icons.ts";
import { pageLabelOf } from "#shell/workspace-commands.ts";

/**
 * The settings sidebar's groups for a path in a workspace, for a member with
 * these permissions: the settings pages they may open, in their groups, each
 * with its label in the page's language, its icon, its address (with the
 * locale) and whether it is the page open; Notifications with the unread
 * count.
 */
export const settingsSidebarGroupsOf = (options: {
  readonly locale: Locale;
  /** The path open, without its locale. */
  readonly pathname: string;
  readonly permissions: readonly string[];
  readonly unreadNotifications: number;
  /** The workspace's slug. */
  readonly workspaceId: string;
}): readonly SettingsSidebarGroup[] => {
  const tr = createTranslator(options.locale);
  const nav = navigationOf({
    pathname: options.pathname,
    permissions: options.permissions,
    workspace: options.workspaceId,
  });

  return nav.sectionGroups.map((group, index) => ({
    items: group.links.map((link) => ({
      active: link.current,
      ...(link.page === "notifications" ? { badge: options.unreadNotifications } : {}),
      href: localizePath(link.href, options.locale),
      icon: settingsPageIcons[link.page] ?? Settings,
      label: pageLabelOf(tr, link.page),
    })),
    key: group.group ?? `group-${String(index)}`,
    title: group.group === null ? null : tr.t(`WorkspaceShell.sectionGroups.${group.group}`),
  }));
};

const SettingsSidebarMsg = UiSchema.TaggedEnum({
  ChangedQuery: { query: Schema.String },
  PressedLink: {},
});

/** A link of the sidebar was pressed, such as one the drawer closes on. */
export const SettingsSidebarEvent = UiSchema.TaggedEnum({
  Navigated: {},
});

/**
 * The settings sidebar (DESIGN.md, Settings sidebar), drawn in the workspace
 * sidebar's place on every settings page: the way back to the workspace, a
 * search that filters the pages by their label in the page, and the pages
 * the member may open, in their groups, each with its icon. It holds the
 * search itself, so the query lasts from one settings page to the next and
 * is gone once the member leaves settings (in the drawer, once the drawer
 * closes), and history doesn't bring it back.
 */
export const SettingsSidebar = Html.component({
  events: SettingsSidebarEvent,
  message: SettingsSidebarMsg,
  model: Schema.String,
  name: "SettingsSidebar",
  props: Schema.Struct({
    collapsed: Schema.Boolean,
    locale: Schema.Literals(["en", "fr"]),
    /** The path open, without its locale. */
    pathname: Schema.String,
    permissions: Schema.Array(Schema.String),
    /** The member's permissions are still loading: skeleton rows stand in for the pages. */
    pending: Schema.Boolean,
    unreadNotifications: Schema.Number,
    /** The workspace's slug. */
    workspaceId: Schema.String,
  }),
  // History saves no query: back to a settings page, the search starts
  // empty, as it does each time the member comes into settings.
  restore: false,
}).make({
  init: () => "",
  update: {
    ChangedQuery: ($, { query }) => $.set(query),
    PressedLink: ($) => $.emit(SettingsSidebarEvent.Navigated()),
  },
  view: (h, query) => {
    const props = h.props;
    const tr = createTranslator(props.locale);
    const linkHref = (path: string): string => localizePath(path, props.locale);
    const groups = settingsSidebarGroupsOf({
      locale: props.locale,
      pathname: props.pathname,
      permissions: props.permissions,
      unreadNotifications: props.unreadNotifications,
      workspaceId: props.workspaceId,
    });

    return uiSettingsSidebar(h, {
      backHref: linkHref(`/${props.workspaceId}`),
      backLabel: tr.t("WorkspaceShell.back"),
      collapsed: props.collapsed,
      emptyAnnouncement: tr.t("WorkspaceShell.settingsSearch.none"),
      emptyText: tr.t("WorkspaceShell.settingsSearch.empty", { query: query.trim() }),
      groups,
      onNavigate: SettingsSidebarMsg.PressedLink(),
      onQueryChange: (next) => SettingsSidebarMsg.ChangedQuery({ query: next }),
      ...(props.pending
        ? {
            pending: h.div
              .class("mt-3.5 flex flex-col gap-1 px-1 py-0.5")
              .children(
                uiSkeleton(h, "h-7 w-full rounded-lg"),
                uiSkeleton(h, "h-7 w-full rounded-lg"),
                uiSkeleton(h, "h-7 w-full rounded-lg"),
                uiSkeleton(h, "h-7 w-full rounded-lg"),
              ),
          }
        : {}),
      query,
      searchLabel: tr.t("WorkspaceShell.settingsSearch.label"),
      searchPlaceholder: tr.t("WorkspaceShell.settingsSearch.placeholder"),
    });
  },
});
