import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  BarChart3,
  FileText,
  Home,
  Image,
  Inbox,
  LayoutList,
  Megaphone,
  Orbit,
  Radio,
  Settings,
  Zap,
} from "lucide";
import type { MessageKey } from "#lib/i18n";
import type { WorkspaceSection } from "#routes";

export interface WorkspaceSectionSpec {
  readonly section: WorkspaceSection;
  readonly group: "overview" | "content" | "growth" | "rail" | "footer";
  /** Whether this section lives in the contextual Home sidebar (Inbox & Agent live on the main rail). */
  readonly inHomeSidebar: boolean;
  readonly labelKey: MessageKey;
  readonly iconNode: typeof LayoutList;
  readonly shortcutKey: string;
  readonly keywords: string;
}

/**
 * Single source of truth for all workspace navigation sections, icons, labels,
 * Command Palette search keywords, and `G then <key>` shortcuts.
 */
export const workspaceSections: ReadonlyArray<WorkspaceSectionSpec> = [
  {
    section: "home",
    group: "overview",
    inHomeSidebar: true,
    labelKey: "nav.home",
    iconNode: Home,
    shortcutKey: "h",
    keywords: "home overview dashboard integrations cli mcp api key",
  },
  {
    section: "posts",
    group: "content",
    inHomeSidebar: true,
    labelKey: "nav.posts",
    iconNode: LayoutList,
    shortcutKey: "p",
    keywords: "posts publishing schedule queue calendar drafts",
  },
  {
    section: "blogs",
    group: "content",
    inHomeSidebar: true,
    labelKey: "nav.blogs",
    iconNode: FileText,
    shortcutKey: "b",
    keywords: "blogs articles longform wordpress publishing",
  },
  {
    section: "media",
    group: "content",
    inHomeSidebar: true,
    labelKey: "nav.media",
    iconNode: Image,
    shortcutKey: "m",
    keywords: "media library images videos assets",
  },
  {
    section: "channels",
    group: "growth",
    inHomeSidebar: true,
    labelKey: "nav.channels",
    iconNode: Radio,
    shortcutKey: "c",
    keywords: "connections channels social accounts connect platforms",
  },
  {
    section: "analytics",
    group: "growth",
    inHomeSidebar: true,
    labelKey: "nav.analytics",
    iconNode: BarChart3,
    shortcutKey: "n",
    keywords: "analytics metrics reach engagement short links",
  },
  {
    section: "ads",
    group: "growth",
    inHomeSidebar: true,
    labelKey: "nav.ads",
    iconNode: Megaphone,
    shortcutKey: "r",
    keywords: "ads boosts campaigns spend promotion",
  },
  {
    section: "automations",
    group: "growth",
    inHomeSidebar: true,
    labelKey: "nav.automations",
    iconNode: Zap,
    shortcutKey: "u",
    keywords: "automations workflows rules sequences feeds recycling",
  },
  {
    section: "inbox",
    group: "rail",
    inHomeSidebar: false,
    labelKey: "nav.inbox",
    iconNode: Inbox,
    shortcutKey: "i",
    keywords: "inbox comments messages mentions reviews",
  },
  {
    section: "agent",
    group: "rail",
    inHomeSidebar: false,
    labelKey: "nav.agent",
    iconNode: Orbit,
    shortcutKey: "a",
    keywords: "agent ai assistant automation",
  },
  {
    section: "settings",
    group: "footer",
    inHomeSidebar: false,
    labelKey: "nav.settings",
    iconNode: Settings,
    shortcutKey: "s",
    keywords: "settings workspace publishing billing members api webhooks audit log",
  },
];

export const sectionSpecById: Readonly<Record<WorkspaceSection, WorkspaceSectionSpec>> =
  Object.fromEntries(workspaceSections.map((spec) => [spec.section, spec])) as Readonly<
    Record<WorkspaceSection, WorkspaceSectionSpec>
  >;

/**
 * True for Home-scoped sections that render the contextual desktop sidebar
 * (Inbox, Agent, and Settings use their own dedicated full-focus layouts).
 */
export const isHomeWorkspaceSection = (section: WorkspaceSection | null | undefined): boolean =>
  section !== null &&
  section !== undefined &&
  section !== "inbox" &&
  section !== "agent" &&
  section !== "settings";

const SIDEBAR_SECTION_IDS = [
  "home",
  "posts",
  "blogs",
  "media",
  "channels",
  "analytics",
  "ads",
  "automations",
] as const;
const SIDEBAR_GROUP_IDS = ["overview", "content", "growth"] as const;

export const SidebarSectionIdSchema = Schema.Literals(SIDEBAR_SECTION_IDS);
export type SidebarSectionId = typeof SidebarSectionIdSchema.Type;

export const SidebarGroupIdSchema = Schema.Literals(SIDEBAR_GROUP_IDS);
export type SidebarGroupId = typeof SidebarGroupIdSchema.Type;

export const SidebarConfigSchema = Schema.Struct({
  groupOrder: Schema.Array(SidebarGroupIdSchema),
  overview: Schema.Array(SidebarSectionIdSchema),
  content: Schema.Array(SidebarSectionIdSchema),
  growth: Schema.Array(SidebarSectionIdSchema),
  hidden: Schema.Array(SidebarSectionIdSchema),
});
export type SidebarConfig = typeof SidebarConfigSchema.Type;

export const RawSidebarConfigSchema = Schema.Struct({
  groupOrder: Schema.optional(Schema.Json),
  overview: Schema.optional(Schema.Json),
  content: Schema.optional(Schema.Json),
  growth: Schema.optional(Schema.Json),
  // Legacy keys migrated gracefully from pre-milestone persisted layouts.
  personal: Schema.optional(Schema.Json),
  workspace: Schema.optional(Schema.Json),
  hidden: Schema.optional(Schema.Json),
});
export type RawSidebarConfig = typeof RawSidebarConfigSchema.Type;

const isSidebarSectionId = Schema.is(SidebarSectionIdSchema);
const isJsonArray = Schema.is(Schema.Array(Schema.Json));

export const DEFAULT_SIDEBAR_CONFIG: SidebarConfig = {
  groupOrder: ["overview", "content", "growth"],
  overview: ["home"],
  content: ["posts", "blogs", "media"],
  growth: ["channels", "analytics", "ads", "automations"],
  hidden: [],
};

const canonicalGroupOfItem: Readonly<Record<SidebarSectionId, SidebarGroupId>> = {
  home: "overview",
  posts: "content",
  blogs: "content",
  media: "content",
  channels: "growth",
  analytics: "growth",
  ads: "growth",
  automations: "growth",
};

const sidebarGroupLabelKeys: Readonly<Record<SidebarGroupId, MessageKey>> = {
  overview: "nav.group.overview",
  content: "nav.group.content",
  growth: "nav.group.growth",
};

export const sidebarGroupLabelKey = (group: SidebarGroupId): MessageKey =>
  sidebarGroupLabelKeys[group];

/**
 * Self-healing normalization for persisted sidebar layouts: keeps every item
 * locked to its canonical category (`overview`, `content`, `growth`) while
 * preserving user intra-category ordering and hidden visibility guards.
 */
export const normalizeSidebarConfig = (raw: RawSidebarConfig | null | undefined): SidebarConfig => {
  if (raw === null || raw === undefined) {
    return DEFAULT_SIDEBAR_CONFIG;
  }

  const hidden: Array<SidebarSectionId> = [];
  if (isJsonArray(raw.hidden)) {
    for (const entry of raw.hidden) {
      if (isSidebarSectionId(entry) && !hidden.includes(entry)) {
        hidden.push(entry);
      }
    }
  }
  if (hidden.length >= SIDEBAR_SECTION_IDS.length) {
    hidden.pop();
  }

  const collectForGroup = (
    group: SidebarGroupId,
    source: Schema.Json | undefined,
  ): Array<SidebarSectionId> => {
    const out: Array<SidebarSectionId> = [];
    if (isJsonArray(source)) {
      for (const entry of source) {
        const decoded = Schema.decodeUnknownOption(SidebarSectionIdSchema)(entry);
        if (
          Option.isSome(decoded) &&
          canonicalGroupOfItem[decoded.value] === group &&
          !out.includes(decoded.value)
        ) {
          out.push(decoded.value);
        }
      }
    }
    for (const id of DEFAULT_SIDEBAR_CONFIG[group]) {
      if (!out.includes(id)) {
        out.push(id);
      }
    }
    return out;
  };

  return {
    groupOrder: [...DEFAULT_SIDEBAR_CONFIG.groupOrder],
    overview: collectForGroup("overview", raw.overview),
    content: collectForGroup("content", raw.content),
    growth: collectForGroup("growth", raw.growth),
    hidden,
  };
};

export const isDefaultSidebarConfig = (config: SidebarConfig): boolean =>
  config.overview.length === DEFAULT_SIDEBAR_CONFIG.overview.length &&
  config.overview.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.overview[i]) &&
  config.content.length === DEFAULT_SIDEBAR_CONFIG.content.length &&
  config.content.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.content[i]) &&
  config.growth.length === DEFAULT_SIDEBAR_CONFIG.growth.length &&
  config.growth.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.growth[i]) &&
  config.hidden.length === 0;

/**
 * Reorders an item strictly within its own category (Overview, Content, or
 * Growth & Ops). Cross-category moves are ignored so items never drift out of
 * their semantic group.
 */
export const moveSidebarItemInGroup = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  targetGroup: SidebarGroupId,
  targetIndex: number,
): SidebarConfig => {
  const ownGroup = canonicalGroupOfItem[itemId];
  if (ownGroup !== targetGroup) {
    return config;
  }
  const current = config[ownGroup].filter((id) => id !== itemId);
  const clamped = Math.max(0, Math.min(current.length, targetIndex));
  current.splice(clamped, 0, itemId);
  return { ...config, [ownGroup]: current };
};

/**
 * Steps a sidebar item up (`-1`) or down (`1`) within its own category only.
 */
export const stepSidebarItemInGroup = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  delta: -1 | 1,
): SidebarConfig => {
  const ownGroup = canonicalGroupOfItem[itemId];
  const items = config[ownGroup];
  const index = items.indexOf(itemId);
  if (index === -1) {
    return config;
  }
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= items.length) {
    return config;
  }
  return moveSidebarItemInGroup(config, itemId, ownGroup, nextIndex);
};

export const setSidebarItemVisible = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  visible: boolean,
): SidebarConfig => {
  const currentlyHidden = config.hidden.includes(itemId);
  if (visible) {
    return currentlyHidden
      ? { ...config, hidden: config.hidden.filter((id) => id !== itemId) }
      : config;
  }
  if (currentlyHidden) {
    return config;
  }
  const visibleCount = SIDEBAR_SECTION_IDS.length - config.hidden.length;
  if (visibleCount <= 1) {
    return config;
  }
  return { ...config, hidden: [...config.hidden, itemId] };
};
