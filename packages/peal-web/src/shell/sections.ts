import { BarChart3, Image, Inbox, LayoutList, Radio, Settings, Sparkles } from "lucide";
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
    iconNode: Sparkles,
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

export const sidebarPrimarySections: ReadonlyArray<WorkspaceSectionSpec> = workspaceSections.filter(
  (spec) => spec.inHomeSidebar && spec.group === "primary",
);

export const sidebarWorkspaceSections: ReadonlyArray<WorkspaceSectionSpec> =
  workspaceSections.filter((spec) => spec.inHomeSidebar && spec.group === "workspace");

export const sectionSpecById: Readonly<Record<WorkspaceSection, WorkspaceSectionSpec>> =
  Object.fromEntries(workspaceSections.map((spec) => [spec.section, spec])) as Readonly<
    Record<WorkspaceSection, WorkspaceSectionSpec>
  >;
