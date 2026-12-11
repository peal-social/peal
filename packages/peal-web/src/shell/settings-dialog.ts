import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { uiSkeleton } from "peal-ui/effect/primitives";
import { uiSettingsDialog } from "peal-ui/effect/workspace/settings-dialog";
import { uiSettingsSidebar } from "peal-ui/effect/workspace/sidebar";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute } from "#routes.ts";
import type { AppRouteValue } from "#routes.ts";
import { personalPageAt } from "#shell/navigation.ts";
import type { Page } from "#shell/navigation.ts";
import { settingsSidebarGroupsOf } from "#shell/settings-sidebar.ts";
import { pageLabelOf } from "#shell/workspace-commands.ts";

// The person's own settings open in a dialog over the page they were on
// (DESIGN.md, Dialogs: Settings dialog; INTERACTIONS.md, Settings Dialog).
// Their addresses stay theirs: the app root follows the Router's locations
// and keeps, for the workspace's frame, the page under the dialog and how
// the dialog closes.

/** The workspace a route is in, from its `workspaceId` parameter. */
const workspaceOf = (route: AppRouteValue): string | null =>
  "params" in route &&
  typeof route.params === "object" &&
  route.params !== null &&
  "workspaceId" in route.params &&
  typeof route.params.workspaceId === "string"
    ? route.params.workspaceId
    : null;

/** The personal page a route (without its locale) shows, or null. */
export const personalPageOf = (route: AppRouteValue): Page | null => {
  const workspace = workspaceOf(route);

  return workspace === null ? null : personalPageAt(AppRoute.print(route), workspace);
};

/** What the app root keeps of the settings dialog between locations. */
export const SettingsDialogStateSchema = Schema.Struct({
  /**
   * The page under the dialog, the one the person was on when it opened, or
   * null for the workspace's Home (an address opened directly). It stays
   * once the dialog closes, so Back or Forward into the dialog's entry puts
   * it under the dialog again.
   */
  background: Schema.NullOr(AppRoute),
  /** The history entry of the page under it, when the dialog opened from it in this tab. */
  backgroundIndex: Schema.NullOr(Schema.Finite),
  /** The history entry shown: the Router's, from the first location on. */
  index: Schema.NullOr(Schema.Finite),
  /** The personal page last shown, kept while the dialog fades out. */
  page: Schema.NullOr(AppRoute),
});

export type SettingsDialogState = typeof SettingsDialogStateSchema.Type;

/** The dialog for the first route: a personal page opened directly opens it over Home. */
export const settingsDialogOf = (route: AppRouteValue): SettingsDialogState => ({
  background: null,
  backgroundIndex: null,
  index: null,
  page: personalPageOf(route) === null ? null : route,
});

/** The Router's first location: its history entry, which a reload keeps. */
export const settingsDialogSeeded = (
  state: SettingsDialogState,
  index: number,
): SettingsDialogState => (state.index === null ? { ...state, index } : state);

const noBackground = { background: null, backgroundIndex: null } as const;

/**
 * The dialog once the Router moves from one route to the next (both without
 * their locale):
 * - a personal page pushed from a page of the same workspace opens over it;
 * - one reached from another personal page of the workspace keeps the page
 *   under it;
 * - Back or Forward into the entry right after the page under it opens over
 *   that page again, even from a later page (a post opened from the
 *   Notifications list) or after a reload, Forward from the page right
 *   before it;
 * - any other way (a replace, a jump back over other entries) opens it over
 *   Home, and closing replaces.
 * Leaving the personal pages closes it: the page shown stays for its fade,
 * and the page under it stays until a push or a replace writes over the
 * dialog's entry (a replace of the page under it follows it).
 */
export const settingsDialogAfter = (
  state: SettingsDialogState,
  from: AppRouteValue,
  to: AppRouteValue,
  location: { readonly action: Router.Action; readonly index: number },
): SettingsDialogState => {
  const { action, index } = location;
  const kept = state.background !== null ? state.backgroundIndex : null;

  if (personalPageOf(to) === null) {
    if (kept === null) {
      return { ...state, index };
    }

    if (action === "replace" && index === kept) {
      return { ...state, background: to, index };
    }

    const writtenOver = (action === "push" || action === "replace") && index <= kept + 1;

    return { ...state, ...(writtenOver ? noBackground : {}), index };
  }

  const workspace = workspaceOf(to);
  const sameWorkspace = workspace !== null && workspaceOf(from) === workspace;

  if (sameWorkspace && personalPageOf(from) !== null) {
    return { ...state, index, page: to };
  }

  if (sameWorkspace && action === "push") {
    return {
      background: from,
      backgroundIndex: index - 1,
      index,
      page: to,
    };
  }

  if (
    action === "pop" &&
    kept !== null &&
    index === kept + 1 &&
    state.background !== null &&
    workspaceOf(state.background) === workspace
  ) {
    return { ...state, index, page: to };
  }

  if (sameWorkspace && action === "pop" && state.index !== null && index === state.index + 1) {
    return {
      background: from,
      backgroundIndex: state.index,
      index,
      page: to,
    };
  }

  return { ...noBackground, index, page: to };
};

/**
 * Whether closing goes back through history: the dialog opened over the page
 * under it, one entry back. Otherwise closing puts that page (or Home) in
 * the dialog's entry.
 */
export const settingsDialogClosesBack = (state: SettingsDialogState): boolean =>
  state.background !== null &&
  state.backgroundIndex !== null &&
  state.index !== null &&
  state.index - state.backgroundIndex === 1;

/** The page the workspace's frame shows for a route: the one under the dialog on a personal page. */
const underOf = (state: SettingsDialogState, route: AppRouteValue): string => {
  const workspace = workspaceOf(route);

  if (workspace === null || personalPageOf(route) === null) {
    return AppRoute.print(route);
  }

  return AppRoute.print(
    state.background ?? AppRoute.WorkspaceHome({ params: { workspaceId: workspace } }),
  );
};

/**
 * Whether a move only opened, closed or switched the dialog, the page under
 * it staying as it was, so the app draws no page transition.
 */
export const settingsDialogOnly = (
  before: SettingsDialogState,
  after: SettingsDialogState,
  from: AppRouteValue,
  to: AppRouteValue,
): boolean =>
  (personalPageOf(from) !== null || personalPageOf(to) !== null) &&
  underOf(before, from) === underOf(after, to);

/** What the workspace's frame needs of the dialog. */
export const SettingsDialogPropsSchema = Schema.Struct({
  background: Schema.NullOr(AppRoute),
  closesBack: Schema.Boolean,
  page: Schema.NullOr(AppRoute),
});

export type SettingsDialogProps = typeof SettingsDialogPropsSchema.Type;

export const settingsDialogPropsOf = (state: SettingsDialogState): SettingsDialogProps => ({
  background: state.background,
  closesBack: settingsDialogClosesBack(state),
  page: state.page,
});

const SettingsDialogMsg = UiSchema.TaggedEnum({
  ChangedQuery: { query: Schema.String },
  Followed: { href: Schema.String },
  RequestedClose: {},
  Settled: { open: Schema.Boolean },
  ShowedList: {},
});

/**
 * The dialog asks to close (its close button, Escape, a press outside), a row
 * was pressed, or the dialog has finished opening or fading out.
 */
export const SettingsDialogEvent = UiSchema.TaggedEnum({
  Followed: { href: Schema.String },
  RequestedClose: {},
  Settled: { open: Schema.Boolean },
});

// Below 640px the sheet shows the list or the page: choosing a row moves
// focus to the new page's heading once it is drawn, and the way back to the
// current row of the list (INTERACTIONS.md, Settings Dialog). The page comes
// after the Router has replaced the address, so the command waits for it a
// few frames at most.
const nextFrame = Effect.callback<void>((resume) => {
  globalThis.requestAnimationFrame(() => {
    resume(Effect.void);
  });
});

const focusInDialog = (find: () => HTMLElement | null): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (let frame = 0; frame < 30; frame += 1) {
      yield* nextFrame;

      const found = find();

      if (found !== null) {
        if (!found.hasAttribute("tabindex") && !(found instanceof HTMLAnchorElement)) {
          found.setAttribute("tabindex", "-1");
        }

        found.focus({ preventScroll: true });

        return;
      }
    }
  });

const FocusSettingsPageHeadingCmd = Command.make(
  "SettingsDialog/FocusPageHeading",
  { args: { from: Schema.String } },
  ({ from }) =>
    focusInDialog(() => {
      const pane = globalThis.document.querySelector<HTMLElement>(
        '[data-slot="settings-dialog-content"]',
      );

      return pane === null || pane.dataset["page"] === from
        ? null
        : pane.querySelector<HTMLElement>("h1, h2");
    }),
);

const FocusSettingsCurrentRowCmd = Command.make("SettingsDialog/FocusCurrentRow", {}, () =>
  focusInDialog(() => {
    const row = globalThis.document.querySelector<HTMLElement>(
      '[data-slot="settings-dialog-nav"] [aria-current="page"]',
    );

    return row !== null && row.offsetParent !== null ? row : null;
  }),
);

/**
 * The settings dialog (DESIGN.md, Dialogs: Settings dialog): the person's
 * own pages in the settings sidebar's search and rows on its left, the page
 * open on its right (the `content` slot). A row changes the page in place;
 * the caller replaces the address. It holds the search and, below `640px`,
 * whether the list shows in the page's place; both start afresh each time
 * the dialog opens.
 */
export const SettingsDialog = Html.component({
  events: SettingsDialogEvent,
  message: SettingsDialogMsg,
  model: Schema.Struct({ list: Schema.Boolean, query: Schema.String }),
  name: "SettingsDialog",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    open: Schema.Boolean,
    /** The personal page's path, without its locale. */
    pathname: Schema.String,
    permissions: Schema.Array(Schema.String),
    /** The member's permissions are still loading: skeleton rows stand in for the pages. */
    pending: Schema.Boolean,
    unreadNotifications: Schema.Finite,
    /** The workspace's slug. */
    workspaceId: Schema.String,
  }),
  restore: false,
  slots: ["content"],
}).make({
  init: () => ({ list: false, query: "" }),
  update: {
    ChangedQuery: ($, { query }) => $.evolve({ query }),
    Followed: ($, { href }) =>
      $.model.list
        ? $.evolve({ list: false })
            .emit(SettingsDialogEvent.Followed({ href }))
            .run(FocusSettingsPageHeadingCmd.make({ from: $.props.pathname }).pipe(Command.asNoop))
        : $.emit(SettingsDialogEvent.Followed({ href })),
    RequestedClose: ($) => $.emit(SettingsDialogEvent.RequestedClose()),
    Settled: ($, { open }) =>
      (open ? $ : $.set({ list: false, query: "" })).emit(SettingsDialogEvent.Settled({ open })),
    ShowedList: ($) =>
      $.evolve({ list: true }).run(FocusSettingsCurrentRowCmd.make({}).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const props = h.props;
    const tr = createTranslator(props.locale);
    const page = personalPageAt(props.pathname, props.workspaceId);
    const groups = settingsSidebarGroupsOf({
      locale: props.locale,
      pathname: props.pathname,
      permissions: props.permissions,
      unreadNotifications: props.unreadNotifications,
      workspaceId: props.workspaceId,
    }).filter((group) => group.key === "personal");

    return uiSettingsDialog(h, {
      closeLabel: tr.t("Shortcuts.close"),
      content: h.slots.content,
      contentKey: props.pathname,
      key: "settings-dialog",
      label: page === null ? tr.t("AccountSettings.title") : pageLabelOf(tr, page),
      listLabel: tr.t("AccountSettings.title"),
      listShown: model.list,
      nav: uiSettingsSidebar(h, {
        emptyAnnouncement: tr.t("WorkspaceShell.settingsSearch.none"),
        emptyText: tr.t("WorkspaceShell.settingsSearch.empty", { query: model.query.trim() }),
        groups,
        onFollow: (href) => SettingsDialogMsg.Followed({ href }),
        onQueryChange: (query) => SettingsDialogMsg.ChangedQuery({ query }),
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
        query: model.query,
        searchLabel: tr.t("WorkspaceShell.settingsSearch.label"),
        searchPlaceholder: tr.t("WorkspaceShell.settingsSearch.placeholder"),
      }),
      navLabel: tr.t("AccountSettings.title"),
      onClose: () => SettingsDialogMsg.RequestedClose(),
      onSettled: (open) => SettingsDialogMsg.Settled({ open }),
      onShowList: SettingsDialogMsg.ShowedList(),
      open: props.open,
    });
  },
});
