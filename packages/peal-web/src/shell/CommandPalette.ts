import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import fuzzysort from "fuzzysort";
import {
  ArrowRightLeft,
  Calendar,
  Command as CommandIcon,
  FileEdit,
  Keyboard,
  LogOut,
  Moon,
  PanelLeft,
  Search,
  SlidersHorizontal,
  SquarePen,
  Sun,
  Trash2,
} from "lucide";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { AppRoute, sectionRoute, WorkspaceSectionSchema, type WorkspaceSection } from "#routes";
import { DESKTOP_SIDEBAR_QUERY } from "#shell/Navigation";
import {
  ComposeUiMessage,
  ComposeUiProvider,
  SelectionActionsMessage,
  SelectionActionsProvider,
  SelectionContextSchema,
  ShellUiMessage,
  ShellUiProvider,
  ThemeMessage,
  ThemeProvider,
  WorkspaceSummarySchema,
  type SelectionContext,
} from "#shell/providers";
import { isHomeWorkspaceSection, workspaceSections } from "#shell/sections";
import { Combobox, ComboboxGroup, ComboboxGroupLabel, ComboboxList } from "#ui/combobox";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Kbd } from "#ui/kbd";

interface PaletteAction {
  readonly id: string;
  readonly label: string;
  readonly keywords: string;
  readonly group: string;
  readonly shortcut?: readonly string[] | undefined;
  readonly iconNode: typeof Search;
  readonly destructive?: boolean | undefined;
  readonly kind:
    | { readonly _tag: "SelectionAction"; readonly actionId: string }
    | { readonly _tag: "Navigate"; readonly section: WorkspaceSection }
    | {
        readonly _tag: "OpenPostsView";
        readonly view?: string | undefined;
        readonly layout?: string | undefined;
      }
    | { readonly _tag: "SwitchWorkspace"; readonly slug: string }
    | { readonly _tag: "Compose" }
    | { readonly _tag: "ToggleSidebar" }
    | { readonly _tag: "ToggleTheme" }
    | { readonly _tag: "OpenPreferences" }
    | { readonly _tag: "OpenShortcuts" }
    | { readonly _tag: "SignOut" };
}

interface PreparedEntry {
  readonly action: PaletteAction;
  readonly labelTarget: ReturnType<typeof fuzzysort.prepare>;
  readonly keywordsTarget: ReturnType<typeof fuzzysort.prepare>;
}

// GC-safe memoization of prepared fuzzysort targets keyed by action list identity.
const preparedCache = new WeakMap<ReadonlyArray<PaletteAction>, ReadonlyArray<PreparedEntry>>();

const prepareActions = (actions: ReadonlyArray<PaletteAction>): ReadonlyArray<PreparedEntry> => {
  const cached = preparedCache.get(actions);
  if (cached !== undefined) {
    return cached;
  }
  const entries = actions.map((action) => ({
    action,
    labelTarget: fuzzysort.prepare(action.label),
    keywordsTarget: fuzzysort.prepare(action.keywords),
  }));
  preparedCache.set(actions, entries);
  return entries;
};

const buildActions = (
  isDark: boolean,
  isSignedIn: boolean,
  canToggleSidebar: boolean,
): ReadonlyArray<PaletteAction> => [
  {
    id: "action:compose",
    label: t("posts.new"),
    keywords: "new post create draft compose schedule write",
    group: t("palette.group.actions"),
    shortcut: ["C"],
    iconNode: SquarePen,
    kind: { _tag: "Compose" },
  },
  ...workspaceSections.map((spec): PaletteAction => ({
    id: `nav:${spec.section}`,
    label: t("palette.goTo", { section: t(spec.labelKey) }),
    keywords: spec.keywords,
    group: t("palette.group.navigation"),
    shortcut: ["G", spec.shortcutKey.toUpperCase()],
    iconNode: spec.iconNode,
    kind: { _tag: "Navigate", section: spec.section },
  })),
  {
    id: "nav:posts-calendar",
    label: t("palette.goTo", { section: t("posts.layout.calendar") }),
    keywords: "calendar schedule timeline week month posts",
    group: t("palette.group.navigation"),
    shortcut: ["G", "L"],
    iconNode: Calendar,
    kind: { _tag: "OpenPostsView", layout: "calendar" },
  },
  {
    id: "nav:posts-drafts",
    label: t("palette.goTo", { section: t("posts.tab.drafts") }),
    keywords: "drafts composing writing posts",
    group: t("palette.group.navigation"),
    shortcut: ["G", "D"],
    iconNode: FileEdit,
    kind: { _tag: "OpenPostsView", view: "drafts" },
  },
  ...(canToggleSidebar
    ? [
        {
          id: "action:toggle-sidebar",
          label: t("nav.toggleSidebar"),
          keywords: "sidebar navigation collapse expand hide show panel left",
          group: t("palette.group.actions"),
          shortcut: ["["],
          iconNode: PanelLeft,
          kind: { _tag: "ToggleSidebar" as const },
        },
      ]
    : []),
  {
    id: "action:preferences",
    label: t("nav.preferences"),
    keywords: "preferences theme appearance sidebar customize shortcuts",
    group: t("palette.group.actions"),
    iconNode: SlidersHorizontal,
    kind: { _tag: "OpenPreferences" },
  },
  {
    id: "action:shortcuts",
    label: t("help.shortcuts"),
    keywords: "keyboard shortcuts hotkeys keybindings help",
    group: t("palette.group.actions"),
    shortcut: ["⌘", "/"],
    iconNode: Keyboard,
    kind: { _tag: "OpenShortcuts" },
  },
  {
    id: "action:theme",
    label: isDark ? t("theme.switchToLight") : t("theme.switchToDark"),
    keywords: "theme appearance dark light mode color",
    group: t("palette.group.actions"),
    iconNode: isDark ? Sun : Moon,
    kind: { _tag: "ToggleTheme" },
  },
  ...(isSignedIn
    ? [
        {
          id: "action:sign-out",
          label: t("auth.signOut"),
          keywords: "sign out logout leave account session",
          group: t("palette.group.actions"),
          iconNode: LogOut,
          kind: { _tag: "SignOut" as const },
        },
      ]
    : []),
];

// Stable per-(theme, signedIn, canToggleSidebar) base catalogs so WeakMap prepared targets stay hot.
const catalogs = {
  darkSignedOutSidebar: buildActions(true, false, true),
  darkSignedOutNoSidebar: buildActions(true, false, false),
  darkSignedInSidebar: buildActions(true, true, true),
  darkSignedInNoSidebar: buildActions(true, true, false),
  lightSignedOutSidebar: buildActions(false, false, true),
  lightSignedOutNoSidebar: buildActions(false, false, false),
  lightSignedInSidebar: buildActions(false, true, true),
  lightSignedInNoSidebar: buildActions(false, true, false),
};

const isString = Schema.is(Schema.String);

const baseCatalogFor = (
  isDark: boolean,
  isSignedIn: boolean,
  canToggleSidebar: boolean,
): ReadonlyArray<PaletteAction> => {
  if (isDark) {
    if (isSignedIn) {
      return canToggleSidebar ? catalogs.darkSignedInSidebar : catalogs.darkSignedInNoSidebar;
    }
    return canToggleSidebar ? catalogs.darkSignedOutSidebar : catalogs.darkSignedOutNoSidebar;
  }
  if (isSignedIn) {
    return canToggleSidebar ? catalogs.lightSignedInSidebar : catalogs.lightSignedInNoSidebar;
  }
  return canToggleSidebar ? catalogs.lightSignedOutSidebar : catalogs.lightSignedOutNoSidebar;
};

const catalogFor = (
  isDark: boolean,
  isSignedIn: boolean,
  canToggleSidebar: boolean,
  currentWorkspace: string,
  workspaces: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
  selectionContext: SelectionContext | null,
): ReadonlyArray<PaletteAction> => {
  const base = baseCatalogFor(isDark, isSignedIn, canToggleSidebar);
  const others = workspaces.filter((ws) => ws.slug !== currentWorkspace);
  const selectionActions: ReadonlyArray<PaletteAction> =
    selectionContext === null || selectionContext.count <= 0
      ? []
      : selectionContext.actions.map((item): PaletteAction => ({
          id: `sel:${item.id}`,
          label: item.label,
          keywords: `${selectionContext.groupLabel} ${item.label} bulk selection actions`,
          group: selectionContext.groupLabel,
          ...(item.shortcut === undefined ? {} : { shortcut: item.shortcut }),
          iconNode: item.destructive === true ? Trash2 : CommandIcon,
          destructive: item.destructive,
          kind: { _tag: "SelectionAction", actionId: item.id },
        }));
  if (others.length === 0 && selectionActions.length === 0) {
    return base;
  }
  return [
    ...selectionActions,
    ...base,
    ...others.map((ws): PaletteAction => ({
      id: `ws:${ws.slug}`,
      label: t("workspace.switchTo", { name: ws.name }),
      keywords: `switch workspace ${ws.name} ${ws.slug}`,
      group: t("nav.workspace"),
      iconNode: ArrowRightLeft,
      kind: { _tag: "SwitchWorkspace", slug: ws.slug },
    })),
  ];
};

const rankActions = (
  actions: ReadonlyArray<PaletteAction>,
  query: string,
): ReadonlyArray<PaletteAction> => {
  const trimmed = query.trim();
  if (trimmed === "") {
    return actions;
  }
  const results = fuzzysort.go(trimmed, prepareActions(actions), {
    keys: ["labelTarget", "keywordsTarget"],
    threshold: 0.15,
    limit: 24,
  });
  return results.map((result) => result.obj.action);
};

const PaletteBodyProps = Schema.Struct({
  workspace: Schema.String,
  workspaces: Schema.optionalKey(Schema.Array(WorkspaceSummarySchema)),
  selectionContext: Schema.NullOr(SelectionContextSchema),
  isDark: Schema.Boolean,
  isSignedIn: Schema.Boolean,
  canToggleSidebar: Schema.Boolean,
});

const PaletteBodyEvents = UiSchema.TaggedEnum({
  Closed: {},
  RequestedSelectionAction: { actionId: Schema.String },
  RequestedNavigate: { section: WorkspaceSectionSchema },
  RequestedPostsView: {
    view: Schema.NullOr(Schema.String),
    layout: Schema.NullOr(Schema.String),
  },
  RequestedSwitchWorkspace: { slug: Schema.String },
  RequestedCompose: {},
  RequestedToggleSidebar: {},
  RequestedToggleTheme: {},
  RequestedPreferences: {},
  RequestedShortcuts: {},
  RequestedSignOut: {},
});

const PaletteBodyMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  PickedAction: { id: Schema.String },
  Closed: {},
});

const PaletteBody = Html.component({
  name: "CommandPaletteBody",
  restore: false,
  props: PaletteBodyProps,
  model: Schema.Struct({ query: Schema.String }),
  message: PaletteBodyMessage,
  events: PaletteBodyEvents,
}).make({
  init: () => ({ query: "" }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),

    Closed: ($) => $.emit(PaletteBodyEvents.Closed()),

    PickedAction: ($, { id }) => {
      const actions = catalogFor(
        $.props.isDark,
        $.props.isSignedIn,
        $.props.canToggleSidebar,
        $.props.workspace,
        $.props.workspaces ?? [],
        $.props.selectionContext,
      );
      const found = actions.find((item) => item.id === id);
      if (found === undefined) {
        return $.emit(PaletteBodyEvents.Closed());
      }
      return Match.value(found.kind).pipe(
        Match.tagsExhaustive({
          SelectionAction: (kind) =>
            $.emit(PaletteBodyEvents.RequestedSelectionAction({ actionId: kind.actionId })),
          Compose: () => $.emit(PaletteBodyEvents.RequestedCompose()),
          ToggleSidebar: () => $.emit(PaletteBodyEvents.RequestedToggleSidebar()),
          SwitchWorkspace: (kind) =>
            $.emit(PaletteBodyEvents.RequestedSwitchWorkspace({ slug: kind.slug })),
          ToggleTheme: () => $.emit(PaletteBodyEvents.RequestedToggleTheme()),
          OpenPreferences: () => $.emit(PaletteBodyEvents.RequestedPreferences()),
          OpenShortcuts: () => $.emit(PaletteBodyEvents.RequestedShortcuts()),
          SignOut: () => $.emit(PaletteBodyEvents.RequestedSignOut()),
          OpenPostsView: (kind) =>
            $.emit(
              PaletteBodyEvents.RequestedPostsView({
                view: kind.view ?? null,
                layout: kind.layout ?? null,
              }),
            ),
          Navigate: (kind) =>
            $.emit(PaletteBodyEvents.RequestedNavigate({ section: kind.section })),
        }),
      );
    },
  },
  view: (h, model) => {
    const actions = catalogFor(
      h.props.isDark,
      h.props.isSignedIn,
      h.props.canToggleSidebar,
      h.props.workspace,
      h.props.workspaces ?? [],
      h.props.selectionContext,
    );
    const isSearching = model.query.trim() !== "";
    const ranked = rankActions(actions, model.query);
    const byId = new Map(ranked.map((item) => [item.id, item]));

    // Omit `group` while fuzzy searching so ranked flat results carry no
    // dangling `aria-labelledby` IDREFs to hidden group headers.
    const comboboxItems = ranked.map((item) => ({
      value: item.id,
      label: item.label,
      ...(isSearching ? {} : { group: item.group }),
    }));

    return Combobox(h, {
      key: "command-palette-combobox",
      props: {
        open: true,
        inline: true,
        filter: "none",
        inputValue: model.query,
        items: comboboxItems,
        autoHighlight: true,
        highlightItemOnHover: true,
        loopFocus: true,
      },
      onEmit: {
        Highlighted: () => undefined,
        RequestedOpen: () => undefined,
        // Keep the current query stable during the 150ms exit transition
        // instead of flashing the picked action's label into the input.
        RequestedInputValue: ({ inputValue, reason }) =>
          reason === "item-press"
            ? undefined
            : PaletteBodyMessage.UpdatedQuery({ query: inputValue }),
        Picked: ({ value }) =>
          isString(value) ? PaletteBodyMessage.PickedAction({ id: value }) : undefined,
        RequestedClose: () => PaletteBodyMessage.Closed(),
        Settled: () => undefined,
      },
      view: (cb) => {
        const renderItem = (value: string) => {
          const action = byId.get(value);
          if (action === undefined) {
            return undefined;
          }
          return cb
            .item({
              value,
              element: h.div.class(
                cn(
                  "rounded-control mx-1.5 flex h-10 shrink-0 cursor-default items-center gap-2.5 px-2.5 " +
                    "data-[highlighted]:bg-surface-overlay-control text-[13px] outline-none select-none",
                  action.destructive === true
                    ? "text-danger-text data-[highlighted]:text-danger-text"
                    : "text-ink-secondary data-[highlighted]:text-ink-primary",
                ),
              ),
            })
            .children(
              icon(h, action.iconNode, {
                class: cn(
                  "size-3.5",
                  action.destructive === true ? "text-danger-text" : "text-ink-tertiary",
                ),
              }),
              h.span.class("min-w-0 flex-1 truncate").children(action.label),
              action.shortcut !== undefined &&
                h.span
                  .class("flex shrink-0 items-center gap-1 text-[11px] text-ink-tertiary")
                  .children(
                    ...action.shortcut.flatMap((key, index) =>
                      index === 0
                        ? [Kbd(h).children(key)]
                        : [
                            h.span.class("text-[10px]").children(t("palette.then")),
                            Kbd(h).children(key),
                          ],
                    ),
                  ),
            );
        };

        return h.div.class("flex min-h-0 flex-1 flex-col").children(
          h.div.class("flex items-center border-b-[0.5px] border-hairline px-3.5").children(
            icon(h, Search, { class: "mr-2 size-3.5 text-ink-tertiary" }),
            cb.input(
              h.input
                .attrs({
                  "aria-label": t("palette.label"),
                  placeholder: t("palette.placeholder"),
                  autofocus: "",
                })
                .class(
                  "h-11 w-full min-w-0 border-0 bg-transparent text-[13px] text-ink-primary " +
                    "placeholder:text-ink-tertiary focus:outline-none",
                ),
            ),
          ),
          ComboboxList(h, cb, { class: "flex-1 gap-0 overflow-y-auto py-1.5" })
            .attr("aria-label", t("palette.label"))
            .children(
              ...cb.groups.flatMap((group) => {
                if (group.key === undefined) {
                  return group.items.map((item) => renderItem(item.value));
                }
                return [
                  ComboboxGroup(h, cb, {
                    group: group.key,
                    class: "mb-1 gap-0 py-0",
                  }).children(
                    ComboboxGroupLabel(h, cb, {
                      group: group.key,
                      class: "px-4 pt-2 pb-1",
                    }).children(group.key),
                    ...group.items.map((item) => renderItem(item.value)),
                  ),
                ];
              }),
            ),
          // Keep the `aria-live="polite"` status node rendered without toggling
          // `display: none` so screen readers reliably announce empty results.
          cb
            .empty(
              h.div.class(
                cn("text-ink-tertiary text-center text-xs", cb.listEmpty ? "px-4 py-8" : "sr-only"),
              ),
            )
            .children(cb.listEmpty && t("palette.empty")),
        );
      },
    });
  },
});

const IslandProps = Schema.Struct({
  workspace: Schema.String,
  activeSection: Schema.optionalKey(Schema.NullOr(WorkspaceSectionSchema)),
  workspaces: Schema.optionalKey(Schema.Array(WorkspaceSummarySchema)),
});

const IslandMessage = UiSchema.TaggedEnum({
  SyncedShellModal: { open: Schema.Boolean },
  MediaChanged: { isDesktop: Schema.Boolean },
  OpenedPalette: {},
  ToggledPalette: {},
  ClosedPalette: {},
  TriggeredSelectionAction: { actionId: Schema.String },
  ComposedFromPalette: {},
  ToggledSidebarFromPalette: {},
  SwitchedWorkspaceFromPalette: { slug: Schema.String },
  ToggledThemeFromPalette: {},
  OpenedPreferencesFromPalette: {},
  OpenedShortcutsFromPalette: {},
  SignedOutFromPalette: {},
  JumpedSection: { section: WorkspaceSectionSchema },
  JumpedPostsView: {
    view: Schema.NullOr(Schema.String),
    layout: Schema.NullOr(Schema.String),
  },
});

const sectionKeyBindings = [
  ...workspaceSections.map((spec) => ({
    keys: ["g", spec.shortcutKey] as const,
    message: IslandMessage.JumpedSection({ section: spec.section }),
  })),
  {
    keys: ["g", "l"] as const,
    message: IslandMessage.JumpedPostsView({ view: null, layout: "calendar" }),
  },
  {
    keys: ["g", "d"] as const,
    message: IslandMessage.JumpedPostsView({ view: "drafts", layout: null }),
  },
];

/**
 * Isolated sibling island owning global keyboard shortcuts (`⌘K`, `G then *`)
 * and the Command Palette Dialog. Reads `ShellUiProvider` and `ThemeProvider`
 * so opening/typing in `⌘K` never re-renders `<main>`.
 */
export const CommandPaletteIsland = Html.component({
  name: "CommandPaletteIsland",
  restore: false,
  props: IslandProps,
  model: Schema.Struct({ shellModalOpen: Schema.Boolean, isDesktop: Schema.Boolean }),
  message: IslandMessage,
  reads: {
    shell: {
      provider: ShellUiProvider,
      onChange: (shell) =>
        IslandMessage.SyncedShellModal({
          open:
            shell.paletteOpen ||
            shell.helpMenuOpen ||
            shell.mobileDrawerOpen ||
            shell.shortcutsOpen ||
            shell.customizeSidebarOpen ||
            shell.preferencesOpen,
        }),
    },
    theme: ThemeProvider,
    auth: { provider: AuthProvider, optional: true },
    compose: { provider: ComposeUiProvider, optional: true },
    selection: { provider: SelectionActionsProvider, optional: true },
  },
}).make({
  init: () => ({ shellModalOpen: false, isDesktop: true }),
  update: {
    SyncedShellModal: ($, { open }) =>
      $.model.shellModalOpen === open ? $.model : $.evolve({ shellModalOpen: open }),

    MediaChanged: ($, { isDesktop }) =>
      $.model.isDesktop === isDesktop ? $.model : $.evolve({ isDesktop }),

    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),

    ToggledPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.TogglePalette()),

    ClosedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.ClosePalette()),

    TriggeredSelectionAction: ($, { actionId }) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette()).send(
        SelectionActionsProvider,
        SelectionActionsMessage.TriggerAction({ actionId }),
      ),

    ComposedFromPalette: ($) => {
      const step = $.send(ShellUiProvider, ShellUiMessage.ClosePalette())
        .send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed())
        .send(ComposeUiProvider, ComposeUiMessage.RequestCompose());
      return $.props.activeSection === "posts"
        ? step
        : step.run(
            Router.push(AppRoute, sectionRoute($.props.workspace, "posts")).pipe(Command.asNoop),
          );
    },

    ToggledSidebarFromPalette: ($) => {
      const closed = $.send(ShellUiProvider, ShellUiMessage.ClosePalette());
      const canToggle = $.model.isDesktop && isHomeWorkspaceSection($.props.activeSection);
      return canToggle
        ? closed.send(ShellUiProvider, ShellUiMessage.ToggleDesktopSidebar())
        : closed;
    },

    SwitchedWorkspaceFromPalette: ($, { slug }) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette())
        .send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed())
        .run(Router.push(AppRoute, sectionRoute(slug, "posts")).pipe(Command.asNoop)),

    ToggledThemeFromPalette: ($) =>
      $.send(ThemeProvider, ThemeMessage.Toggled()).send(
        ShellUiProvider,
        ShellUiMessage.ClosePalette(),
      ),

    OpenedPreferencesFromPalette: ($) =>
      $.send(ShellUiProvider, ShellUiMessage.OpenPreferences({})),

    OpenedShortcutsFromPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenShortcuts()),

    SignedOutFromPalette: ($) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette()).send(
        AuthProvider,
        AuthMessage.SignOutRequested(),
      ),

    JumpedSection: ($, { section }) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette())
        .send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed())
        .run(Router.push(AppRoute, sectionRoute($.props.workspace, section)).pipe(Command.asNoop)),

    JumpedPostsView: ($, { view, layout }) =>
      $.send(ShellUiProvider, ShellUiMessage.ClosePalette())
        .send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed())
        .run(
          Router.push(
            AppRoute,
            AppRoute.WorkspacePosts({
              params: { workspace: $.props.workspace },
              search: {
                ...(view === null ? {} : { view }),
                ...(layout === null ? {} : { layout }),
              },
            }),
          ).pipe(Command.asNoop),
        ),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery(DESKTOP_SIDEBAR_QUERY, (isDesktop) =>
      IslandMessage.MediaChanged({ isDesktop }),
    ),
    HtmlSubscription.keySequences(
      [
        {
          key: "k",
          mod: true,
          // Allow ⌘K to close itself or replace the shell sidebar drawer,
          // without stacking over unrelated modal dialogs inside `<main>`.
          whileModal: model.shellModalOpen,
          whileTyping: true,
          message: IslandMessage.ToggledPalette(),
        },
        ...sectionKeyBindings,
      ],
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const { paletteOpen, paletteOpenSeq } = h.reads.shell;
    const isDark = h.reads.theme === "dark";
    const isSignedIn = h.reads.auth?.status === "signed-in";
    const canToggleSidebar = model.isDesktop && isHomeWorkspaceSection(h.props.activeSection);
    const rawSelection = h.reads.selection?.context ?? null;
    const activeSelectionContext =
      rawSelection !== null &&
      rawSelection.count > 0 &&
      rawSelection.section === h.props.activeSection
        ? rawSelection
        : null;

    return Dialog(h, {
      key: "command-palette-dialog",
      props: { open: paletteOpen },
      onEmit: {
        RequestedOpen: () => IslandMessage.OpenedPalette(),
        RequestedClose: () => IslandMessage.ClosedPalette(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog, { subtle: true }),
          DialogViewport(h, dialog, { align: "top" }).children(
            DialogPopup(h, dialog, { variant: "palette" }).children(
              DialogTitle(h, dialog, { class: "sr-only" }).children(t("palette.label")),
              PaletteBody(h, {
                key: `palette-body-${paletteOpenSeq}`,
                props: {
                  workspace: h.props.workspace,
                  ...(h.props.workspaces === undefined ? {} : { workspaces: h.props.workspaces }),
                  selectionContext: activeSelectionContext,
                  isDark,
                  isSignedIn,
                  canToggleSidebar,
                },
                onEmit: {
                  Closed: () => IslandMessage.ClosedPalette(),
                  RequestedSelectionAction: ({ actionId }) =>
                    IslandMessage.TriggeredSelectionAction({ actionId }),
                  RequestedNavigate: ({ section }) => IslandMessage.JumpedSection({ section }),
                  RequestedPostsView: ({ view, layout }) =>
                    IslandMessage.JumpedPostsView({ view, layout }),
                  RequestedSwitchWorkspace: ({ slug }) =>
                    IslandMessage.SwitchedWorkspaceFromPalette({ slug }),
                  RequestedCompose: () => IslandMessage.ComposedFromPalette(),
                  RequestedToggleSidebar: () => IslandMessage.ToggledSidebarFromPalette(),
                  RequestedToggleTheme: () => IslandMessage.ToggledThemeFromPalette(),
                  RequestedPreferences: () => IslandMessage.OpenedPreferencesFromPalette(),
                  RequestedShortcuts: () => IslandMessage.OpenedShortcutsFromPalette(),
                  RequestedSignOut: () => IslandMessage.SignedOutFromPalette(),
                },
              }),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
