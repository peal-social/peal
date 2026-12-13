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
    inHomeSidebar: true,
    labelKey: "nav.settings",
    iconNode: Settings,
    shortcutKey: "s",
    keywords: "settings workspace publishing billing members audit log",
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

const isSidebarGroupId = Schema.is(SidebarGroupIdSchema);
const isSidebarSectionId = Schema.is(SidebarSectionIdSchema);
const isJsonArray = Schema.is(Schema.Array(Schema.Json));

export const DEFAULT_SIDEBAR_CONFIG: SidebarConfig = {
  groupOrder: ["overview", "content", "growth"],
  overview: ["home"],
  content: ["posts", "blogs", "media"],
  growth: ["channels", "analytics", "ads", "automations"],
  hidden: [],
};

const sidebarGroupLabelKeys: Readonly<Record<SidebarGroupId, MessageKey>> = {
  overview: "nav.group.overview",
  content: "nav.group.content",
  growth: "nav.group.growth",
};

export const sidebarGroupLabelKey = (group: SidebarGroupId): MessageKey =>
  sidebarGroupLabelKeys[group];

/**
 * Self-healing normalization for persisted sidebar layouts: legacy pre-v2
 * `personal`/`workspace` layouts adopt the current 3-group default order
 * while preserving user-hidden destinations; current layouts guarantee all
 * three groups appear once, every Home destination appears once, and at least
 * one destination remains visible.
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
  // Keep at least one Home destination visible so the user can never lock out the sidebar.
  if (hidden.length >= SIDEBAR_SECTION_IDS.length) {
    hidden.pop();
  }

  const hasCurrentGroups =
    raw.overview !== undefined || raw.content !== undefined || raw.growth !== undefined;
  if (!hasCurrentGroups) {
    return {
      ...DEFAULT_SIDEBAR_CONFIG,
      hidden,
    };
  }

  const rawOrder = isJsonArray(raw.groupOrder) ? raw.groupOrder : [];
  const groupOrder: Array<SidebarGroupId> = [];
  for (const entry of rawOrder) {
    if (isSidebarGroupId(entry) && !groupOrder.includes(entry)) {
      groupOrder.push(entry);
    }
  }
  for (const fallback of DEFAULT_SIDEBAR_CONFIG.groupOrder) {
    if (!groupOrder.includes(fallback)) {
      groupOrder.push(fallback);
    }
  }

  const seen = new Set<SidebarSectionId>();
  const overview: Array<SidebarSectionId> = [];
  const content: Array<SidebarSectionId> = [];
  const growth: Array<SidebarSectionId> = [];

  const collect = (source: Schema.Json | undefined, target: Array<SidebarSectionId>) => {
    if (!isJsonArray(source)) {
      return;
    }
    for (const entry of source) {
      if (isSidebarSectionId(entry) && !seen.has(entry)) {
        seen.add(entry);
        target.push(entry);
      }
    }
  };

  collect(raw.overview, overview);
  collect(raw.content, content);
  collect(raw.growth, growth);

  for (const id of DEFAULT_SIDEBAR_CONFIG.overview) {
    if (!seen.has(id)) {
      seen.add(id);
      overview.push(id);
    }
  }
  for (const id of DEFAULT_SIDEBAR_CONFIG.content) {
    if (!seen.has(id)) {
      seen.add(id);
      content.push(id);
    }
  }
  for (const id of DEFAULT_SIDEBAR_CONFIG.growth) {
    if (!seen.has(id)) {
      seen.add(id);
      growth.push(id);
    }
  }

  return { groupOrder, overview, content, growth, hidden };
};

export const isDefaultSidebarConfig = (config: SidebarConfig): boolean =>
  config.groupOrder.length === DEFAULT_SIDEBAR_CONFIG.groupOrder.length &&
  config.groupOrder.every((g, i) => g === DEFAULT_SIDEBAR_CONFIG.groupOrder[i]) &&
  config.overview.length === DEFAULT_SIDEBAR_CONFIG.overview.length &&
  config.overview.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.overview[i]) &&
  config.content.length === DEFAULT_SIDEBAR_CONFIG.content.length &&
  config.content.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.content[i]) &&
  config.growth.length === DEFAULT_SIDEBAR_CONFIG.growth.length &&
  config.growth.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.growth[i]) &&
  config.hidden.length === 0;

export const stepSidebarGroup = (
  config: SidebarConfig,
  group: SidebarGroupId,
  delta: -1 | 1,
): SidebarConfig => {
  const index = config.groupOrder.indexOf(group);
  if (index === -1) {
    return config;
  }
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= config.groupOrder.length) {
    return config;
  }
  const nextOrder = [...config.groupOrder];
  const [moved] = nextOrder.splice(index, 1);
  if (moved === undefined) {
    return config;
  }
  nextOrder.splice(targetIndex, 0, moved);
  return { ...config, groupOrder: nextOrder };
};

export const moveSidebarGroupTo = (
  config: SidebarConfig,
  draggedGroup: SidebarGroupId,
  targetGroup: SidebarGroupId,
): SidebarConfig => {
  if (draggedGroup === targetGroup) {
    return config;
  }
  const nextOrder = config.groupOrder.filter((g) => g !== draggedGroup);
  const targetIdx = nextOrder.indexOf(targetGroup);
  if (targetIdx === -1) {
    return config;
  }
  nextOrder.splice(targetIdx, 0, draggedGroup);
  return { ...config, groupOrder: nextOrder };
};

/**
 * Moves a sidebar item to a specific group and index (supports both intra-group
 * reordering and dragging items across Overview, Content, and Growth & Ops).
 */
export const moveSidebarItemTo = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  targetGroup: SidebarGroupId,
  targetIndex: number,
): SidebarConfig => {
  const overview = config.overview.filter((id) => id !== itemId);
  const content = config.content.filter((id) => id !== itemId);
  const growth = config.growth.filter((id) => id !== itemId);
  const groupLists: Readonly<Record<SidebarGroupId, Array<SidebarSectionId>>> = {
    overview,
    content,
    growth,
  };
  const targetList = groupLists[targetGroup];
  const clamped = Math.max(0, Math.min(targetList.length, targetIndex));
  targetList.splice(clamped, 0, itemId);
  return { ...config, overview, content, growth };
};

/**
 * Steps a sidebar item up (`-1`) or down (`1`) across the ordered sidebar
 * groups, seamlessly crossing group boundaries at edges.
 */
export const stepSidebarItem = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  delta: -1 | 1,
): SidebarConfig => {
  const groups = config.groupOrder;
  for (let groupIdx = 0; groupIdx < groups.length; groupIdx++) {
    const groupId = groups[groupIdx];
    if (groupId === undefined) {
      continue;
    }
    const items = config[groupId];
    const itemIdx = items.indexOf(itemId);
    if (itemIdx === -1) {
      continue;
    }
    const nextIdx = itemIdx + delta;
    if (nextIdx >= 0 && nextIdx < items.length) {
      return moveSidebarItemTo(config, itemId, groupId, nextIdx);
    }
    const neighborGroup = groups[groupIdx + delta];
    if (neighborGroup === undefined) {
      return config;
    }
    return moveSidebarItemTo(
      config,
      itemId,
      neighborGroup,
      delta === 1 ? 0 : config[neighborGroup].length,
    );
  }
  return config;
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
