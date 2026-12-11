import { Schema } from "effect";
import { Html } from "effect/ui/html";
import { Ellipsis, Power, RefreshCw } from "lucide";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import { uiContextMenu, uiIconMenu } from "peal-ui/effect/overlays";
import type { MenuItemEntry } from "peal-ui/effect/overlays";
import { uiAvatar, uiButton, uiLinkButton } from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives/display";
import {
  dataColumnsClass,
  uiDataColumnHeader,
  uiDataGroupHeader,
  uiDataList,
  uiDataRow,
} from "peal-ui/effect/workspace/data-list";
import type { Channel } from "#channels/accounts.ts";
import { viewOfChannel } from "#channels/channel-filter.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

/** What a channel row's menu (and its pills) ask the page to do. */
export const channelRowActions = [
  "reconnect",
  "rename",
  "turnOff",
  "turnOn",
  "disconnect",
] as const;

export const ChannelRowActionSchema = Schema.Literals(channelRowActions);

export type ChannelRowAction = typeof ChannelRowActionSchema.Type;

export const isChannelRowAction = Schema.is(ChannelRowActionSchema);

/** Whether the platform refused the channel's token, so it must be connected again. */
export const needsReconnect = (channel: Pick<Channel, "reconnectNeeded" | "status">): boolean =>
  channel.reconnectNeeded === true || channel.status === "reconnectNeeded";

/**
 * Where a channel stands, as its row's status column says it: turned off,
 * waiting for room in the plan, to reconnect, or connected. A channel
 * turned off whose token was refused meanwhile reads "Turned off"; its
 * "Reconnect" pill says the rest.
 */
export const channelStatusOf = (
  channel: Pick<Channel, "reconnectNeeded" | "status">,
): {
  readonly key: "active" | "disabled" | "pending" | "refreshNeeded";
  readonly tone: StatusTone;
} => {
  if (channel.status === "disabled") {
    return { key: "disabled", tone: "neutral" };
  }

  if (channel.status === "pending") {
    return { key: "pending", tone: "warning" };
  }

  return needsReconnect(channel)
    ? { key: "refreshNeeded", tone: "destructive" }
    : { key: "active", tone: "success" };
};

/** Where a channel is connected again: its platform's sign-in, naming the account. */
export const reconnectHrefOf = (
  channel: Pick<Channel, "id" | "platform">,
  workspaceId: string,
  locale: "en" | "fr",
): string =>
  localizePath(
    `/${workspaceId}/channels/new/${encodeURIComponent(channel.platform)}?reconnect=${encodeURIComponent(channel.id)}`,
    locale,
  );

/**
 * A channel's menu, the same on its `⋯` button and its context menu:
 * Reconnect, Rename, Turn off or Turn on, then Disconnect after a
 * separator. A channel waiting for room has no Reconnect, and its other
 * items are disabled, as nothing can be done to it yet.
 */
export const channelRowMenuItems = (
  tr: ReturnType<typeof createTranslator>,
  channel: Pick<Channel, "status">,
): MenuItemEntry[] => {
  const waiting = channel.status === "pending";
  const off = channel.status === "disabled";

  return [
    ...(waiting ? [] : [{ label: tr.t("ChannelsPage.reconnect"), value: "reconnect" }]),
    { disabled: waiting, label: tr.t("ChannelsPage.rename.open"), value: "rename" },
    off
      ? { label: tr.t("ChannelsPage.power.on"), value: "turnOn" }
      : { disabled: waiting, label: tr.t("ChannelsPage.power.off"), value: "turnOff" },
    {
      destructive: true,
      disabled: waiting,
      label: tr.t("ChannelsPage.disconnect"),
      separatorBefore: true,
      value: "disconnect",
    },
  ];
};

/**
 * The row whose `⋯` takes focus once `accountId` is disconnected: the next
 * one drawn, or the one before when it was last; null when none is left.
 */
export const focusAfterDisconnect = (
  drawn: readonly Pick<Channel, "id">[],
  accountId: string,
): string | null => {
  const index = drawn.findIndex((channel) => channel.id === accountId);

  return index === -1 ? null : (drawn[index + 1]?.id ?? drawn[index - 1]?.id ?? null);
};

/** A channel's `⋯` button, so the page can move focus to it. */
export const ChannelMenuButton = Html.ref("ChannelMenuButton", "button");

/**
 * One channel of the Channels list (DESIGN.md, Data lists, entity rows),
 * drawn from plain data so the page and the workbench draw the same row:
 * the account's picture (its platform's mark when it has none or the
 * picture fails to load), its name over its platform (and its handle when
 * the name is another), a "Reconnect" pill when its platform refused its
 * token and a "Turn on" pill when it is off, its status, the day it was
 * connected, and its `⋯` menu, whose items a right-click on the row (or
 * the Menu key or Shift+F10 on one of its pills) opens too. The element the
 * context menu opens on is the list item. The open states are the caller's.
 */
export const channelRowView = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly channel: Channel;
    readonly locale: "en" | "fr";
    readonly workspaceId: string;
    readonly menuOpen: boolean;
    readonly tooltipOpen: boolean;
    readonly contextMenuOpen: boolean;
    /** Drawn as under the pointer, for the workbench. */
    readonly highlighted?: boolean;
    /** The `id` of a dialog the row's menu opened: its `⋯` button takes focus back. */
    readonly finalFocusFor?: string;
    readonly onMenuOpen: () => Msg;
    readonly onMenuClose: () => Msg;
    readonly onTooltipOpen: () => Msg;
    readonly onTooltipClose: () => Msg;
    readonly onContextMenuOpen: () => Msg;
    readonly onContextMenuClose: () => Msg;
    /** An item of the row's menu (its `⋯` button or its context menu). */
    readonly onAction: (action: ChannelRowAction) => Msg;
    /** The "Turn on" pill, which goes once the channel is on. */
    readonly onTurnOn: () => Msg;
  },
) => {
  const { channel } = options;
  const tr = createTranslator(options.locale);
  const title = channelTitle(channel);
  const platformLabel = tr.t("ChannelsPage.platform", { platform: channel.platform });
  const status = channelStatusOf(channel);
  const off = channel.status === "disabled";
  const waiting = channel.status === "pending";
  const items = channelRowMenuItems(tr, channel);
  // Every item is one of the row's actions; anything else does nothing.
  const onSelect = (value: string) =>
    isChannelRowAction(value) ? options.onAction(value) : undefined;
  const connectedAt =
    channel.connectedAt === null || channel.connectedAt === undefined
      ? ""
      : tr.dateTime(new Date(channel.connectedAt), { dateStyle: "medium" });
  const mark = platformMark(h, channel.platform, "size-4 shrink-0");

  return uiContextMenu(h, {
    items,
    key: `channel-ctx-${channel.id}`,
    onClose: options.onContextMenuClose,
    onOpen: options.onContextMenuOpen,
    onSelect,
    open: options.contextMenuOpen,
    target: uiDataRow(h, {
      density: "entity",
      ...(options.highlighted === true ? { highlighted: true } : {}),
      // The account's picture is decoration: its name is beside it.
      leading:
        channel.avatarUrl === null || channel.avatarUrl === ""
          ? mark
          : uiAvatar(h, {
              alt: "",
              fallback: "",
              fallbackIcon: mark,
              key: `channel-avatar-${channel.id}`,
              referrerPolicy: "no-referrer",
              size: "sm",
              src: channel.avatarUrl,
            }),
      menu: uiIconMenu(h, {
        ...(options.finalFocusFor === undefined ? {} : { finalFocusFor: options.finalFocusFor }),
        align: "end",
        ariaLabel: tr.t("ChannelsPage.moreActionsFor", { channel: title }),
        icon: icon(h, Ellipsis, "size-4"),
        items,
        key: `channel-menu-${channel.id}`,
        label: tr.t("PostDetail.moreActions"),
        onClose: options.onMenuClose,
        onOpen: options.onMenuOpen,
        onSelect,
        onTooltipClose: options.onTooltipClose,
        onTooltipOpen: options.onTooltipOpen,
        open: options.menuOpen,
        ref: ChannelMenuButton.at(channel.id),
        size: "row",
        tooltipOpen: options.tooltipOpen,
      }),
      rowKey: channel.id,
      semantics: "list",
      status: { label: tr.t(`ChannelsPage.status.${status.key}`), tone: status.tone },
      subtitle: channel.handle === title ? platformLabel : `${platformLabel} · ${channel.handle}`,
      timestamp: connectedAt,
      ...(connectedAt === ""
        ? {}
        : { timestampLabel: tr.t("ChannelsPage.list.column", { column: "added" }) }),
      title,
      trailing: [
        !waiting &&
          needsReconnect(channel) &&
          uiLinkButton(h, {
            ariaLabel: tr.t("ChannelsPage.reconnectAccount", {
              handle: title,
              platform: platformLabel,
            }),
            href: reconnectHrefOf(channel, options.workspaceId, options.locale),
            size: "2xs",
            variant: "secondary",
          }).children(icon(h, RefreshCw, "size-3"), tr.t("ChannelsPage.reconnect")),
        off &&
          uiButton(h, {
            ariaLabel: tr.t("ChannelsPage.power.onAccount", { handle: title }),
            onPress: options.onTurnOn(),
            size: "2xs",
            variant: "secondary",
          }).children(icon(h, Power, "size-3"), tr.t("ChannelsPage.power.on")),
      ],
    }),
    // The list item, out of the tab order: Tab goes to the row's pills and
    // its ⋯ (INTERACTIONS.md, Channels List).
    triggerAttributes: { role: "listitem", tabindex: "-1" },
  });
};

/** The Channels list's status groups, in order: to reconnect, on, off. */
export const channelStatusGroupsOf = <C extends Pick<Channel, "status">>(
  tr: ReturnType<typeof createTranslator>,
  channels: readonly C[],
) =>
  [
    {
      key: "attention",
      rows: channels.filter((channel) => viewOfChannel(channel) === "attention"),
      title: tr.t("ChannelsPage.list.view", { view: "attention" }),
      tone: "destructive" as const,
    },
    {
      key: "active",
      rows: channels.filter((channel) => viewOfChannel(channel) === null),
      title: tr.t("ChannelsPage.list.view", { view: "all" }),
      tone: "success" as const,
    },
    {
      key: "off",
      rows: channels.filter((channel) => viewOfChannel(channel) === "off"),
      title: tr.t("ChannelsPage.list.view", { view: "off" }),
      tone: "neutral" as const,
    },
  ].filter((group) => group.rows.length > 0);

/**
 * The Channels list (DESIGN.md, Data lists, entity rows), for the page and
 * the workbench: the column header and the rows in a size container, flat
 * in one list or grouped by status, one list per group named by its header.
 * The channels come in the order to show them, each drawn by `row`.
 */
export const channelListView = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly channels: readonly Channel[];
    readonly groupBy: "none" | "status";
    /** The flat list's name. */
    readonly ariaLabel: string;
    readonly row: (channel: Channel) => ReturnType<typeof channelRowView<Msg>>;
  },
) => {
  const tr = createTranslator(options.locale);

  return h.div.class(Html.classNames(dataColumnsClass, "flex flex-col")).children(
    uiDataColumnHeader(h, {
      date: tr.t("ChannelsPage.list.column", { column: "added" }),
      menu: true,
      status: tr.t("ChannelsPage.list.column", { column: "status" }),
      title: tr.t("ChannelsPage.list.column", { column: "channel" }),
    }),
    options.groupBy === "status"
      ? h.div.class("flex flex-col py-1.5").children(
          ...channelStatusGroupsOf(tr, options.channels).map((group) => {
            const nameId = h.id(`channel-group-${group.key}`);

            return h.div
              .key(group.key)
              .attr("data-slot", "data-group")
              .class("flex flex-col")
              .children(
                uiDataGroupHeader(h, {
                  count: group.rows.length,
                  nameId,
                  title: group.title,
                  tone: group.tone,
                }),
                h.div
                  .attrs({ "aria-labelledby": nameId, "data-slot": "data-list", role: "list" })
                  .class("flex flex-col")
                  .children(...group.rows.map(options.row)),
              );
          }),
        )
      : uiDataList(h, {
          ariaLabel: options.ariaLabel,
          children: options.channels.map(options.row),
          semantics: "list",
        }),
  );
};
