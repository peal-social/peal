import {
  BarChart3,
  Calendar,
  FileEdit,
  Image,
  Inbox,
  LayoutList,
  Radio,
  Settings,
  Sparkles,
} from "lucide";
import type { MessageKey } from "#lib/i18n";
import type { WorkspaceSection } from "#routes";

export interface WorkspaceSectionSpec {
  readonly section: WorkspaceSection;
  readonly group: "primary" | "workspace";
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
    labelKey: "nav.posts",
    iconNode: LayoutList,
    shortcutKey: "p",
    keywords: "posts publishing schedule queue",
  },
  {
    section: "inbox",
    group: "primary",
    labelKey: "nav.inbox",
    iconNode: Inbox,
    shortcutKey: "i",
    keywords: "inbox comments messages mentions",
  },
  {
    section: "calendar",
    group: "primary",
    labelKey: "nav.calendar",
    iconNode: Calendar,
    shortcutKey: "l",
    keywords: "calendar schedule timeline week month",
  },
  {
    section: "drafts",
    group: "primary",
    labelKey: "nav.drafts",
    iconNode: FileEdit,
    shortcutKey: "d",
    keywords: "drafts composing writing",
  },
  {
    section: "channels",
    group: "workspace",
    labelKey: "nav.channels",
    iconNode: Radio,
    shortcutKey: "c",
    keywords: "channels social accounts connect platforms",
  },
  {
    section: "media",
    group: "workspace",
    labelKey: "nav.media",
    iconNode: Image,
    shortcutKey: "m",
    keywords: "media library images videos assets",
  },
  {
    section: "analytics",
    group: "workspace",
    labelKey: "nav.analytics",
    iconNode: BarChart3,
    shortcutKey: "n",
    keywords: "analytics metrics reach engagement",
  },
  {
    section: "agent",
    group: "workspace",
    labelKey: "nav.agent",
    iconNode: Sparkles,
    shortcutKey: "a",
    keywords: "agent ai assistant automation",
  },
  {
    section: "settings",
    group: "workspace",
    labelKey: "nav.settings",
    iconNode: Settings,
    shortcutKey: "s",
    keywords: "settings workspace preferences billing members",
  },
];

export const primarySections: ReadonlyArray<WorkspaceSectionSpec> = workspaceSections.filter(
  (spec) => spec.group === "primary",
);

export const workspaceGroupSections: ReadonlyArray<WorkspaceSectionSpec> = workspaceSections.filter(
  (spec) => spec.group === "workspace",
);

export const sectionSpecById: Readonly<Record<WorkspaceSection, WorkspaceSectionSpec>> =
  Object.fromEntries(workspaceSections.map((spec) => [spec.section, spec])) as Readonly<
    Record<WorkspaceSection, WorkspaceSectionSpec>
  >;
