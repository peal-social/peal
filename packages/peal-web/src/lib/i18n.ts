// Lightweight typed copy catalog for Peal Web.
// English ships first while screens stabilize; additional locales plug into the
// same typed key dictionary via user preference without URL prefixes.

export type Locale = "en";

const en = {
  "app.name": "Peal",
  "app.skipToContent": "Skip to content",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "theme.toggle": "Switch color theme",
  "theme.switchToLight": "Switch to Light theme",
  "theme.switchToDark": "Switch to Dark theme",
  "common.all": "All",
  "common.cancel": "Cancel",
  "common.clear": "Clear",
  "common.close": "Close",
  "common.create": "Create",
  "common.delete": "Delete",
  "common.display": "Display",
  "common.filter": "Filter",
  "common.inspector": "Details",
  "common.loading": "Loading…",
  "common.more": "More",
  "common.save": "Save",
  "common.search": "Search",
  "nav.main": "Main navigation",
  "nav.mobile": "Mobile navigation",
  "nav.sidebar": "Workspace navigation",
  "nav.openMenu": "Open navigation menu",
  "nav.workspaceMenu": "Workspace menu",
  "nav.home": "Home",
  "nav.posts": "Posts",
  "nav.inbox": "Inbox",
  "nav.drafts": "Drafts",
  "nav.channels": "Channels",
  "nav.calendar": "Calendar",
  "nav.media": "Media",
  "nav.analytics": "Analytics",
  "nav.agent": "Agent",
  "nav.settings": "Settings",
  "nav.workspace": "Workspace",
  "nav.help": "Help and shortcuts",
  "nav.notifications": "Notifications",
  "nav.sidebarOptions": "Sidebar options",
  "palette.label": "Command palette",
  "palette.placeholder": "Type a command or search…",
  "palette.empty": "No matching commands",
  "palette.group.navigation": "Navigation",
  "palette.group.actions": "Actions",
  "palette.goTo": "Go to {section}",
  "palette.then": "then",
  "auth.signInTitle": "Sign in to Peal",
  "auth.signInDescription": "Authentication wiring arrives in Milestone 5.",
  "route.callbackTitle": "Connecting channel",
  "route.callbackDescription": "Completing social platform authorization for {platform}.",
  "route.reviewTitle": "Post review",
  "route.reviewDescription": "Review link ready for approval.",
  "route.dataDeletionTitle": "Data deletion status",
  "route.dataDeletionDescription": "Confirmation code: {code}.",
  "notFound.title": "Page not found",
  "notFound.description": "The page you requested does not exist or has moved.",
  "notFound.backHome": "Back to Posts",
  "posts.title": "Posts",
  "posts.new": "New post",
  "posts.empty.title": "No posts yet",
  "posts.empty.description":
    "Draft a post, schedule it across connected channels, or ask the agent to prepare a week of content.",
  "posts.status.draft": "Draft",
  "posts.status.scheduled": "Scheduled",
  "posts.status.approval": "Needs approval",
  "posts.status.publishing": "Publishing",
  "posts.status.published": "Published",
  "posts.status.failed": "Failed",
  "collection.favorite": "Toggle favorite",
  "collection.addFilter": "Add filter…",
  "collection.filterEmpty": "No matching filters",
  "collection.filterBack": "Back to filters",
  "collection.filterOperatorIs": "is",
  "collection.filterOperatorIsNot": "is not",
  "collection.filterToggleOperator": "Toggle operator for {facet}",
  "collection.filterEditValues": "Edit values for {facet}",
  "collection.filterRemove": "Remove {facet} filter",
  "collection.filterClearAll": "Clear",
  "collection.filterClearFilters": "Clear filters",
  "collection.filterHiddenSingular": "{count} item hidden by filters",
  "collection.filterHiddenPlural": "{count} items hidden by filters",
  "collection.display.layout": "Layout",
  "collection.display.grouping": "Grouping",
  "collection.display.ordering": "Ordering",
  "collection.display.orderAsc": "Sort ascending",
  "collection.display.orderDesc": "Sort descending",
  "collection.display.showEmptyGroups": "Show empty groups",
  "collection.display.properties": "Display properties",
  "collection.group.none": "No grouping",
  "collection.group.toggle": "Toggle {group} group",
  "collection.group.quickAdd": "Add item to {group}",
  "collection.list.selectRow": "Select {label}",
  "collection.selection.count": "{count} selected",
  "collection.selection.clear": "Clear selection",
  "collection.inspector.title": "Details",
  "collection.inspector.close": "Close details",
  "collection.inspector.empty": "Select an item to inspect details",
  "collection.views.select": "Switch view",
} as const;

export type MessageKey = keyof typeof en;

const catalogs: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = {
  en,
};

export const t = (
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
  locale: Locale = "en",
): string => {
  const template = catalogs[locale][key];
  if (params === undefined) {
    return template;
  }
  return template.replaceAll(/\{(\w+)\}/gu, (_match, name: string) => {
    const value = params[name];
    return value === undefined ? `{${name}}` : String(value);
  });
};
