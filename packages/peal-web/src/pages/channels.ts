import { Effect, Option, Redacted, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { ArrowDown, ArrowUp, ListFilter, LoaderCircle, Plus, SlidersHorizontal } from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform as ChannelPlatformSchema } from "peal-domain-social-accounts/Platform";
import type { Platform as ChannelPlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { emptyChannelsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiDialog } from "peal-ui/effect/overlays";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFilterChip,
  uiInput,
  uiLinkButton,
  uiSearchField,
  uiSettingsCard,
  uiSettingsRow,
  uiSkeleton,
  uiStatusDot,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiCatalogItemColumn, uiCatalogItemPage } from "peal-ui/effect/workspace/catalog-page";
import { uiViewBar, uiViewTabs, viewBarSearchClass } from "peal-ui/effect/workspace/view-bar";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { loadAnew } from "#app-context.ts";
import { StartChannelConnectCommand } from "#browser/storage-commands.ts";
import { channelsOf } from "#channels/accounts.ts";
import type { Channel } from "#channels/accounts.ts";
import {
  channelFilterOf,
  channelMatches,
  channelOrders,
  channelQueryOf,
  channelViews,
  isNarrowed,
  isReordered,
  noChannelFilter,
  orderedChannels,
} from "#channels/channel-filter.ts";
import type { ChannelFilter } from "#channels/channel-filter.ts";
import { labelUpdateOf, maxChannelLabelLength } from "#channels/channel-label.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { channelErrorOf } from "#channels/channel-refusal.ts";
import {
  ChannelMenuButton,
  ChannelRowActionSchema,
  channelListView,
  channelRowView,
  channelStatusGroupsOf,
  focusAfterDisconnect,
} from "#channels/channel-row.ts";
import { ConnectableSchema, connectWithSecret, fetchConnectables } from "#channels/connect-api.ts";
import {
  CatalogSearchInput,
  catalogView,
  connectPlatformOf,
  featureSentenceOf,
  platformNameOf,
} from "#channels/connect-view.ts";
import { channelCategories, channelFeatures } from "#channels/platform-features.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { workspacePath } from "#shell/workspace-path.ts";

// ---------------------------------------------------------------------------
// Channels List Page (live SocialAccountsUI.Roster stream query)
// ---------------------------------------------------------------------------

const ChannelViewFilter = Schema.Literals(["all", "attention", "off"]);
const ChannelOrderSchema = Schema.Literals(["added", "name", "platform", "status"]);
const ChannelDirectionSchema = Schema.Literals(["asc", "desc"]);
const ChannelGroupBySchema = Schema.Literals(["none", "status"]);
const ChannelCategorySchema = Schema.Literals(["social", "chat", "website"]);
const ChannelFeatureSchema = Schema.Literals([
  "posts",
  "articles",
  "analytics",
  "comments",
  "reviews",
  "messages",
  "ads",
]);

const toggleValue = <A extends string>(list: readonly A[], value: A): A[] =>
  list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

const ChannelAction = Schema.Union([
  Schema.TaggedStruct("Disable", { accountId: Schema.String }),
  // `focusAfter`: the channel whose ⋯ takes focus once it is gone (the
  // next row, or the one before the last); null for the New channel link.
  Schema.TaggedStruct("Disconnect", {
    accountId: Schema.String,
    focusAfter: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Enable", { accountId: Schema.String }),
  Schema.TaggedStruct("Rename", { accountId: Schema.String, label: Schema.NullOr(Schema.String) }),
]);

const ChannelFailure = Schema.Union([
  SocialAccountsUI.DisableAccount.error,
  SocialAccountsUI.EnableAccount.error,
  SocialAccountsUI.DisconnectAccount.error,
  SocialAccountsUI.RenameAccount.error,
]);

const ChannelsMsg = UiSchema.TaggedEnum({
  ChangedDirection: { direction: ChannelDirectionSchema },
  ChangedGroupBy: { groupBy: ChannelGroupBySchema },
  ChangedOrder: { order: ChannelOrderSchema },
  ChangedRenameLabel: { value: Schema.String },
  ChangedSearch: { value: Schema.String },
  ChangedView: { view: ChannelViewFilter },
  ChoseRowAction: { accountId: Schema.String, action: ChannelRowActionSchema },
  ClearedFilters: {},
  ClickedClearRename: {},
  ClickedConfirmDisconnect: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSaveRename: {},
  ClosedDisconnectDialog: {},
  ClosedDisplayPopover: {},
  ClosedFilterPopover: {},
  ClosedRenameDialog: {},
  ClosedRowContextMenu: {},
  ClosedRowMenu: {},
  ClosedRowTooltip: {},
  CommandDone: {},
  CommandFailed: { action: ChannelAction, failure: ChannelFailure },
  Disconnected: { focusAfter: Schema.NullOr(Schema.String) },
  OpenedDisplayPopover: {},
  OpenedFilterPopover: {},
  OpenedRowContextMenu: { accountId: Schema.String },
  OpenedRowMenu: { accountId: Schema.String },
  OpenedRowTooltip: { accountId: Schema.String },
  PressedTurnOn: { accountId: Schema.String },
  ToggledCategory: { category: ChannelCategorySchema },
  ToggledFeature: { feature: ChannelFeatureSchema },
  ToggledPlatform: { platform: ChannelPlatformSchema },
});

const retryRosterCmd = Command.make(
  "ChannelsPage/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const runChannelAction = (action: typeof ChannelAction.Type, commandId?: string) => {
  const accountId = SocialAccountId.make(action.accountId);
  const idPart = commandId !== undefined ? { commandId } : {};

  if (action._tag === "Disconnect") {
    return SocialAccountsUI.DisconnectAccount.make({
      ...idPart,
      input: { accountId },
    }).pipe(
      Command.match({
        onFailure: (failure) => ChannelsMsg.CommandFailed({ action, failure }),
        onSuccess: () => ChannelsMsg.Disconnected({ focusAfter: action.focusAfter }),
      }),
    );
  }

  if (action._tag === "Disable") {
    return SocialAccountsUI.DisableAccount.make({
      ...idPart,
      input: { accountId },
    }).pipe(
      Command.match({
        onFailure: (failure) => ChannelsMsg.CommandFailed({ action, failure }),
        onSuccess: () => ChannelsMsg.CommandDone(),
      }),
    );
  }

  if (action._tag === "Rename") {
    const parsedLabel =
      action.label === null
        ? null
        : Option.match(labelUpdateOf(action.label), {
            onNone: () => null,
            onSome: (update) => update.label,
          });

    return SocialAccountsUI.RenameAccount.make({
      ...idPart,
      input: { accountId, label: parsedLabel },
    }).pipe(
      Command.match({
        onFailure: (failure) => ChannelsMsg.CommandFailed({ action, failure }),
        onSuccess: () => ChannelsMsg.CommandDone(),
      }),
    );
  }

  return SocialAccountsUI.EnableAccount.make({
    ...idPart,
    input: { accountId },
  }).pipe(
    Command.match({
      onFailure: (failure) => ChannelsMsg.CommandFailed({ action, failure }),
      onSuccess: () => ChannelsMsg.CommandDone(),
    }),
  );
};

// The "New channel" link, which takes focus when the last channel goes.
const NewChannelLink = Html.ref("NewChannelLink", "a");

const focusChannelMenu = (accountId: string) =>
  HtmlCommand.focus(ChannelMenuButton.at(accountId), (found) => found).pipe(Command.asNoop);

/** What the list shows: the channels the filter and the search keep, in their order. */
const shownChannelsOf = (
  channels: readonly Channel[],
  filter: ChannelFilter,
  options: { readonly search: string; readonly locale: "en" | "fr" },
): readonly Channel[] => {
  const tr = createTranslator(options.locale);
  const q = options.search.trim().toLowerCase();
  const matched = channels.filter((acc) => {
    if (!channelMatches(acc, filter)) {
      return false;
    }

    if (q === "") {
      return true;
    }

    const platformLabel = tr.t("ChannelsPage.platform", { platform: acc.platform }).toLowerCase();

    return (
      channelTitle(acc).toLowerCase().includes(q) ||
      acc.handle.toLowerCase().includes(q) ||
      platformLabel.includes(q) ||
      acc.platform.toLowerCase().includes(q)
    );
  });

  return orderedChannels(matched, filter, {
    locale: options.locale,
    nameOf: channelTitle,
    platformNameOf: (platform) => tr.t("ChannelsPage.platform", { platform }),
  });
};

export const ChannelsPage = Html.component({
  message: ChannelsMsg,
  model: Schema.Struct({
    categories: Schema.Array(ChannelCategorySchema),
    confirmDisconnectId: Schema.NullOr(Schema.String),
    /** The row whose context menu is open. */
    contextMenuAccountId: Schema.NullOr(Schema.String),
    direction: ChannelDirectionSchema,
    displayPopoverOpen: Schema.Boolean,
    failedAction: Schema.NullOr(ChannelAction),
    failure: Schema.NullOr(ChannelFailure),
    features: Schema.Array(ChannelFeatureSchema),
    filterPopoverOpen: Schema.Boolean,
    groupBy: ChannelGroupBySchema,
    /**
     * The row whose menu opened the rename dialog or the disconnect confirm,
     * kept after it closes so the row's `⋯` button takes focus back.
     */
    lastDialog: Schema.NullOr(
      Schema.Struct({
        accountId: Schema.String,
        dialog: Schema.Literals(["disconnect", "rename"]),
      }),
    ),
    /** The row whose `⋯` menu is open, and the row whose `⋯` tooltip shows. */
    menuAccountId: Schema.NullOr(Schema.String),
    order: ChannelOrderSchema,
    platforms: Schema.Array(ChannelPlatformSchema),
    renameAccountId: Schema.NullOr(Schema.String),
    renameLabel: Schema.String,
    search: Schema.String,
    tooltipAccountId: Schema.NullOr(Schema.String),
    view: ChannelViewFilter,
  }),
  name: "ChannelsPage",
  props: Schema.Struct({
    initialDirection: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialFeature: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialOrder: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialPlatform: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialQuery: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialType: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialView: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
  restore: (model) => ({
    ...model,
    contextMenuAccountId: null,
    displayPopoverOpen: false,
    filterPopoverOpen: false,
    menuAccountId: null,
    tooltipAccountId: null,
  }),
}).make({
  init: ($) => {
    const params = new URLSearchParams();

    if ($.props.initialView !== null && $.props.initialView !== undefined) {
      params.set("view", $.props.initialView);
    }

    if ($.props.initialPlatform !== null && $.props.initialPlatform !== undefined) {
      params.set("platform", $.props.initialPlatform);
    }

    if ($.props.initialType !== null && $.props.initialType !== undefined) {
      params.set("type", $.props.initialType);
    }

    if ($.props.initialFeature !== null && $.props.initialFeature !== undefined) {
      params.set("feature", $.props.initialFeature);
    }

    if ($.props.initialOrder !== null && $.props.initialOrder !== undefined) {
      params.set("order", $.props.initialOrder);
    }

    if ($.props.initialDirection !== null && $.props.initialDirection !== undefined) {
      params.set("direction", $.props.initialDirection);
    }

    const parsed = channelFilterOf(params);

    return {
      categories: [...parsed.categories],
      confirmDisconnectId: null,
      contextMenuAccountId: null,
      direction: parsed.direction,
      displayPopoverOpen: false,
      failedAction: null,
      failure: null,
      features: [...parsed.features],
      filterPopoverOpen: false,
      groupBy: "none" as const,
      lastDialog: null,
      menuAccountId: null,
      order: parsed.order,
      platforms: [...parsed.platforms],
      renameAccountId: null,
      renameLabel: "",
      search: $.props.initialQuery ?? "",
      tooltipAccountId: null,
      view: parsed.view,
    };
  },
  update: {
    ChangedDirection: ($, { direction }) => $.evolve({ direction }),
    ChangedGroupBy: ($, { groupBy }) => $.evolve({ groupBy }),
    ChangedOrder: ($, { order }) => $.evolve({ order }),
    ChangedRenameLabel: ($, { value }) => $.evolve({ renameLabel: value }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    // A view tab filters in place and replaces the address with the list's
    // (no history entry), so a reload or a shared link opens the same view.
    ChangedView: ($, { view }) =>
      $.evolve({ view }).run(
        Router.replace(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspaceChannels({
              params: { workspaceId: $.props.workspaceId },
              search: Object.fromEntries(
                new URLSearchParams(
                  channelQueryOf({
                    categories: $.model.categories,
                    direction: $.model.direction,
                    features: $.model.features,
                    order: $.model.order,
                    platforms: $.model.platforms,
                    view,
                  }),
                ),
              ),
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    // A row's menu (its ⋯ button or its context menu) closes, then does what
    // its row's buttons did: Reconnect opens the platform's sign-in for the
    // account, Rename its dialog, Disconnect its confirm.
    ChoseRowAction: ($, { accountId, action }) => {
      const closed = { contextMenuAccountId: null, menuAccountId: null };
      const channel = Option.match(AsyncResult.value($.queries.roster), {
        onNone: () => undefined,
        onSome: ({ state }) =>
          Option.match(state, {
            onNone: () => undefined,
            onSome: (roster) => channelsOf(roster).find((acc) => acc.id === accountId),
          }),
      });

      if (channel === undefined) {
        return $.evolve(closed);
      }

      switch (action) {
        case "disconnect":
          return $.evolve({
            ...closed,
            confirmDisconnectId: accountId,
            lastDialog: { accountId, dialog: "disconnect" as const },
          });
        case "reconnect":
          return $.evolve(closed).run(
            Router.push(
              AppRoute,
              localizedRouteOf(
                AppRoute.WorkspaceChannelsNewPlatform({
                  params: { platform: channel.platform, workspaceId: $.props.workspaceId },
                  search: { reconnect: accountId },
                }),
                $.props.locale,
              ),
            ).pipe(Command.asNoop),
          );
        case "rename":
          return $.evolve({
            ...closed,
            lastDialog: { accountId, dialog: "rename" as const },
            renameAccountId: accountId,
            renameLabel: channel.label ?? "",
          });
        case "turnOff":
        case "turnOn":
          return $.evolve({ ...closed, failedAction: null, failure: null }).run(
            runChannelAction({ _tag: action === "turnOff" ? "Disable" : "Enable", accountId }),
          );
      }
    },
    ClearedFilters: ($) =>
      $.evolve({
        categories: [],
        features: [],
        filterPopoverOpen: false,
        platforms: [],
        search: "",
        view: "all",
      }),
    ClickedClearRename: ($) => {
      const accountId = $.model.renameAccountId;

      if (accountId === null) {
        return $.model;
      }

      return $.evolve({
        failedAction: null,
        failure: null,
        renameAccountId: null,
        renameLabel: "",
      }).run(runChannelAction({ _tag: "Rename", accountId, label: null }));
    },
    ClickedConfirmDisconnect: ($) => {
      const accountId = $.model.confirmDisconnectId;

      if (accountId === null) {
        return $.model;
      }

      const roster = Option.match(AsyncResult.value($.queries.roster), {
        onNone: () => [] as readonly Channel[],
        onSome: ({ state }) =>
          Option.match(state, { onNone: () => [] as readonly Channel[], onSome: channelsOf }),
      });
      const filter: ChannelFilter = {
        categories: $.model.categories,
        direction: $.model.direction,
        features: $.model.features,
        order: $.model.order,
        platforms: $.model.platforms,
        view: $.model.view,
      };
      const shown = shownChannelsOf(roster, filter, {
        locale: $.props.locale,
        search: $.model.search,
      });
      // In the order the rows are drawn: grouped, the groups' order.
      const drawn =
        $.model.groupBy === "status"
          ? channelStatusGroupsOf(createTranslator($.props.locale), shown).flatMap(
              (group) => group.rows,
            )
          : shown;

      return $.evolve({
        confirmDisconnectId: null,
        failedAction: null,
        failure: null,
      }).run(
        runChannelAction({
          _tag: "Disconnect",
          accountId,
          focusAfter: focusAfterDisconnect(drawn, accountId),
        }),
      );
    },
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.failedAction === null
        ? $.model
        : $.evolve({ failedAction: null, failure: null }).run(
            runChannelAction($.model.failedAction, commandId),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedSaveRename: ($) => {
      const accountId = $.model.renameAccountId;

      if (accountId === null) {
        return $.model;
      }

      const update = labelUpdateOf($.model.renameLabel);

      if (Option.isNone(update)) {
        return $.model;
      }

      return $.evolve({
        failedAction: null,
        failure: null,
        renameAccountId: null,
        renameLabel: "",
      }).run(
        runChannelAction({
          _tag: "Rename",
          accountId,
          label: update.value.label,
        }),
      );
    },
    ClosedDisconnectDialog: ($) => $.evolve({ confirmDisconnectId: null }),
    ClosedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: false }),
    ClosedFilterPopover: ($) => $.evolve({ filterPopoverOpen: false }),
    ClosedRenameDialog: ($) => $.evolve({ renameAccountId: null, renameLabel: "" }),
    ClosedRowContextMenu: ($) => $.evolve({ contextMenuAccountId: null }),
    ClosedRowMenu: ($) => $.evolve({ menuAccountId: null }),
    ClosedRowTooltip: ($) => $.evolve({ tooltipAccountId: null }),
    CommandDone: ($) => $.evolve({ failedAction: null, failure: null }),
    CommandFailed: ($, { action, failure }) => $.evolve({ failedAction: action, failure }),
    // The row went: focus moves to the next row's ⋯ (or the one before),
    // or to "New channel" when none is left (INTERACTIONS.md, Channels List).
    Disconnected: ($, { focusAfter }) =>
      $.evolve({ failedAction: null, failure: null }).run(
        focusAfter === null
          ? HtmlCommand.focus(NewChannelLink, (found) => found).pipe(Command.asNoop)
          : focusChannelMenu(focusAfter),
      ),
    OpenedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: true, filterPopoverOpen: false }),
    OpenedFilterPopover: ($) => $.evolve({ displayPopoverOpen: false, filterPopoverOpen: true }),
    OpenedRowContextMenu: ($, { accountId }) =>
      $.evolve({ contextMenuAccountId: accountId, menuAccountId: null, tooltipAccountId: null }),
    // Opening the menu closes its tooltip, so it doesn't come back over the
    // button when the menu closes.
    OpenedRowMenu: ($, { accountId }) =>
      $.evolve({ contextMenuAccountId: null, menuAccountId: accountId, tooltipAccountId: null }),
    OpenedRowTooltip: ($, { accountId }) => $.evolve({ tooltipAccountId: accountId }),
    // The pill goes once the channel is on, so focus moves to the row's ⋯
    // first rather than fall to the page.
    PressedTurnOn: ($, { accountId }) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runChannelAction({ _tag: "Enable", accountId }),
        focusChannelMenu(accountId),
      ),
    ToggledCategory: ($, { category }) =>
      $.evolve({ categories: (prev) => toggleValue(prev, category) }),
    ToggledFeature: ($, { feature }) =>
      $.evolve({ features: (prev) => toggleValue(prev, feature) }),
    ToggledPlatform: ($, { platform }) =>
      $.evolve({ platforms: (prev) => toggleValue(prev, platform) }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const newHref = localizePath(`/${h.props.workspaceId}/channels/new`, h.props.locale);
    const snapshot = AsyncResult.value(h.queries.roster);
    const readFailure = readFailureOf(h.queries.roster);

    const allChannels = Option.match(snapshot, {
      onNone: () => [] as readonly Channel[],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [] as readonly Channel[],
          onSome: (s) => channelsOf(s),
        }),
    });

    const connectedCount = Option.isSome(snapshot) ? allChannels.length : null;
    const renameTarget =
      model.renameAccountId !== null
        ? (allChannels.find((a) => a.id === model.renameAccountId) ?? null)
        : null;
    const disconnectTarget =
      model.confirmDisconnectId !== null
        ? (allChannels.find((a) => a.id === model.confirmDisconnectId) ?? null)
        : null;
    const renameInvalid = Option.isNone(labelUpdateOf(model.renameLabel));
    const renameTooLong = model.renameLabel.trim().length > maxChannelLabelLength;

    const currentFilter: ChannelFilter = {
      categories: model.categories,
      direction: model.direction,
      features: model.features,
      order: model.order,
      platforms: model.platforms,
      view: model.view,
    };
    const activePropertyCount =
      model.platforms.length + model.categories.length + model.features.length;
    const hasSearch = model.search.trim() !== "";
    const hasChipFilters = hasSearch || isNarrowed(currentFilter);
    const isCustomDisplay = isReordered(currentFilter) || model.groupBy !== "none";
    const connectedPlatforms = [...new Set(allChannels.map((channel) => channel.platform))];

    const renameDialogId = h.id("channel-rename");
    const disconnectDialogId = h.id("channel-disconnect");

    const renderChannelRow = (acc: Channel) => {
      const dialogFromRow =
        model.lastDialog?.accountId !== acc.id
          ? undefined
          : model.lastDialog.dialog === "rename"
            ? renameDialogId
            : disconnectDialogId;

      return channelRowView(h, {
        channel: acc,
        contextMenuOpen: model.contextMenuAccountId === acc.id,
        ...(dialogFromRow === undefined ? {} : { finalFocusFor: dialogFromRow }),
        locale: h.props.locale,
        menuOpen: model.menuAccountId === acc.id,
        onAction: (action) => ChannelsMsg.ChoseRowAction({ accountId: acc.id, action }),
        onContextMenuClose: () => ChannelsMsg.ClosedRowContextMenu(),
        onContextMenuOpen: () => ChannelsMsg.OpenedRowContextMenu({ accountId: acc.id }),
        onMenuClose: () => ChannelsMsg.ClosedRowMenu(),
        onMenuOpen: () => ChannelsMsg.OpenedRowMenu({ accountId: acc.id }),
        onTooltipClose: () => ChannelsMsg.ClosedRowTooltip(),
        onTooltipOpen: () => ChannelsMsg.OpenedRowTooltip({ accountId: acc.id }),
        onTurnOn: () => ChannelsMsg.PressedTurnOn({ accountId: acc.id }),
        tooltipOpen: model.tooltipAccountId === acc.id,
        workspaceId: h.props.workspaceId,
      });
    };

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          // Each view has its own address (`?view=`): links, the current one
          // with aria-current (DESIGN.md, Tabs and segmented controls).
          uiViewTabs(h, {
            ariaLabel: tr.t("ChannelsPage.list.views"),
            className: "shrink-0",
            tabs: channelViews.map((view) => {
              const query = channelQueryOf({ ...noChannelFilter, view });

              return {
                current: model.view === view,
                href: localizePath(
                  workspacePath(h.props.workspaceId, `/channels${query === "" ? "" : `?${query}`}`),
                  h.props.locale,
                ),
                key: view,
                label: tr.t("ChannelsPage.list.view", { view }),
                onSelect: ChannelsMsg.ChangedView({ view }),
              };
            }),
          }),
          uiSearchField(h, {
            ariaLabel: tr.t("ChannelsPage.catalogue.search"),
            className: viewBarSearchClass(hasSearch),
            name: "channels-search",
            onUpdate: (value) => ChannelsMsg.ChangedSearch({ value }),
            placeholder: tr.t("ChannelsPage.catalogue.searchPlaceholder"),
            value: model.search,
          }),
          IconPopover(h, {
            key: "channels-filter-popover",
            onEmit: {
              RequestedClose: () => ChannelsMsg.ClosedFilterPopover(),
              RequestedOpen: () => ChannelsMsg.OpenedFilterPopover(),
            },
            props: {
              align: "start",
              className: "w-80 p-3",
              label: tr.t("Lists.filters"),
              marked: activePropertyCount > 0,
              open: model.filterPopoverOpen,
            },
            slots: {
              content: h.div.class("flex flex-col gap-3").children(
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children(tr.t("ChannelsPage.list.typeFilter")),
                  h.div.class("flex flex-wrap gap-1").children(
                    ...channelCategories.map((category) =>
                      uiButton(h, {
                        className: "rounded-full",
                        onPress: ChannelsMsg.ToggledCategory({ category }),
                        pressed: model.categories.includes(category),
                        size: "xs",
                        variant: "ghost",
                      })
                        .key(`cat-${category}`)
                        .children(tr.t("ChannelsPage.list.category", { category })),
                    ),
                  ),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children(tr.t("ChannelsPage.list.featureFilter")),
                  h.div.class("flex flex-wrap gap-1").children(
                    ...channelFeatures.map((feature) =>
                      uiButton(h, {
                        className: "rounded-full",
                        onPress: ChannelsMsg.ToggledFeature({ feature }),
                        pressed: model.features.includes(feature),
                        size: "xs",
                        variant: "ghost",
                      })
                        .key(`feat-${feature}`)
                        .children(tr.t("ChannelsPage.list.feature", { feature })),
                    ),
                  ),
                ),
                connectedPlatforms.length > 0 &&
                  h.div.class("flex flex-col gap-1.5").children(
                    h.span
                      .class("text-ui-xs font-medium text-ink-tertiary")
                      .children(tr.t("ChannelsPage.list.platformFilter")),
                    h.div.class("flex max-h-36 flex-wrap gap-1 overflow-y-auto").children(
                      ...connectedPlatforms.map((platform) =>
                        uiButton(h, {
                          className: "rounded-full",
                          onPress: ChannelsMsg.ToggledPlatform({ platform }),
                          pressed: model.platforms.includes(platform),
                          size: "xs",
                          variant: "ghost",
                        })
                          .key(`plat-${platform}`)
                          .children(
                            platformMark(h, platform, "size-3 shrink-0"),
                            tr.t("ChannelsPage.platform", { platform }),
                          ),
                      ),
                    ),
                  ),
                hasChipFilters &&
                  h.div.class("hairline-t flex justify-end pt-2").children(
                    uiButton(h, {
                      className: "rounded-full",
                      onPress: ChannelsMsg.ClearedFilters(),
                      size: "xs",
                      variant: "ghost",
                    }).children(tr.t("Lists.clear")),
                  ),
              ),
              icon: icon(h, ListFilter, "size-3.5"),
            },
          }),
          h.queries.roster.waiting && Option.isNone(snapshot)
            ? uiBadge(h, tr.t("ChannelsPage.reconnecting"), "outline")
            : h.span
                .class(
                  "hidden items-center gap-1.5 text-ui-xs font-medium tabular-nums text-ink-muted sm:inline-flex",
                )
                .children(
                  uiStatusDot(
                    h,
                    connectedCount !== null && connectedCount > 0 ? "success" : "neutral",
                  ),
                  connectedCount !== null
                    ? tr.t("ChannelsPage.catalogue.connected", { count: connectedCount })
                    : tr.t("WorkspaceShell.pages.channels"),
                ),
        ],
        right: [
          IconPopover(h, {
            key: "channels-display-popover",
            onEmit: {
              RequestedClose: () => ChannelsMsg.ClosedDisplayPopover(),
              RequestedOpen: () => ChannelsMsg.OpenedDisplayPopover(),
            },
            props: {
              align: "end",
              className: "w-84 p-3",
              label: tr.t("Lists.display"),
              marked: isCustomDisplay,
              open: model.displayPopoverOpen,
            },
            slots: {
              content: h.div.class("flex flex-col gap-3").children(
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children(tr.t("Lists.grouping")),
                  uiToggleGroup(h, {
                    ariaLabel: tr.t("Lists.grouping"),
                    items: [
                      { label: tr.t("Lists.groupNone"), value: "none" },
                      { label: tr.t("Lists.groupStatus"), value: "status" },
                    ],
                    key: "channels-display-grouping",
                    onChange: (values) =>
                      ChannelsMsg.ChangedGroupBy({
                        groupBy: values[0] === "status" ? "status" : "none",
                      }),
                    value: [model.groupBy],
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children(tr.t("Lists.ordering")),
                  h.div.class("flex flex-wrap gap-1").children(
                    ...channelOrders.map((order) =>
                      uiButton(h, {
                        className: "rounded-full",
                        onPress: ChannelsMsg.ChangedOrder({ order }),
                        pressed: model.order === order,
                        size: "xs",
                        variant: "ghost",
                      })
                        .key(`ord-${order}`)
                        .children(tr.t("ChannelsPage.list.order", { order })),
                    ),
                  ),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children(tr.t("Lists.ordering")),
                  uiToggleGroup(h, {
                    ariaLabel: tr.t("Lists.ordering"),
                    items: [
                      {
                        icon: ArrowUp,
                        label: tr.t("Lists.direction", { direction: "asc" }),
                        value: "asc",
                      },
                      {
                        icon: ArrowDown,
                        label: tr.t("Lists.direction", { direction: "desc" }),
                        value: "desc",
                      },
                    ],
                    key: "channels-display-direction",
                    onChange: (values) =>
                      ChannelsMsg.ChangedDirection({
                        direction: values[0] === "desc" ? "desc" : "asc",
                      }),
                    value: [model.direction],
                  }),
                ),
              ),
              icon: icon(h, SlidersHorizontal, "size-3.5"),
            },
          }),
          uiLinkButton(h, {
            className: "h-7 rounded-full px-3 text-ui-xs",
            href: newHref,
            size: "xs",
            variant: "brand",
          })
            .ref(NewChannelLink)
            .children(icon(h, Plus, "size-3.5"), tr.t("ChannelsPage.list.newChannel")),
        ],
      }),
      hasChipFilters &&
        h.div
          .attr("data-slot", "active-filters-bar")
          .class(
            "hairline-b flex shrink-0 flex-wrap items-center gap-1.5 bg-surface-2/25 px-3 py-1.5 md:px-3.5",
          )
          .children(
            hasSearch &&
              uiFilterChip(h, {
                label: tr.t("Lists.filter"),
                onRemove: ChannelsMsg.ChangedSearch({ value: "" }),
                removeAriaLabel: tr.t("Lists.clear"),
                tone: "brand",
                value: model.search.trim(),
              }),
            ...model.categories.map((category) =>
              uiFilterChip(h, {
                label: tr.t("ChannelsPage.list.typeFilter"),
                onRemove: ChannelsMsg.ToggledCategory({ category }),
                removeAriaLabel: tr.t("Lists.remove", {
                  property: tr.t("ChannelsPage.list.typeFilter"),
                }),
                tone: "brand",
                value: tr.t("ChannelsPage.list.category", { category }),
              }),
            ),
            ...model.features.map((feature) =>
              uiFilterChip(h, {
                label: tr.t("ChannelsPage.list.featureFilter"),
                onRemove: ChannelsMsg.ToggledFeature({ feature }),
                removeAriaLabel: tr.t("Lists.remove", {
                  property: tr.t("ChannelsPage.list.featureFilter"),
                }),
                tone: "brand",
                value: tr.t("ChannelsPage.list.feature", { feature }),
              }),
            ),
            ...model.platforms.map((platform) =>
              uiFilterChip(h, {
                label: tr.t("ChannelsPage.list.platformFilter"),
                onRemove: ChannelsMsg.ToggledPlatform({ platform }),
                removeAriaLabel: tr.t("Lists.remove", {
                  property: tr.t("ChannelsPage.list.platformFilter"),
                }),
                tone: "brand",
                value: tr.t("ChannelsPage.platform", { platform }),
              }),
            ),
            uiButton(h, {
              className: "ml-auto rounded-full",
              onPress: ChannelsMsg.ClearedFilters(),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("Lists.clear")),
          ),
      // Alerts and the empty states keep a readable column; the list itself
      // runs the panel's full width (DESIGN.md, Data lists).
      (model.failure !== null || AsyncResult.isFailure(h.queries.roster)) &&
        h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 pt-4 sm:px-6").children(
          model.failure !== null &&
            commandFailureAlert(h, model.failure, {
              locale: h.props.locale,
              onRetry: (commandId) => ChannelsMsg.ClickedRetryCommand({ commandId }),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          AsyncResult.isFailure(h.queries.roster) &&
            readFailureAlert(h, readFailure, {
              fallbackKey: "ChannelsPage.loadFailed",
              locale: h.props.locale,
              onRetry: ChannelsMsg.ClickedRetryRead(),
              tr,
              workspaceId: h.props.workspaceId,
            }),
        ),
      Option.match(snapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? null
            : // Three rows on the entity rows' 50px pitch, each a 44px block
              // inset like their highlight (DESIGN.md, Data lists).
              h.div
                .attr("data-slot", "channels-skeleton")
                .class("flex flex-col py-1.5")
                .children(
                  ...[0, 1, 2].map((index) =>
                    h.div
                      .key(`skeleton-${String(index)}`)
                      .class("flex h-12.5 items-center px-(--workspace-row-inset)")
                      .children(uiSkeleton(h, "h-11 w-full")),
                  ),
                ),
        onSome: () => {
          const ordered = shownChannelsOf(allChannels, currentFilter, {
            locale: h.props.locale,
            search: model.search,
          });

          if (ordered.length === 0) {
            return h.div.class("mx-auto w-full max-w-4xl p-4 sm:p-6").children(
              uiEmptyState(h, {
                ...(allChannels.length === 0
                  ? {
                      action: uiLinkButton(h, {
                        className: "rounded-full",
                        href: newHref,
                        size: "sm",
                        variant: "brand",
                      }).children(
                        icon(h, Plus, "size-3.5"),
                        tr.t("WorkspaceHome.channels.connect"),
                      ),
                      illustration: emptyChannelsIllustration(h),
                    }
                  : {
                      ...(hasChipFilters
                        ? {
                            action: uiButton(h, {
                              onPress: ChannelsMsg.ClearedFilters(),
                              variant: "ghost",
                            }).children(tr.t("Lists.clear")),
                          }
                        : {}),
                      variant: "list" as const,
                    }),
                description:
                  allChannels.length === 0
                    ? tr.t("ChannelsPage.connectDescription")
                    : tr.t("ChannelsPage.list.viewText", { view: model.view }),
                title:
                  allChannels.length === 0
                    ? tr.t("ChannelsPage.empty")
                    : tr.t("ChannelsPage.list.noMatchTitle"),
              }),
            );
          }

          return channelListView(h, {
            ariaLabel: tr.t("ChannelsPage.listTitle"),
            channels: ordered,
            groupBy: model.groupBy,
            locale: h.props.locale,
            row: renderChannelRow,
          });
        },
      }),
      uiDialog(h, {
        closeLabel: tr.t("ChannelsPage.rename.close"),
        id: renameDialogId,
        content: h.div.class("flex flex-col gap-2").children(
          h.label
            .attr("for", "channel-rename-input")
            .class(labelClasses)
            .children(tr.t("ChannelsPage.rename.name")),
          uiInput(h, {
            id: "channel-rename-input",
            onUpdate: (value) => ChannelsMsg.ChangedRenameLabel({ value }),
            type: "text",
            value: model.renameLabel,
          }),
          h.p
            .class(renameInvalid ? "text-ui-xs text-destructive" : "text-ui-xs text-ink-tertiary")
            .children(
              renameTooLong
                ? tr.t("ChannelsPage.rename.tooLong", { max: maxChannelLabelLength })
                : tr.t("ChannelsPage.rename.hint", { max: maxChannelLabelLength }),
            ),
        ),
        description: tr.t("ChannelsPage.rename.description"),
        footer: [
          renameTarget?.label !== null &&
            renameTarget !== null &&
            uiButton(h, {
              className: "rounded-full",
              onPress: ChannelsMsg.ClickedClearRename(),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("ChannelsPage.rename.clear")),
          uiButton(h, {
            className: "rounded-full",
            onPress: ChannelsMsg.ClosedRenameDialog(),
            size: "xs",
            variant: "outline",
          }).children(tr.t("ChannelsPage.cancel")),
          uiButton(h, {
            className: "rounded-full",
            disabled: renameInvalid,
            onPress: ChannelsMsg.ClickedSaveRename(),
            size: "xs",
            variant: "brand",
          }).children(tr.t("ChannelsPage.rename.save")),
        ],
        key: "channel-rename-dialog",
        onClose: () => ChannelsMsg.ClosedRenameDialog(),
        open: model.renameAccountId !== null,
        title: tr.t("ChannelsPage.rename.title", {
          handle: renameTarget?.handle ?? "",
        }),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("ChannelsPage.cancel"),
        confirmLabel: tr.t("ChannelsPage.disconnect"),
        description: tr.t("ChannelsPage.disconnectDescription", {
          platform: disconnectTarget?.platform ?? "",
        }),
        destructive: true,
        id: disconnectDialogId,
        key: "channel-disconnect-confirm",
        onCancel: () => ChannelsMsg.ClosedDisconnectDialog(),
        onConfirm: () => ChannelsMsg.ClickedConfirmDisconnect(),
        open: model.confirmDisconnectId !== null,
        title: tr.t("ChannelsPage.disconnectTitle", {
          handle: disconnectTarget !== null ? channelTitle(disconnectTarget) : "",
        }),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// New Channel Catalogue (/channels/new & /channels/new/:platform)
// ---------------------------------------------------------------------------

const NewChannelSecretMsg = UiSchema.TaggedEnum({
  ChangedIdentifier: { value: Schema.String },
  ChangedSecret: { value: Schema.Redacted(Schema.String) },
  ChangedServer: { value: Schema.String },
  ConnectFailed: { message: Schema.String },
  SecretConnected: {},
  SubmittedSecret: {},
});

const NewChannelMsg = UiSchema.TaggedEnum({
  ChangedQuery: { value: Schema.String },
  ChangedServer: { value: Schema.String },
  ClearedQuery: {},
  ClickedOAuthConnect: { login: Schema.NullOr(Schema.String) },
  ConnectablesFailed: { message: Schema.String },
  ConnectablesLoaded: { connectables: Schema.Array(ConnectableSchema) },
  ConnectFailed: { message: Schema.String },
  RedirectReady: { url: Schema.String },
});

const navigateChannelExternalCmd = Command.make(
  "NewChannel/NavigateExternal",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      loadAnew(url);
    }),
);

export const loadConnectablesCmd = Command.make(
  "NewChannel/LoadConnectables",
  { args: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }) },
  ({ locale }) => {
    const tr = createTranslator(locale);

    return fetchConnectables().pipe(
      Effect.match({
        onFailure: () =>
          NewChannelMsg.ConnectablesFailed({
            message: tr.t("PlatformConnect.loadFailed"),
          }),
        onSuccess: (connectables) => NewChannelMsg.ConnectablesLoaded({ connectables }),
      }),
    );
  },
);

const submitSecretConnectCmd = Command.make(
  "NewChannel/SubmitSecretConnect",
  {
    args: Schema.Struct({
      identifier: Schema.String,
      locale: Schema.Literals(["en", "fr"]),
      platform: Schema.String,
      reconnectAccountId: Schema.NullOr(Schema.String),
      secret: Schema.Redacted(Schema.String),
      server: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ identifier, locale, platform, reconnectAccountId, secret, server, workspaceId }) => {
    const tr = createTranslator(locale);
    const parsedPlatform = connectPlatformOf(platform);

    if (Option.isNone(parsedPlatform)) {
      return Effect.succeed(
        NewChannelSecretMsg.ConnectFailed({
          message: tr.t("ChannelsPage.errors.platformNotSupported"),
        }),
      );
    }

    const trimmedId = identifier.trim();
    const trimmedServer = server.trim();

    return connectWithSecret({
      ...(trimmedId === "" ? {} : { identifier: trimmedId }),
      platform: parsedPlatform.value,
      secret: Redacted.value(secret).trim(),
      ...(trimmedServer === "" ? {} : { server: trimmedServer }),
      ...(reconnectAccountId === null || reconnectAccountId === ""
        ? {}
        : { socialAccountId: reconnectAccountId }),
      workspaceId,
    }).pipe(
      Effect.match({
        onFailure: (refused) => {
          const key = channelErrorOf(refused.kind, refused.reason);

          return NewChannelSecretMsg.ConnectFailed({
            message: tr.has(`ChannelsPage.errors.${key}`)
              ? tr.t(`ChannelsPage.errors.${key}`)
              : tr.t("ChannelsPage.errors.unknown"),
          });
        },
        onSuccess: () => NewChannelSecretMsg.SecretConnected(),
      }),
    );
  },
);

const connectButtonLabel = (
  tr: ReturnType<typeof createTranslator>,
  platform: ChannelPlatform,
  login: string | null,
  multiple: boolean,
): string => {
  if (platform === "instagram" && login !== null) {
    return tr.t("InstagramChannels.connect", { connection: login });
  }

  if (platform === "linkedin" && login !== null) {
    return tr.t("LinkedInChannels.connect", { connection: login });
  }

  if (platform === "facebook" || platform === "instagram" || platform === "threads") {
    return tr.t("MetaChannels.connect", { platform });
  }

  if (multiple && login !== null) {
    return tr.t("ChannelsPage.catalogue.connect", { platform: login });
  }

  return tr.t("ChannelsPage.catalogue.connect", {
    platform: tr.t("ChannelsPage.platform", { platform }),
  });
};

const connectingButtonLabel = (
  tr: ReturnType<typeof createTranslator>,
  platform: ChannelPlatform,
): string => {
  if (platform === "linkedin") {
    return tr.t("LinkedInChannels.connecting");
  }

  if (platform === "instagram") {
    return tr.t("InstagramChannels.connecting");
  }

  return tr.t("PlatformConnect.connecting");
};

const loginCardDescription = (
  tr: ReturnType<typeof createTranslator>,
  platform: ChannelPlatform,
  login: string,
): string | null => {
  if (platform === "instagram") {
    return tr.t("InstagramChannels.description", { connection: login });
  }

  if (platform === "linkedin") {
    return tr.t("LinkedInChannels.description", { connection: login });
  }

  return null;
};

const connectPlatformDescription = (
  tr: ReturnType<typeof createTranslator>,
  platform: ChannelPlatform,
): string => {
  if (platform === "facebook" || platform === "instagram" || platform === "threads") {
    return tr.t("MetaChannels.description", { platform });
  }

  if (tr.has(`PlatformConnect.${platform}.description`)) {
    return tr.t(`PlatformConnect.${platform}.description`);
  }

  return tr.t("ChannelsPage.connectDescription");
};

// Secret-holding leaf so NewChannelPage hydrates cleanly on SSR.
export const NewChannelSecretForm = Html.component({
  message: NewChannelSecretMsg,
  model: Schema.Struct({
    connecting: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    identifier: Schema.String,
    secret: Schema.Redacted(Schema.String),
    server: Schema.String,
  }),
  name: "NewChannelSecretForm",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    needsServer: Schema.Boolean,
    platform: ChannelPlatformSchema,
    platformDisplayName: Schema.String,
    rawPlatform: Schema.String,
    reconnectAccountId: Schema.NullOr(Schema.String),
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({
    connecting: false,
    error: null,
    identifier: "",
    secret: Redacted.make(""),
    server: "",
  }),
  update: {
    ChangedIdentifier: ($, { value }) => $.evolve({ error: null, identifier: value }),
    ChangedSecret: ($, { value }) => $.evolve({ error: null, secret: value }),
    ChangedServer: ($, { value }) => $.evolve({ error: null, server: value }),
    ConnectFailed: ($, { message }) =>
      $.evolve({
        connecting: message === "",
        error: message === "" ? null : message,
      }),
    SecretConnected: ($) =>
      $.evolve({ connecting: false }).run(
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspaceChannels({ params: { workspaceId: $.props.workspaceId } }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    SubmittedSecret: ($) => {
      if ($.model.connecting || Redacted.value($.model.secret).trim() === "") {
        return $.model;
      }

      return $.evolve({ connecting: true, error: null }).run(
        submitSecretConnectCmd.make({
          identifier: $.model.identifier,
          locale: $.props.locale,
          platform: $.props.rawPlatform,
          reconnectAccountId: $.props.reconnectAccountId,
          secret: $.model.secret,
          server: $.model.server,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    // A settings group (DESIGN.md, Catalogue pages): one row per field, its
    // label beside or above the input, and the 32px brand submit at the
    // group's bottom end.
    return h.div.class("flex flex-col gap-3").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.form
        .attr("data-slot", "connect-form")
        .on("submit", () => NewChannelSecretMsg.SubmittedSecret(), { preventDefault: true })
        .children(
          uiSettingsCard(
            h,
            h.props.needsServer &&
              uiSettingsRow(
                h,
                { htmlFor: "connect-server", label: tr.t("ChannelsPage.websiteAddress") },
                uiInput(h, {
                  className: "w-full @lg:w-64",
                  id: "connect-server",
                  onUpdate: (value) => NewChannelSecretMsg.ChangedServer({ value }),
                  placeholder: "https://example.com",
                  type: "url",
                  value: model.server,
                }),
              ),
            uiSettingsRow(
              h,
              { htmlFor: "connect-identifier", label: tr.t("ChannelsPage.handle") },
              uiInput(h, {
                className: "w-full @lg:w-64",
                id: "connect-identifier",
                onUpdate: (value) => NewChannelSecretMsg.ChangedIdentifier({ value }),
                type: "text",
                value: model.identifier,
              }),
            ),
            uiSettingsRow(
              h,
              {
                htmlFor: "connect-secret",
                label: tr.t("ChannelsPage.secret.secret", { platform: h.props.platform }),
              },
              uiInput(h, {
                className: "w-full @lg:w-64",
                id: "connect-secret",
                onUpdate: (value) =>
                  NewChannelSecretMsg.ChangedSecret({ value: Redacted.make(value) }),
                required: true,
                type: "password",
                value: Redacted.value(model.secret),
              }),
            ),
            connectFormFooter(
              h,
              uiButton(h, {
                disabled: model.connecting || Redacted.value(model.secret).trim() === "",
                type: "submit",
                variant: "brand",
              }).children(
                model.connecting && icon(h, LoaderCircle, "size-3.5 animate-spin"),
                model.connecting
                  ? tr.t("ChannelsPage.connecting")
                  : tr.t("ChannelsPage.catalogue.connect", {
                      platform: h.props.platformDisplayName,
                    }),
              ),
            ),
          ),
        ),
    );
  },
});

// The connect form's last part: its submit button at the group's end.
const connectFormFooter = <Msg, R>(h: Html.H<Msg>, button: View.Input<Msg, R>) =>
  h.div.attr("data-slot", "connect-form-footer").class("flex justify-end p-4").children(button);

/**
 * A platform's Connect page (`/:ws/channels/new/:platform`; DESIGN.md,
 * Catalogue pages): the platform's tile, name and how connecting goes, then
 * the meta row (what Peal does there) with the Connect button at its end
 * when the platform needs no field; a platform that takes a server, several
 * kinds of sign-in, or a secret gets its form below instead. While the
 * server's connectable platforms load, a skeleton holds the button's place;
 * a platform this server doesn't connect shows the alert under the header,
 * and an unknown one (`platform: null`) the alert alone.
 */
export const platformPageView = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly platform: ChannelPlatform | null;
    readonly connectable: typeof ConnectableSchema.Type | null;
    readonly connectablesLoaded: boolean;
    readonly connectingLogin: string | null;
    readonly error: string | null;
    readonly server: string;
    readonly onConnect: (login: string | null) => Msg;
    readonly onServer: (value: string) => Msg;
    /** The secret form (`NewChannelSecretForm`), for a platform that takes a secret. */
    readonly secretForm: View.Input<Msg, R> | null;
  },
) => {
  const tr = createTranslator(options.locale);
  const { connectable, platform } = options;

  if (platform === null) {
    return uiCatalogItemColumn(
      h,
      uiAlert(h, { description: tr.t("ChannelsPage.catalogue.unknown"), variant: "destructive" }),
    );
  }

  const logins = connectable?.logins ?? [];
  const isSecret = connectable?.signIn === "secret";
  const needsServer = connectable?.server === true;
  const isConnecting = options.connectingLogin !== null;
  const isOAuth = connectable !== null && !isSecret;
  const hasForm = isOAuth && (needsServer || logins.length > 1);

  const connectButton = (login: string | null, multiple: boolean, submit: boolean) => {
    const busy = multiple ? options.connectingLogin === login : isConnecting;

    return uiButton(h, {
      disabled: isConnecting,
      variant: "brand",
      ...(submit ? { type: "submit" as const } : { onPress: options.onConnect(login) }),
    }).children(
      busy && icon(h, LoaderCircle, "size-3.5 animate-spin"),
      busy
        ? connectingButtonLabel(tr, platform)
        : connectButtonLabel(tr, platform, login, multiple),
    );
  };

  const action = !options.connectablesLoaded
    ? uiSkeleton(h, "h-8 w-36 rounded-full")
    : isOAuth && !hasForm
      ? connectButton(logins[0] ?? null, false, false)
      : undefined;

  const several = logins.length > 1;
  const oauthGroup =
    hasForm &&
    uiSettingsCard(
      h,
      needsServer &&
        uiSettingsRow(
          h,
          { htmlFor: "connect-instance", label: tr.t("ChannelsPage.instance") },
          uiInput(h, {
            className: "w-full @lg:w-64",
            id: "connect-instance",
            onUpdate: options.onServer,
            placeholder: "mastodon.social",
            type: "text",
            value: options.server,
          }),
        ),
      ...(several
        ? logins.map((login) => {
            const description = loginCardDescription(tr, platform, login);

            return h.div.key(login).children(
              uiSettingsRow(
                h,
                {
                  label: tr.t("ChannelsPage.platformVia", { connection: login, platform }),
                  ...(description === null ? {} : { description }),
                },
                connectButton(login, true, false),
              ),
            );
          })
        : [connectFormFooter(h, connectButton(logins[0] ?? null, false, true))]),
    );

  // With one sign-in the group is a form, so Enter in the server's field
  // connects; with several, each row's button says which, and Enter does
  // nothing rather than guess.
  const oauthForm =
    oauthGroup !== false &&
    (several
      ? h.div.attr("data-slot", "connect-form").children(oauthGroup)
      : h.form
          .attr("data-slot", "connect-form")
          .on("submit", () => options.onConnect(logins[0] ?? null), { preventDefault: true })
          .children(oauthGroup));

  return uiCatalogItemPage(
    h,
    {
      ...(action === undefined ? {} : { action }),
      description: connectPlatformDescription(tr, platform),
      icon: platformMark(h, platform, "size-7 shrink-0"),
      meta: [
        {
          label: tr.t("ChannelsPage.catalogue.features"),
          value: featureSentenceOf(tr, options.locale, platform),
        },
      ],
      name: platformNameOf(tr, platform),
    },
    options.error !== null && uiAlert(h, { description: options.error, variant: "destructive" }),
    options.connectablesLoaded &&
      connectable === null &&
      uiAlert(h, {
        description: tr.t("ChannelsPage.errors.notConfigured"),
        variant: "destructive",
      }),
    isSecret && options.secretForm,
    oauthForm,
  );
};

export const NewChannelPage = Html.component({
  message: NewChannelMsg,
  model: Schema.Struct({
    connectables: Schema.Array(ConnectableSchema),
    connectablesLoaded: Schema.Boolean,
    connectingLogin: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    query: Schema.String,
    server: Schema.String,
  }),
  name: "NewChannelPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    platform: Schema.NullOr(Schema.String),
    reconnectAccountId: Schema.NullOr(Schema.String),
    workspaceId: Schema.String,
  }),
}).make({
  init: ($) =>
    $.set({
      connectables: [],
      connectablesLoaded: false,
      connectingLogin: null,
      error: null,
      query: "",
      server: "",
    }).run(loadConnectablesCmd.make({ locale: $.props.locale })),
  update: {
    ChangedQuery: ($, { value }) => $.evolve({ query: value }),
    ClearedQuery: ($) =>
      $.evolve({ query: "" }).run(
        HtmlCommand.focus(CatalogSearchInput, (found) => found).pipe(Command.asNoop),
      ),
    ChangedServer: ($, { value }) => $.evolve({ error: null, server: value }),
    ClickedOAuthConnect: ($, { login }) => {
      if ($.model.connectingLogin !== null || $.props.platform === null) {
        return $.model;
      }

      return $.evolve({ connectingLogin: login ?? "", error: null }).run(
        StartChannelConnectCommand.make({
          locale: $.props.locale,
          login,
          platform: $.props.platform,
          reconnectAccountId: $.props.reconnectAccountId,
          server: $.model.server,
          workspaceId: $.props.workspaceId,
        }).pipe(
          Command.map((outcome) =>
            outcome._tag === "Redirect"
              ? NewChannelMsg.RedirectReady({ url: outcome.url })
              : NewChannelMsg.ConnectFailed({ message: outcome.message }),
          ),
        ),
      );
    },
    ConnectablesFailed: ($, { message }) => $.evolve({ connectablesLoaded: true, error: message }),
    ConnectablesLoaded: ($, { connectables }) =>
      $.evolve({ connectables, connectablesLoaded: true }),
    ConnectFailed: ($, { message }) =>
      $.evolve({
        connectingLogin: null,
        error: message === "" ? null : message,
      }),
    RedirectReady: ($, { url }) =>
      $.run(navigateChannelExternalCmd.make({ url }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    if (h.props.platform === null) {
      return catalogView(h, {
        locale: h.props.locale,
        onClear: NewChannelMsg.ClearedQuery(),
        onQuery: (value) => NewChannelMsg.ChangedQuery({ value }),
        query: model.query,
        workspaceId: h.props.workspaceId,
      });
    }

    const parsedPlatform = connectPlatformOf(h.props.platform);

    if (Option.isNone(parsedPlatform)) {
      return platformPageView(h, {
        connectable: null,
        connectablesLoaded: model.connectablesLoaded,
        connectingLogin: model.connectingLogin,
        error: model.error,
        locale: h.props.locale,
        onConnect: (login) => NewChannelMsg.ClickedOAuthConnect({ login }),
        onServer: (value) => NewChannelMsg.ChangedServer({ value }),
        platform: null,
        secretForm: null,
        server: model.server,
      });
    }

    const platform = parsedPlatform.value;
    const tr = createTranslator(h.props.locale);
    const connectable = model.connectables.find((c) => c.platform === platform) ?? null;

    return platformPageView(h, {
      connectable,
      connectablesLoaded: model.connectablesLoaded,
      connectingLogin: model.connectingLogin,
      error: model.error,
      locale: h.props.locale,
      onConnect: (login) => NewChannelMsg.ClickedOAuthConnect({ login }),
      onServer: (value) => NewChannelMsg.ChangedServer({ value }),
      platform,
      secretForm:
        connectable?.signIn === "secret"
          ? NewChannelSecretForm(h, {
              key: `channel-secret-${h.props.workspaceId}-${h.props.platform}`,
              props: {
                locale: h.props.locale,
                needsServer: connectable.server === true,
                platform,
                platformDisplayName: platformNameOf(tr, platform),
                rawPlatform: h.props.platform,
                reconnectAccountId: h.props.reconnectAccountId,
                workspaceId: h.props.workspaceId,
              },
            })
          : null,
      server: model.server,
    });
  },
});
