import * as Schema from "effect/Schema";
import { BarChart3, Image, Inbox, LayoutList, Orbit, Radio, Settings } from "lucide";
import type { MessageKey } from "#lib/i18n";
import type { WorkspaceSection } from "#routes";

export interface WorkspaceSectionSpec {
  readonly section: WorkspaceSection;
  readonly group: "primary" | "workspace";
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
    section: "posts",
    group: "primary",
    inHomeSidebar: true,
    labelKey: "nav.posts",
    iconNode: LayoutList,
    shortcutKey: "p",
    keywords: "posts publishing schedule queue calendar drafts",
  },
  {
    section: "inbox",
    group: "primary",
    inHomeSidebar: false,
    labelKey: "nav.inbox",
    iconNode: Inbox,
    shortcutKey: "i",
    keywords: "inbox comments messages mentions reviews",
  },
  {
    section: "channels",
    group: "workspace",
    inHomeSidebar: true,
    labelKey: "nav.channels",
    iconNode: Radio,
    shortcutKey: "c",
    keywords: "channels social accounts connect platforms",
  },
  {
    section: "media",
    group: "workspace",
    inHomeSidebar: true,
    labelKey: "nav.media",
    iconNode: Image,
    shortcutKey: "m",
    keywords: "media library images videos assets",
  },
  {
    section: "analytics",
    group: "workspace",
    inHomeSidebar: true,
    labelKey: "nav.analytics",
    iconNode: BarChart3,
    shortcutKey: "n",
    keywords: "analytics metrics reach engagement",
  },
  {
    section: "agent",
    group: "workspace",
    inHomeSidebar: false,
    labelKey: "nav.agent",
    iconNode: Orbit,
    shortcutKey: "a",
    keywords: "agent ai assistant automation",
  },
  {
    section: "settings",
    group: "workspace",
    inHomeSidebar: true,
    labelKey: "nav.settings",
    iconNode: Settings,
    shortcutKey: "s",
    keywords: "settings workspace preferences billing members appearance",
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

const SIDEBAR_SECTION_IDS = ["posts", "channels", "media", "analytics", "settings"] as const;
const SIDEBAR_GROUP_IDS = ["personal", "workspace"] as const;

export const SidebarSectionIdSchema = Schema.Literals(SIDEBAR_SECTION_IDS);
export type SidebarSectionId = typeof SidebarSectionIdSchema.Type;

export const SidebarGroupIdSchema = Schema.Literals(SIDEBAR_GROUP_IDS);
export type SidebarGroupId = typeof SidebarGroupIdSchema.Type;

export const SidebarConfigSchema = Schema.Struct({
  groupOrder: Schema.Array(SidebarGroupIdSchema),
  personal: Schema.Array(SidebarSectionIdSchema),
  workspace: Schema.Array(SidebarSectionIdSchema),
  hidden: Schema.Array(SidebarSectionIdSchema),
});
export type SidebarConfig = typeof SidebarConfigSchema.Type;

export const RawSidebarConfigSchema = Schema.Struct({
  groupOrder: Schema.optional(Schema.Json),
  personal: Schema.optional(Schema.Json),
  workspace: Schema.optional(Schema.Json),
  hidden: Schema.optional(Schema.Json),
});
export type RawSidebarConfig = typeof RawSidebarConfigSchema.Type;

const isSidebarGroupId = Schema.is(SidebarGroupIdSchema);
const isSidebarSectionId = Schema.is(SidebarSectionIdSchema);
const isJsonArray = Schema.is(Schema.Array(Schema.Json));

export const DEFAULT_SIDEBAR_CONFIG: SidebarConfig = {
  groupOrder: ["personal", "workspace"],
  personal: ["posts"],
  workspace: ["channels", "media", "analytics", "settings"],
  hidden: [],
};

/**
 * Self-healing normalization for persisted sidebar layouts: guarantees both
 * groups appear once, every Home destination appears once across Personal and
 * Workspace, and at least one destination remains visible.
 */
export const normalizeSidebarConfig = (raw: RawSidebarConfig | null | undefined): SidebarConfig => {
  if (raw === null || raw === undefined) {
    return DEFAULT_SIDEBAR_CONFIG;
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
  const personal: Array<SidebarSectionId> = [];
  const workspace: Array<SidebarSectionId> = [];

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

  collect(raw.personal, personal);
  collect(raw.workspace, workspace);

  for (const id of DEFAULT_SIDEBAR_CONFIG.personal) {
    if (!seen.has(id)) {
      seen.add(id);
      personal.push(id);
    }
  }
  for (const id of DEFAULT_SIDEBAR_CONFIG.workspace) {
    if (!seen.has(id)) {
      seen.add(id);
      workspace.push(id);
    }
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

  return { groupOrder, personal, workspace, hidden };
};

export const isDefaultSidebarConfig = (config: SidebarConfig): boolean =>
  config.groupOrder.length === DEFAULT_SIDEBAR_CONFIG.groupOrder.length &&
  config.groupOrder.every((g, i) => g === DEFAULT_SIDEBAR_CONFIG.groupOrder[i]) &&
  config.personal.length === DEFAULT_SIDEBAR_CONFIG.personal.length &&
  config.personal.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.personal[i]) &&
  config.workspace.length === DEFAULT_SIDEBAR_CONFIG.workspace.length &&
  config.workspace.every((id, i) => id === DEFAULT_SIDEBAR_CONFIG.workspace[i]) &&
  config.hidden.length === 0;

export const swapSidebarGroups = (config: SidebarConfig): SidebarConfig => ({
  ...config,
  groupOrder: [...config.groupOrder].reverse(),
});

/**
 * Moves a sidebar item to a specific group and index (supports both intra-group
 * reordering and dragging items between Personal and Workspace).
 */
export const moveSidebarItemTo = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  targetGroup: SidebarGroupId,
  targetIndex: number,
): SidebarConfig => {
  const personal = config.personal.filter((id) => id !== itemId);
  const workspace = config.workspace.filter((id) => id !== itemId);
  const targetList = targetGroup === "personal" ? personal : workspace;
  const clamped = Math.max(0, Math.min(targetList.length, targetIndex));
  targetList.splice(clamped, 0, itemId);
  return { ...config, personal, workspace };
};

/**
 * Steps a sidebar item up (`-1`) or down (`1`) across the ordered Personal and
 * Workspace sections, seamlessly crossing the section boundary at edges.
 */
export const stepSidebarItem = (
  config: SidebarConfig,
  itemId: SidebarSectionId,
  delta: -1 | 1,
): SidebarConfig => {
  const firstGroup = config.groupOrder[0] ?? "personal";
  const secondGroup = config.groupOrder[1] ?? "workspace";
  const inFirst = config[firstGroup].indexOf(itemId);
  if (inFirst !== -1) {
    const nextIdx = inFirst + delta;
    if (nextIdx >= 0 && nextIdx < config[firstGroup].length) {
      return moveSidebarItemTo(config, itemId, firstGroup, nextIdx);
    }
    if (delta === 1) {
      return moveSidebarItemTo(config, itemId, secondGroup, 0);
    }
    return config;
  }
  const inSecond = config[secondGroup].indexOf(itemId);
  if (inSecond !== -1) {
    const nextIdx = inSecond + delta;
    if (nextIdx >= 0 && nextIdx < config[secondGroup].length) {
      return moveSidebarItemTo(config, itemId, secondGroup, nextIdx);
    }
    if (delta === -1) {
      return moveSidebarItemTo(config, itemId, firstGroup, config[firstGroup].length);
    }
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
