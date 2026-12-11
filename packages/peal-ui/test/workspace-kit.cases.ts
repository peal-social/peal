import { Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Case } from "effect/ui/testing";
import { Calendar, Inbox, LayoutList, Plus } from "lucide";
import {
  clearSelection,
  initialListSelection,
  ListSelectionState,
  moveCursor,
  toggleSelected,
} from "../src/effect/keyboard/list-selection";
import { uiShortcutSheet } from "../src/effect/keyboard/shortcut-sheet";
import { uiCommand } from "../src/effect/overlays/command";
import type { CommandItem } from "../src/effect/overlays/command";
import { uiCollapsible } from "../src/effect/primitives/collapsible";
import { uiFilterChip, uiKeyValueRow, uiMetricTile } from "../src/effect/primitives/display";
import { uiToggleGroup } from "../src/effect/primitives/toggle";
import { uiToolbar } from "../src/effect/primitives/toolbar";
import { uiDataGroupHeader, uiDataList, uiDataRow } from "../src/effect/workspace/data-list";
import { uiRail, uiRailAccount, uiRailItem, uiRailSwitcher } from "../src/effect/workspace/rail";
import { uiWorkspaceShell } from "../src/effect/workspace/shell";
import { uiSidebarItem, uiSidebarSection } from "../src/effect/workspace/sidebar";
import { uiInspectorPane, uiSplitPane } from "../src/effect/workspace/split-pane";
import { uiViewBar } from "../src/effect/workspace/view-bar";

export const WorkspaceKitMsg = UiSchema.TaggedEnum({
  ChangedTooltip: { tooltip: Schema.NullOr(Schema.String) },
  ChangedCommandQuery: { query: Schema.String },
  ChangedShortcutsQuery: { query: Schema.String },
  ChangedLayout: { value: Schema.Array(Schema.String) },
  ClosedAccountMenu: {},
  ClosedCommand: {},
  ClosedInspector: {},
  ClosedMobile: {},
  ClosedShortcuts: {},
  ClosedSwitcher: {},
  MovedRowDown: {},
  OpenedAccountMenu: {},
  OpenedCommand: {},
  OpenedInspector: { key: Schema.String },
  OpenedMobile: {},
  OpenedShortcuts: {},
  OpenedSwitcher: {},
  PoppedCommandSubpage: {},
  SelectedCommand: { id: Schema.String },
  SelectedRow: { key: Schema.String },
  ToggledCollapsed: {},
  ToggledSection: { open: Schema.Boolean },
});

export const WorkspaceKitModel = Schema.Struct({
  accountOpen: Schema.Boolean,
  tooltip: Schema.NullOr(Schema.String),
  collapsed: Schema.Boolean,
  commandOpen: Schema.Boolean,
  commandQuery: Schema.String,
  commandSubpage: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
  inspectorKey: Schema.NullOr(Schema.String),
  lastCommand: Schema.NullOr(Schema.String),
  layout: Schema.Array(Schema.String),
  mobileOpen: Schema.Boolean,
  sectionOpen: Schema.Boolean,
  selection: ListSelectionState,
  shortcutsOpen: Schema.Boolean,
  shortcutsQuery: Schema.String,
  switcherOpen: Schema.Boolean,
});

const demoRows = [
  {
    date: "Dec 8",
    id: "PST-104",
    key: "pst-104",
    title: "Spring launch thread",
    tone: "brand" as const,
  },
  {
    date: "Dec 9",
    id: "PST-105",
    key: "pst-105",
    title: "Dual-theme token notes",
    tone: "success" as const,
  },
  {
    date: "Dec 12",
    id: "PST-108",
    key: "pst-108",
    title: "Campaign reel awaiting review",
    tone: "warning" as const,
  },
];

const demoKeys = demoRows.map((row) => row.key);

const rootCommands: readonly CommandItem[] = [
  { group: "Navigation", id: "nav:posts", label: "Go to Posts", shortcut: ["G", "P"] },
  { group: "Navigation", id: "nav:inbox", label: "Go to Inbox", shortcut: ["G", "I"] },
  { group: "Workspace", hasSubpage: true, id: "sub:theme", label: "Switch theme…" },
];

const themeSubCommands: readonly CommandItem[] = [
  { group: "Theme", id: "theme:dark", label: "Dark mode" },
  { group: "Theme", id: "theme:light", label: "Light mode" },
];

export const WorkspaceKitShowcase = Html.component({
  message: WorkspaceKitMsg,
  model: WorkspaceKitModel,
  name: "WorkspaceKitShowcase",
}).make({
  init: () => ({
    accountOpen: false,
    collapsed: false,
    tooltip: null,
    commandOpen: false,
    commandQuery: "",
    commandSubpage: null,
    inspectorKey: null,
    lastCommand: null,
    layout: ["list"],
    mobileOpen: false,
    sectionOpen: true,
    selection: { ...initialListSelection, activeKey: "pst-104" },
    shortcutsOpen: false,
    shortcutsQuery: "",
    switcherOpen: false,
  }),
  update: {
    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),
    ChangedShortcutsQuery: ($, { query }) => $.evolve({ shortcutsQuery: query }),
    ChangedLayout: ($, { value }) =>
      $.evolve({ layout: value.length > 0 ? [...value] : $.model.layout }),
    ClosedAccountMenu: ($) => $.evolve({ accountOpen: false }),
    ClosedCommand: ($) => $.evolve({ commandOpen: false, commandQuery: "", commandSubpage: null }),
    ClosedInspector: ($) => $.evolve({ inspectorKey: null }),
    ClosedMobile: ($) => $.evolve({ mobileOpen: false }),
    ClosedShortcuts: ($) => $.evolve({ shortcutsOpen: false, shortcutsQuery: "" }),
    ClosedSwitcher: ($) => $.evolve({ switcherOpen: false }),
    MovedRowDown: ($) => $.evolve({ selection: (sel) => moveCursor(sel, demoKeys, "next") }),
    OpenedAccountMenu: ($) => $.evolve({ accountOpen: true }),
    OpenedCommand: ($) => $.evolve({ commandOpen: true, commandQuery: "", commandSubpage: null }),
    OpenedInspector: ($, { key }) => $.evolve({ inspectorKey: key }),
    OpenedMobile: ($) => $.evolve({ mobileOpen: true }),
    OpenedShortcuts: ($) => $.evolve({ shortcutsOpen: true }),
    OpenedSwitcher: ($) => $.evolve({ switcherOpen: true }),
    PoppedCommandSubpage: ($) => $.evolve({ commandQuery: "", commandSubpage: null }),
    SelectedCommand: ($, { id }) => {
      if (id === "sub:theme") {
        return $.evolve({
          commandQuery: "",
          commandSubpage: { id: "theme", title: "Theme" },
        });
      }

      return $.evolve({
        commandOpen: false,
        commandQuery: "",
        commandSubpage: null,
        lastCommand: id,
      });
    },
    SelectedRow: ($, { key }) =>
      $.evolve({ selection: (sel) => toggleSelected(sel, demoKeys, key) }),
    ChangedTooltip: ($, { tooltip }) => $.evolve({ tooltip }),
    ToggledCollapsed: ($) => $.evolve({ collapsed: (value) => !value }),
    ToggledSection: ($, { open }) => $.evolve({ sectionOpen: open }),
  },
  view: (h, model) => {
    const activeLayout = model.layout[0] ?? "list";
    const items = model.commandSubpage === null ? rootCommands : themeSubCommands;
    const inspected = demoRows.find((row) => row.key === model.inspectorKey);

    return uiWorkspaceShell(h, {
      actions: uiToolbar(h, {
        ariaLabel: "Page actions",
        controls: [
          {
            kind: "button",
            label: "Search",
            onPress: WorkspaceKitMsg.OpenedCommand(),
            value: "search",
            variant: "outline",
          },
          {
            icon: Plus,
            kind: "button",
            label: "New post",
            onPress: WorkspaceKitMsg.OpenedShortcuts(),
            value: "new",
            variant: "brand",
          },
        ],
        key: "header-toolbar",
      }),
      breadcrumbs: [{ label: "Peal Studio" }],
      collapsed: model.collapsed,
      drawerKey: "mobile-nav",
      main: h.div.class("flex min-h-0 flex-1 flex-col").children(
        uiViewBar(h, {
          left: [
            uiToggleGroup(h, {
              ariaLabel: "Layout mode",
              items: [
                { icon: LayoutList, label: "List", value: "list" },
                { icon: Inbox, label: "Split", value: "split" },
                { icon: Calendar, label: "Calendar", value: "calendar" },
              ],
              key: "layout-mode",
              onChange: (value) => WorkspaceKitMsg.ChangedLayout({ value: [...value] }),
              value: model.layout,
              variant: "pill",
            }),
            uiFilterChip(h, { label: "Status", tone: "brand", value: "Scheduled" }),
          ],
          right:
            model.lastCommand !== null
              ? h.span
                  .attr("data-slot", "last-command")
                  .class("font-mono text-xs text-ink-tertiary")
                  .children(model.lastCommand)
              : undefined,
        }),
        activeLayout === "split"
          ? uiSplitPane(h, {
              detail: h.div.class("p-4").children(
                uiMetricTile(h, {
                  delta: "+12%",
                  label: "Scheduled posts",
                  tone: "brand",
                  value: "12",
                }),
              ),
              list: uiDataList(h, {
                ariaLabel: "Split rows",
                children: demoRows.map((row) =>
                  uiDataRow(h, {
                    active: model.selection.activeKey === row.key,
                    identifier: row.id,
                    onOpen: WorkspaceKitMsg.OpenedInspector({ key: row.key }),
                    onToggleSelect: WorkspaceKitMsg.SelectedRow({ key: row.key }),
                    rowKey: row.key,
                    selectable: true,
                    selected: model.selection.selectedKeys.includes(row.key),
                    timestamp: row.date,
                    title: row.title,
                    tone: row.tone,
                  }),
                ),
              }),
            })
          : h.div.class("flex min-h-0 flex-1").children(
              h.div.class("min-w-0 flex-1").children(
                uiDataList(h, {
                  ariaLabel: "Posts",
                  children: [
                    uiDataGroupHeader(h, {
                      count: demoRows.length,
                      title: "Scheduled",
                      tone: "brand",
                    }),
                    ...demoRows.map((row) =>
                      uiDataRow(h, {
                        active: model.selection.activeKey === row.key,
                        identifier: row.id,
                        onOpen: WorkspaceKitMsg.OpenedInspector({ key: row.key }),
                        onToggleSelect: WorkspaceKitMsg.SelectedRow({ key: row.key }),
                        rowKey: row.key,
                        selectable: true,
                        selected: model.selection.selectedKeys.includes(row.key),
                        timestamp: row.date,
                        title: row.title,
                        tone: row.tone,
                      }),
                    ),
                  ],
                  multiselectable: true,
                }),
              ),
              inspected !== undefined &&
                uiInspectorPane(h, {
                  body: [
                    uiKeyValueRow(h, { children: inspected.id, label: "ID" }),
                    uiKeyValueRow(h, { children: inspected.date, label: "Scheduled" }),
                  ],
                  onClose: WorkspaceKitMsg.ClosedInspector(),
                  subtitle: inspected.id,
                  title: inspected.title,
                }),
            ),
      ),
      mobileOpen: model.mobileOpen,
      onCloseMobile: WorkspaceKitMsg.ClosedMobile(),
      onOpenMobile: WorkspaceKitMsg.OpenedMobile(),
      onToggleCollapsed: WorkspaceKitMsg.ToggledCollapsed(),
      overlays: [
        uiCommand(h, {
          items,
          key: "demo-command",
          onClose: () => WorkspaceKitMsg.ClosedCommand(),
          onPopSubpage: () => WorkspaceKitMsg.PoppedCommandSubpage(),
          onQueryChange: (query) => WorkspaceKitMsg.ChangedCommandQuery({ query }),
          onSelect: (id) => WorkspaceKitMsg.SelectedCommand({ id }),
          open: model.commandOpen,
          query: model.commandQuery,
          subpage: model.commandSubpage,
          title: "Command menu",
        }),
        uiShortcutSheet(h, {
          groups: [
            {
              id: "general",
              rows: [
                { keys: ["⌘", "K"], label: "Command menu" },
                { keys: ["G", "P"], label: "Go to Posts" },
              ],
              title: "General",
            },
          ],
          emptyText: "No shortcut matches.",
          key: "demo-shortcuts",
          onClose: () => WorkspaceKitMsg.ClosedShortcuts(),
          onQueryChange: (query) => WorkspaceKitMsg.ChangedShortcutsQuery({ query }),
          open: model.shortcutsOpen,
          query: model.shortcutsQuery,
          searchLabel: "Search shortcuts",
          title: "Keyboard shortcuts",
        }),
      ],
      rail: uiRail(h, {
        foot: uiRailAccount(h, {
          items: [
            { label: "Keyboard shortcuts", shortcut: "?", value: "shortcuts" },
            { label: "Sign out", value: "signout" },
          ],
          key: "account-menu",
          name: "Alex M.",
          onClose: () => WorkspaceKitMsg.ClosedAccountMenu(),
          onOpen: () => WorkspaceKitMsg.OpenedAccountMenu(),
          onSelect: () => WorkspaceKitMsg.ClosedAccountMenu(),
          onTooltipClose: () => WorkspaceKitMsg.ChangedTooltip({ tooltip: null }),
          onTooltipOpen: () => WorkspaceKitMsg.ChangedTooltip({ tooltip: "account" }),
          open: model.accountOpen,
          tooltipLabel: "Account of Alex",
          tooltipOpen: model.tooltip === "account",
          unread: true,
        }),
        items: [
          uiRailItem(h, {
            current: true,
            href: "#home",
            icon: LayoutList,
            key: "rail-home",
            label: "Home",
            shortcut: ["G", "H"],
          }),
          uiRailItem(h, {
            href: "#inbox",
            icon: Inbox,
            key: "rail-inbox",
            label: "Inbox",
            shortcut: ["G", "I"],
          }),
        ],
        label: "Main navigation",
        switcher: uiRailSwitcher(h, {
          createLabel: "New workspace",
          currentName: "Peal Studio",
          key: "ws-switcher",
          onClose: () => WorkspaceKitMsg.ClosedSwitcher(),
          onOpen: () => WorkspaceKitMsg.OpenedSwitcher(),
          onSelectWorkspace: () => WorkspaceKitMsg.ClosedSwitcher(),
          onTooltipClose: () => WorkspaceKitMsg.ChangedTooltip({ tooltip: null }),
          onTooltipOpen: () => WorkspaceKitMsg.ChangedTooltip({ tooltip: "switcher" }),
          open: model.switcherOpen,
          tooltipLabel: "Peal Studio — Switch workspace",
          tooltipOpen: model.tooltip === "switcher",
          workspaces: [{ active: true, id: "ws-1", name: "Peal Studio" }],
        }),
      }),
      sidebar: h.div.class("flex min-h-0 flex-1 flex-col gap-2 px-3").children(
        uiSidebarSection(h, {
          children: [
            uiSidebarItem(h, {
              active: true,
              badge: 12,
              icon: LayoutList,
              label: "Posts",
              shortcut: ["G", "P"],
            }),
            uiSidebarItem(h, {
              badge: 3,
              icon: Calendar,
              label: "Calendar",
              shortcut: ["G", "C"],
            }),
          ],
          title: "Workspace",
        }),
        uiCollapsible(h, {
          children: [uiSidebarItem(h, { label: "Drafts", shortcut: ["G", "D"] })],
          count: 1,
          key: "views-section",
          onToggle: (open) => WorkspaceKitMsg.ToggledSection({ open }),
          open: model.sectionOpen,
          title: "Views",
        }),
      ),
      title: "Posts",
    });
  },
});

export const WorkspaceKitCases = Case.make(WorkspaceKitShowcase, {
  collapsed: {
    layer: Layer.empty,
    messages: [WorkspaceKitMsg.ToggledCollapsed()],
    props: {},
  },
  commandOpen: {
    layer: Layer.empty,
    messages: [WorkspaceKitMsg.OpenedCommand()],
    props: {},
  },
  default: {
    layer: Layer.empty,
    props: {},
  },
  splitView: {
    layer: Layer.empty,
    messages: [WorkspaceKitMsg.ChangedLayout({ value: ["split"] })],
    props: {},
  },
  withInspector: {
    layer: Layer.empty,
    messages: [
      WorkspaceKitMsg.SelectedRow({ key: "pst-104" }),
      WorkspaceKitMsg.OpenedInspector({ key: "pst-104" }),
    ],
    props: {},
  },
});

export { clearSelection };
