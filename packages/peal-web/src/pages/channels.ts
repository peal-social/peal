import { Effect, Option, Redacted, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { LoaderCircle, Pencil, Plus, Power, RefreshCw, Trash2 } from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform as ChannelPlatformSchema } from "peal-domain-social-accounts/Platform";
import type { Platform as ChannelPlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import {
  emptyChannelsIllustration,
  emptySearchIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiDialog } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
  uiStatusDot,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { loadAnew } from "#app-context.ts";
import { StartChannelConnectCommand } from "#browser/storage-commands.ts";
import { viewOfChannel } from "#channels/channel-filter.ts";
import { labelUpdateOf, maxChannelLabelLength } from "#channels/channel-label.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { channelErrorOf } from "#channels/channel-refusal.ts";
import { ConnectableSchema, connectWithSecret, fetchConnectables } from "#channels/connect-api.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Channels List Page (live SocialAccountsUI.Roster stream query)
// ---------------------------------------------------------------------------

const ChannelViewFilter = Schema.Literals(["all", "attention", "off"]);

const ChannelAction = Schema.Union([
  Schema.TaggedStruct("Disable", { accountId: Schema.String }),
  Schema.TaggedStruct("Disconnect", { accountId: Schema.String }),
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
  ChangedRenameLabel: { value: Schema.String },
  ChangedSearch: { value: Schema.String },
  ChangedView: { view: ChannelViewFilter },
  ClickedClearRename: {},
  ClickedConfirmDisconnect: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSaveRename: {},
  ClickedToggle: { accountId: Schema.String, enabled: Schema.Boolean },
  ClosedDisconnectDialog: {},
  ClosedRenameDialog: {},
  CommandDone: {},
  CommandFailed: { action: ChannelAction, failure: ChannelFailure },
  OpenedRenameDialog: { accountId: Schema.String, currentLabel: Schema.NullOr(Schema.String) },
  RequestedDisconnect: { accountId: Schema.String },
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
        onSuccess: () => ChannelsMsg.CommandDone(),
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

export const ChannelsPage = Html.component({
  message: ChannelsMsg,
  model: Schema.Struct({
    confirmDisconnectId: Schema.NullOr(Schema.String),
    failedAction: Schema.NullOr(ChannelAction),
    failure: Schema.NullOr(ChannelFailure),
    renameAccountId: Schema.NullOr(Schema.String),
    renameLabel: Schema.String,
    search: Schema.String,
    view: ChannelViewFilter,
  }),
  name: "ChannelsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({
    confirmDisconnectId: null,
    failedAction: null,
    failure: null,
    renameAccountId: null,
    renameLabel: "",
    search: "",
    view: "all",
  }),
  update: {
    ChangedRenameLabel: ($, { value }) => $.evolve({ renameLabel: value }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ChangedView: ($, { view }) => $.evolve({ view }),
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

      return $.evolve({
        confirmDisconnectId: null,
        failedAction: null,
        failure: null,
      }).run(runChannelAction({ _tag: "Disconnect", accountId }));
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
    ClickedToggle: ($, { accountId, enabled }) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runChannelAction({ _tag: enabled ? "Disable" : "Enable", accountId }),
      ),
    ClosedDisconnectDialog: ($) => $.evolve({ confirmDisconnectId: null }),
    ClosedRenameDialog: ($) => $.evolve({ renameAccountId: null, renameLabel: "" }),
    CommandDone: ($) => $.evolve({ failedAction: null, failure: null }),
    CommandFailed: ($, { action, failure }) => $.evolve({ failedAction: action, failure }),
    OpenedRenameDialog: ($, { accountId, currentLabel }) =>
      $.evolve({
        renameAccountId: accountId,
        renameLabel: currentLabel ?? "",
      }),
    RequestedDisconnect: ($, { accountId }) => $.evolve({ confirmDisconnectId: accountId }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const newHref = localizePath(`/${h.props.workspaceId}/channels/new`, h.props.locale);
    const snapshot = AsyncResult.value(h.queries.roster);
    const readFailure = readFailureOf(h.queries.roster);

    const allAccounts = Option.match(snapshot, {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts).map(([socialAccountId, info]) => ({
              ...info,
              socialAccountId,
            })),
        }),
    });

    const connectedCount = Option.isSome(snapshot) ? allAccounts.length : null;
    const renameTarget =
      model.renameAccountId !== null
        ? (allAccounts.find((a) => a.socialAccountId === model.renameAccountId) ?? null)
        : null;
    const disconnectTarget =
      model.confirmDisconnectId !== null
        ? (allAccounts.find((a) => a.socialAccountId === model.confirmDisconnectId) ?? null)
        : null;
    const renameInvalid = Option.isNone(labelUpdateOf(model.renameLabel));
    const renameTooLong = model.renameLabel.trim().length > maxChannelLabelLength;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          uiToggleGroup(h, {
            ariaLabel: tr.t("ChannelsPage.list.views"),
            items: [
              { label: tr.t("ChannelsPage.list.view", { view: "all" }), value: "all" },
              { label: tr.t("ChannelsPage.list.view", { view: "attention" }), value: "attention" },
              { label: tr.t("ChannelsPage.list.view", { view: "off" }), value: "off" },
            ],
            key: "channels-view-tabs",
            onChange: (values) => {
              const next = values[0];

              return ChannelsMsg.ChangedView({
                view: next === "attention" || next === "off" ? next : "all",
              });
            },
            value: [model.view],
            variant: "pill",
          }),
          uiInput(h, {
            ariaLabel: tr.t("ChannelsPage.catalogue.search"),
            className: "h-7 w-44 shrink-0 rounded-full",
            onUpdate: (value) => ChannelsMsg.ChangedSearch({ value }),
            placeholder: tr.t("ChannelsPage.catalogue.searchPlaceholder"),
            size: "search",
            type: "search",
            value: model.search,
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
        right: uiLinkButton(h, {
          className: "h-7 rounded-full px-3 text-ui-xs",
          href: newHref,
          size: "xs",
          variant: "brand",
        }).children(icon(h, Plus, "size-3.5"), tr.t("ChannelsPage.list.newChannel")),
      }),
      h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6").children(
        model.failure !== null &&
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => ChannelsMsg.ClickedRetryCommand({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        Option.match(snapshot, {
          onNone: () =>
            AsyncResult.isFailure(h.queries.roster)
              ? readFailureAlert(h, readFailure, {
                  fallbackKey: "ChannelsPage.loadFailed",
                  locale: h.props.locale,
                  onRetry: ChannelsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : h.div
                  .class("flex flex-col gap-2")
                  .children(uiSkeleton(h, "h-14 w-full"), uiSkeleton(h, "h-14 w-full")),
          onSome: () => {
            const q = model.search.trim().toLowerCase();
            const filtered = allAccounts.filter((acc) => {
              if (model.view !== "all" && viewOfChannel(acc) !== model.view) {
                return false;
              }

              if (q === "") {
                return true;
              }

              const title = channelTitle(acc).toLowerCase();
              const platformLabel = tr
                .t("ChannelsPage.platform", { platform: acc.platform })
                .toLowerCase();

              return (
                title.includes(q) ||
                acc.handle.toLowerCase().includes(q) ||
                platformLabel.includes(q) ||
                acc.platform.toLowerCase().includes(q)
              );
            });

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.roster) &&
                readFailureAlert(h, readFailure, {
                  fallbackKey: "ChannelsPage.loadFailed",
                  locale: h.props.locale,
                  onRetry: ChannelsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              filtered.length === 0
                ? uiEmptyState(h, {
                    ...(allAccounts.length === 0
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
                          illustration: emptySearchIllustration(h),
                        }),
                    description:
                      allAccounts.length === 0
                        ? tr.t("ChannelsPage.connectDescription")
                        : tr.t("ChannelsPage.list.viewText", { view: model.view }),
                    title:
                      allAccounts.length === 0
                        ? tr.t("ChannelsPage.empty")
                        : tr.t("ChannelsPage.list.noMatchTitle"),
                  })
                : uiListFrame(
                    h,
                    ...filtered.map((acc) => {
                      const isPending = acc.status === "pending";
                      const isEnabled = acc.status !== "disabled";
                      const title = channelTitle(acc);
                      const platformLabel = tr.t("ChannelsPage.platform", {
                        platform: acc.platform,
                      });
                      const reconnectHref = localizePath(
                        `/${h.props.workspaceId}/channels/new/${encodeURIComponent(acc.platform)}?reconnect=${encodeURIComponent(acc.socialAccountId)}`,
                        h.props.locale,
                      );

                      return h.div
                        .key(acc.socialAccountId)
                        .class(
                          "flex flex-col gap-3 px-4 py-3 transition-colors duration-150 hover:bg-surface-2/60 sm:flex-row sm:items-center sm:justify-between",
                        )
                        .children(
                          h.div
                            .class("min-w-0 flex-1")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center gap-2")
                                .children(
                                  platformMark(h, acc.platform, "size-4 shrink-0"),
                                  h.span
                                    .class("truncate text-ui font-medium text-foreground")
                                    .children(title),
                                  uiBadge(h, platformLabel, "secondary"),
                                  acc.reconnectNeeded &&
                                    uiBadge(
                                      h,
                                      tr.t("ChannelsPage.status.refreshNeeded"),
                                      "destructive",
                                    ),
                                  isPending &&
                                    uiBadge(h, tr.t("ChannelsPage.status.pending"), "secondary"),
                                  !isEnabled &&
                                    uiBadge(h, tr.t("ChannelsPage.status.disabled"), "destructive"),
                                ),
                              acc.handle !== null &&
                                acc.handle !== title &&
                                h.p
                                  .class("truncate text-ui-xs text-ink-tertiary")
                                  .children(acc.handle),
                            ),
                          h.div.class("flex shrink-0 flex-wrap items-center gap-1.5").children(
                            !isPending &&
                              uiLinkButton(h, {
                                ariaLabel: `${tr.t("ChannelsPage.reconnect")} ${title} on ${platformLabel}`,
                                href: reconnectHref,
                                size: "xs",
                                variant: "outline",
                              }).children(
                                icon(h, RefreshCw, "size-3"),
                                tr.t("ChannelsPage.reconnect"),
                              ),
                            uiButton(h, {
                              ariaLabel: tr.t("ChannelsPage.rename.account", {
                                handle: acc.handle,
                              }),
                              disabled: isPending,
                              onPress: ChannelsMsg.OpenedRenameDialog({
                                accountId: acc.socialAccountId,
                                currentLabel: acc.label,
                              }),
                              size: "icon-sm",
                              variant: "ghost",
                            }).children(icon(h, Pencil, "size-3.5")),
                            uiButton(h, {
                              ariaLabel: isEnabled
                                ? tr.t("ChannelsPage.power.off")
                                : tr.t("ChannelsPage.power.on"),
                              disabled: isPending,
                              onPress: ChannelsMsg.ClickedToggle({
                                accountId: acc.socialAccountId,
                                enabled: isEnabled,
                              }),
                              size: "icon-sm",
                              variant: "ghost",
                            }).children(icon(h, Power, "size-3.5")),
                            uiButton(h, {
                              ariaLabel: tr.t("ChannelsPage.disconnect"),
                              disabled: isPending,
                              onPress: ChannelsMsg.RequestedDisconnect({
                                accountId: acc.socialAccountId,
                              }),
                              size: "icon-sm",
                              variant: "ghost",
                            }).children(icon(h, Trash2, "size-3.5")),
                          ),
                        );
                    }),
                  ),
            );
          },
        }),
      ),
      uiDialog(h, {
        closeLabel: tr.t("ChannelsPage.rename.close"),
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

const knownPlatforms: readonly {
  readonly id: ChannelPlatform;
  readonly name: string;
}[] = [
  { id: "bluesky", name: "Bluesky" },
  { id: "facebook", name: "Facebook" },
  { id: "googleBusiness", name: "Google Business Profile" },
  { id: "instagram", name: "Instagram" },
  { id: "linkedin", name: "LinkedIn" },
  { id: "mastodon", name: "Mastodon" },
  { id: "pinterest", name: "Pinterest" },
  { id: "snapchat", name: "Snapchat" },
  { id: "threads", name: "Threads" },
  { id: "tiktok", name: "TikTok" },
  { id: "whatsapp", name: "WhatsApp" },
  { id: "x", name: "X" },
  { id: "youtube", name: "YouTube" },
  { id: "wordpress", name: "WordPress" },
  { id: "wordpressCom", name: "WordPress.com" },
  { id: "devto", name: "DEV" },
  { id: "hashnode", name: "Hashnode" },
  { id: "slack", name: "Slack" },
  { id: "discord", name: "Discord" },
  { id: "telegram", name: "Telegram" },
];

const decodePlatform = Schema.decodeUnknownOption(ChannelPlatformSchema);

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
    const parsedPlatform = decodePlatform(platform === "wordpress-com" ? "wordpressCom" : platform);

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
const NewChannelSecretForm = Html.component({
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

    return h.div.class("flex flex-col gap-3").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.form
        .on("submit", () => NewChannelSecretMsg.SubmittedSecret(), { preventDefault: true })
        .class("hairline rounded-card flex flex-col gap-3 bg-surface-2/45 p-4 shadow-card")
        .children(
          h.props.needsServer &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-server")
                .class(labelClasses)
                .children(tr.t("ChannelsPage.websiteAddress")),
              uiInput(h, {
                id: "connect-server",
                onUpdate: (value) => NewChannelSecretMsg.ChangedServer({ value }),
                placeholder: "https://example.com",
                type: "url",
                value: model.server,
              }),
            ),
          h.div.class("flex flex-col gap-1.5").children(
            h.label
              .attr("for", "connect-identifier")
              .class(labelClasses)
              .children(tr.t("ChannelsPage.handle")),
            uiInput(h, {
              id: "connect-identifier",
              onUpdate: (value) => NewChannelSecretMsg.ChangedIdentifier({ value }),
              type: "text",
              value: model.identifier,
            }),
          ),
          h.div.class("flex flex-col gap-1.5").children(
            h.label
              .attr("for", "connect-secret")
              .class(labelClasses)
              .children(tr.t("ChannelsPage.secret.secret", { platform: h.props.platform })),
            uiInput(h, {
              id: "connect-secret",
              onUpdate: (value) =>
                NewChannelSecretMsg.ChangedSecret({ value: Redacted.make(value) }),
              required: true,
              type: "password",
              value: Redacted.value(model.secret),
            }),
          ),
          h.div.class("pt-1").children(
            uiButton(h, {
              className: "rounded-full",
              disabled: model.connecting || Redacted.value(model.secret).trim() === "",
              size: "sm",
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
    );
  },
});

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
    const tr = createTranslator(h.props.locale);

    if (h.props.platform !== null) {
      const parsedPlatform = decodePlatform(
        h.props.platform === "wordpress-com" ? "wordpressCom" : h.props.platform,
      );

      if (Option.isNone(parsedPlatform)) {
        return h.div.class("mx-auto flex max-w-lg flex-col gap-4 p-4 sm:p-6").children(
          uiAlert(h, {
            description: tr.t("ChannelsPage.catalogue.unknown"),
            variant: "destructive",
          }),
        );
      }

      const platform = parsedPlatform.value;
      const platformDisplayName = tr.t("ChannelsPage.platform", { platform });
      const connectable = model.connectables.find((c) => c.platform === platform);
      const logins = connectable?.logins ?? [];
      const isSecret = connectable?.signIn === "secret";
      const needsServer = connectable?.server === true;
      const isConnecting = model.connectingLogin !== null;

      return h.div.class("mx-auto flex max-w-lg flex-col gap-4 p-4 sm:p-6").children(
        h.div
          .class("flex items-center gap-2.5")
          .children(
            platformMark(h, platform, "size-6 shrink-0"),
            h.h2.class("text-base font-semibold text-foreground").children(platformDisplayName),
          ),
        h.p
          .class("text-sm text-muted-foreground")
          .children(connectPlatformDescription(tr, platform)),
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        !model.connectablesLoaded && uiSkeleton(h, "h-10 w-48"),
        model.connectablesLoaded && connectable === undefined
          ? uiAlert(h, {
              description: tr.t("ChannelsPage.errors.notConfigured"),
              variant: "destructive",
            })
          : null,
        model.connectablesLoaded && connectable !== undefined && isSecret
          ? NewChannelSecretForm(h, {
              key: `channel-secret-${h.props.workspaceId}-${h.props.platform}`,
              props: {
                locale: h.props.locale,
                needsServer,
                platform,
                platformDisplayName,
                rawPlatform: h.props.platform,
                reconnectAccountId: h.props.reconnectAccountId,
                workspaceId: h.props.workspaceId,
              },
            })
          : null,
        model.connectablesLoaded && connectable !== undefined && !isSecret
          ? h.div.class("flex flex-col gap-3").children(
              needsServer &&
                h.div.class("flex flex-col gap-1.5").children(
                  h.label
                    .attr("for", "connect-instance")
                    .class(labelClasses)
                    .children(tr.t("ChannelsPage.instance")),
                  uiInput(h, {
                    id: "connect-instance",
                    onUpdate: (value) => NewChannelMsg.ChangedServer({ value }),
                    placeholder: "mastodon.social",
                    type: "text",
                    value: model.server,
                  }),
                ),
              logins.length > 1
                ? h.div.class("flex flex-col gap-3").children(
                    ...logins.map((login) => {
                      const description = loginCardDescription(tr, platform, login);
                      const isThisConnecting = model.connectingLogin === login;

                      return h.div
                        .key(login)
                        .class(
                          "hairline rounded-card flex flex-col gap-2.5 bg-surface-2/45 p-4 shadow-card",
                        )
                        .children(
                          description !== null &&
                            h.p
                              .class("text-xs leading-relaxed text-muted-foreground")
                              .children(description),
                          h.div.children(
                            uiButton(h, {
                              className: "rounded-full",
                              disabled: isConnecting,
                              onPress: NewChannelMsg.ClickedOAuthConnect({ login }),
                              size: "sm",
                              variant: "brand",
                            }).children(
                              isThisConnecting && icon(h, LoaderCircle, "size-3.5 animate-spin"),
                              isThisConnecting
                                ? connectingButtonLabel(tr, platform)
                                : connectButtonLabel(tr, platform, login, true),
                            ),
                          ),
                        );
                    }),
                  )
                : h.div.children(
                    uiButton(h, {
                      className: "rounded-full",
                      disabled: isConnecting,
                      onPress: NewChannelMsg.ClickedOAuthConnect({ login: logins[0] ?? null }),
                      size: "sm",
                      variant: "brand",
                    }).children(
                      isConnecting && icon(h, LoaderCircle, "size-3.5 animate-spin"),
                      isConnecting
                        ? connectingButtonLabel(tr, platform)
                        : connectButtonLabel(tr, platform, logins[0] ?? null, false),
                    ),
                  ),
            )
          : null,
      );
    }

    const q = model.query.trim().toLowerCase();
    const visible =
      q === ""
        ? knownPlatforms
        : knownPlatforms.filter((p) => {
            const label = tr.t("ChannelsPage.platform", { platform: p.id }).toLowerCase();

            return (
              p.name.toLowerCase().includes(q) ||
              p.id.toLowerCase().includes(q) ||
              label.includes(q)
            );
          });

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-4 sm:p-6").children(
      uiInput(h, {
        ariaLabel: tr.t("ChannelsPage.catalogue.search"),
        className: "w-full sm:max-w-xs",
        onUpdate: (value) => NewChannelMsg.ChangedQuery({ value }),
        placeholder: tr.t("ChannelsPage.catalogue.searchPlaceholder"),
        size: "search",
        type: "search",
        value: model.query,
      }),
      visible.length === 0
        ? uiEmptyState(h, {
            description: tr.t("ChannelsPage.catalogue.noMatchHint"),
            illustration: emptySearchIllustration(h),
            title: tr.t("ChannelsPage.catalogue.noMatchTitle"),
          })
        : h.div.class("grid gap-3 sm:grid-cols-2 md:grid-cols-3").children(
            ...visible.map((p) => {
              const label = tr.t("ChannelsPage.platform", { platform: p.id });

              return h.a
                .key(p.id)
                .attr(
                  "href",
                  localizePath(`/${h.props.workspaceId}/channels/new/${p.id}`, h.props.locale),
                )
                .class(
                  "hairline rounded-card flex min-h-12 flex-wrap items-center justify-between gap-2 bg-surface-2/45 px-4 py-3 text-ui font-medium text-foreground shadow-card transition-colors duration-150 hover:bg-surface-2/75",
                )
                .children(
                  h.span
                    .class("inline-flex min-w-0 items-center gap-2.5")
                    .children(
                      platformMark(h, p.id, "size-4 shrink-0"),
                      h.span.class("truncate").children(label),
                    ),
                  uiBadge(
                    h,
                    tr.t("ChannelsPage.catalogue.connect", { platform: label }),
                    "outline",
                  ),
                );
            }),
          ),
    );
  },
});
