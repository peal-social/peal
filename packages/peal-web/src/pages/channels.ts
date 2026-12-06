import { Effect, Option, Redacted, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Power, RefreshCw, Trash2 } from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform as ChannelPlatformSchema } from "peal-domain-social-accounts/Platform";
import type { Platform as ChannelPlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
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
} from "peal-ui/effect/primitives";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { loadAnew } from "#app-context.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { channelErrorOf } from "#channels/channel-refusal.ts";
import {
  ConnectableSchema,
  connectWithSecret,
  fetchConnectables,
  startConnect,
} from "#channels/connect-api.ts";
import { rememberConnection } from "#channels/pending-connection.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Channels List Page (live SocialAccountsUI.Roster stream query)
// ---------------------------------------------------------------------------

const ChannelAction = Schema.Struct({
  accountId: Schema.String,
  kind: Schema.Literals(["disable", "disconnect", "enable"]),
});

const ChannelFailure = Schema.Union([
  SocialAccountsUI.DisableAccount.error,
  SocialAccountsUI.EnableAccount.error,
  SocialAccountsUI.DisconnectAccount.error,
]);

const ChannelsMsg = UiSchema.TaggedEnum({
  ClickedDisconnect: { accountId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedToggle: { accountId: Schema.String, enabled: Schema.Boolean },
  CommandDone: {},
  CommandFailed: { action: ChannelAction, failure: ChannelFailure },
});

const retryRosterCmd = Command.make(
  "ChannelsPage/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const runChannelAction = (action: typeof ChannelAction.Type, commandId?: string) => {
  const accountId = SocialAccountId.make(action.accountId);

  if (action.kind === "disconnect") {
    return SocialAccountsUI.DisconnectAccount.make({
      commandId,
      input: { accountId },
    }).pipe(
      Command.match({
        onFailure: (failure) => ChannelsMsg.CommandFailed({ action, failure }),
        onSuccess: () => ChannelsMsg.CommandDone(),
      }),
    );
  }

  if (action.kind === "disable") {
    return SocialAccountsUI.DisableAccount.make({
      commandId,
      input: { accountId },
    }).pipe(
      Command.match({
        onFailure: (failure) => ChannelsMsg.CommandFailed({ action, failure }),
        onSuccess: () => ChannelsMsg.CommandDone(),
      }),
    );
  }

  return SocialAccountsUI.EnableAccount.make({
    commandId,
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
    failedAction: Schema.NullOr(ChannelAction),
    failure: Schema.NullOr(ChannelFailure),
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
  init: () => ({ failedAction: null, failure: null }),
  update: {
    ClickedDisconnect: ($, { accountId }) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runChannelAction({ accountId, kind: "disconnect" }),
      ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.failedAction === null
        ? $.model
        : $.evolve({ failedAction: null, failure: null }).run(
            runChannelAction($.model.failedAction, commandId),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedToggle: ($, { accountId, enabled }) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runChannelAction({ accountId, kind: enabled ? "disable" : "enable" }),
      ),
    CommandDone: ($) => $.evolve({ failedAction: null, failure: null }),
    CommandFailed: ($, { action, failure }) => $.evolve({ failedAction: action, failure }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const newHref = localizePath(`/${h.props.workspaceId}/channels/new`, h.props.locale);
    const snapshot = AsyncResult.value(h.queries.roster);
    const readFailure = readFailureOf(h.queries.roster);

    const connectedCount = Option.match(snapshot, {
      onNone: () => null,
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => 0,
          onSome: (s) => Object.keys(s.accounts).length,
        }),
    });

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: h.queries.roster.waiting
          ? uiBadge(h, tr.t("ChannelsPage.reconnecting"), "outline")
          : h.span
              .class(
                "inline-flex items-center gap-2 text-xs font-medium tabular-nums text-ink-muted",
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
        right: uiLinkButton(h, {
          className: "h-7 rounded-full px-3 text-xs",
          href: newHref,
          size: "xs",
          variant: "brand",
        }).children(icon(h, Plus, "size-3.5"), tr.t("ChannelsPage.list.newChannel")),
      }),
      h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-4 p-6").children(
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
          onSome: ({ state }) => {
            const accounts = Option.match(state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.accounts).map(([socialAccountId, info]) => ({
                  ...info,
                  socialAccountId,
                })),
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
              accounts.length === 0
                ? uiEmptyState(h, {
                    action: uiLinkButton(h, { href: newHref, size: "sm" }).children(
                      icon(h, Plus, "size-3.5"),
                      tr.t("WorkspaceHome.channels.connect"),
                    ),
                    description: tr.t("ChannelsPage.connectDescription"),
                    title: tr.t("ChannelsPage.empty"),
                  })
                : uiListFrame(
                    h,
                    ...accounts.map((acc) => {
                      const isEnabled = acc.status === "active";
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
                        .class("flex items-center justify-between gap-3 px-4 py-3")
                        .children(
                          h.div
                            .class("min-w-0 flex-1")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center gap-2")
                                .children(
                                  platformMark(h, acc.platform, "size-4 shrink-0"),
                                  h.span
                                    .class("truncate font-medium text-foreground")
                                    .children(title),
                                  uiBadge(h, platformLabel, "secondary"),
                                  acc.reconnectNeeded &&
                                    uiBadge(
                                      h,
                                      tr.t("ChannelsPage.status.refreshNeeded"),
                                      "destructive",
                                    ),
                                  uiBadge(
                                    h,
                                    isEnabled
                                      ? tr.t("ChannelsPage.status.active")
                                      : tr.t("ChannelsPage.status.disabled"),
                                    isEnabled ? "outline" : "destructive",
                                  ),
                                ),
                              acc.handle !== null &&
                                acc.handle !== title &&
                                h.p
                                  .class("truncate text-xs text-muted-foreground")
                                  .children(acc.handle),
                            ),
                          h.div.class("flex shrink-0 items-center gap-1.5").children(
                            h.a
                              .attr("href", reconnectHref)
                              .attr(
                                "aria-label",
                                `${tr.t("ChannelsPage.reconnect")} ${title} on ${platformLabel}`,
                              )
                              .class(
                                "hairline inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-2/70 px-2.5 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                              )
                              .children(
                                icon(h, RefreshCw, "size-3"),
                                tr.t("ChannelsPage.reconnect"),
                              ),
                            uiButton(h, {
                              ariaLabel: isEnabled
                                ? tr.t("ChannelsPage.power.off")
                                : tr.t("ChannelsPage.power.on"),
                              onPress: ChannelsMsg.ClickedToggle({
                                accountId: acc.socialAccountId,
                                enabled: isEnabled,
                              }),
                              size: "icon-sm",
                              variant: "ghost",
                            }).children(icon(h, Power, "size-3.5")),
                            uiButton(h, {
                              ariaLabel: tr.t("ChannelsPage.disconnect"),
                              onPress: ChannelsMsg.ClickedDisconnect({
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
    );
  },
});

// ---------------------------------------------------------------------------
// New Channel Catalogue (/channels/new & /channels/new/:platform)
// ---------------------------------------------------------------------------

const knownPlatforms: readonly {
  readonly id: string;
  readonly name: string;
}[] = [
  { id: "bluesky", name: "Bluesky" },
  { id: "facebook", name: "Facebook" },
  { id: "googleBusinessProfile", name: "Google Business Profile" },
  { id: "instagram", name: "Instagram" },
  { id: "linkedin", name: "LinkedIn" },
  { id: "mastodon", name: "Mastodon" },
  { id: "pinterest", name: "Pinterest" },
  { id: "reddit", name: "Reddit" },
  { id: "snapchat", name: "Snapchat" },
  { id: "threads", name: "Threads" },
  { id: "tiktok", name: "TikTok" },
  { id: "x", name: "X" },
  { id: "youtube", name: "YouTube" },
  { id: "ghost", name: "Ghost" },
  { id: "shopify", name: "Shopify" },
  { id: "wordpress", name: "WordPress" },
  { id: "wordpressCom", name: "WordPress.com" },
  { id: "devto", name: "DEV" },
  { id: "hashnode", name: "Hashnode" },
  { id: "slack", name: "Slack" },
  { id: "discord", name: "Discord" },
  { id: "telegram", name: "Telegram" },
];

const decodePlatform = Schema.decodeUnknownOption(ChannelPlatformSchema);
const decodeLogin = Schema.decodeUnknownOption(Login);

const NewChannelMsg = UiSchema.TaggedEnum({
  ChangedIdentifier: { value: Schema.String },
  ChangedQuery: { value: Schema.String },
  ChangedSecret: { value: Schema.Redacted(Schema.String) },
  ChangedServer: { value: Schema.String },
  ClickedOAuthConnect: { login: Schema.NullOr(Schema.String) },
  ConnectablesFailed: { message: Schema.String },
  ConnectablesLoaded: { connectables: Schema.Array(ConnectableSchema) },
  ConnectFailed: { message: Schema.String },
  SecretConnected: {},
  SubmittedSecret: {},
});

const loadConnectablesCmd = Command.make(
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

const startOAuthConnectCmd = Command.make(
  "NewChannel/StartOAuthConnect",
  {
    args: Schema.Struct({
      locale: Schema.Literals(["en", "fr"]),
      login: Schema.NullOr(Schema.String),
      platform: Schema.String,
      reconnectAccountId: Schema.NullOr(Schema.String),
      server: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ locale, login, platform, reconnectAccountId, server, workspaceId }) => {
    const tr = createTranslator(locale);
    const parsedPlatform = decodePlatform(platform === "wordpress-com" ? "wordpressCom" : platform);

    if (Option.isNone(parsedPlatform)) {
      return Effect.succeed(
        NewChannelMsg.ConnectFailed({
          message: tr.t("ChannelsPage.errors.platformNotSupported"),
        }),
      );
    }

    const parsedLogin = login === null ? Option.none() : decodeLogin(login);
    const trimmedServer = server.trim();

    rememberConnection({ platform: parsedPlatform.value, workspaceId });

    return startConnect({
      ...(Option.isSome(parsedLogin) ? { login: parsedLogin.value } : {}),
      platform: parsedPlatform.value,
      ...(trimmedServer === "" ? {} : { server: trimmedServer }),
      ...(reconnectAccountId === null || reconnectAccountId === ""
        ? {}
        : { socialAccountId: reconnectAccountId }),
      workspaceId,
    }).pipe(
      Effect.match({
        onFailure: (refused) => {
          const key = channelErrorOf(refused.kind, refused.reason);

          return NewChannelMsg.ConnectFailed({
            message: tr.has(`ChannelsPage.errors.${key}`)
              ? tr.t(`ChannelsPage.errors.${key}`)
              : tr.t("ChannelsPage.errors.unknown"),
          });
        },
        onSuccess: (url) => {
          loadAnew(url);

          return NewChannelMsg.ConnectFailed({ message: "" });
        },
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
        NewChannelMsg.ConnectFailed({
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

          return NewChannelMsg.ConnectFailed({
            message: tr.has(`ChannelsPage.errors.${key}`)
              ? tr.t(`ChannelsPage.errors.${key}`)
              : tr.t("ChannelsPage.errors.unknown"),
          });
        },
        onSuccess: () => NewChannelMsg.SecretConnected(),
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

export const NewChannelPage = Html.component({
  message: NewChannelMsg,
  model: Schema.Struct({
    connectables: Schema.Array(ConnectableSchema),
    connectablesLoaded: Schema.Boolean,
    connecting: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    identifier: Schema.String,
    query: Schema.String,
    secret: Schema.Redacted(Schema.String),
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
      connecting: false,
      error: null,
      identifier: "",
      query: "",
      secret: Redacted.make(""),
      server: "",
    }).run(loadConnectablesCmd.make({ locale: $.props.locale })),
  update: {
    ChangedIdentifier: ($, { value }) => $.evolve({ error: null, identifier: value }),
    ChangedQuery: ($, { value }) => $.evolve({ query: value }),
    ChangedSecret: ($, { value }) => $.evolve({ error: null, secret: value }),
    ChangedServer: ($, { value }) => $.evolve({ error: null, server: value }),
    ClickedOAuthConnect: ($, { login }) => {
      if ($.model.connecting || $.props.platform === null) {
        return $.model;
      }

      return $.evolve({ connecting: true, error: null }).run(
        startOAuthConnectCmd.make({
          locale: $.props.locale,
          login,
          platform: $.props.platform,
          reconnectAccountId: $.props.reconnectAccountId,
          server: $.model.server,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
    ConnectablesFailed: ($, { message }) => $.evolve({ connectablesLoaded: true, error: message }),
    ConnectablesLoaded: ($, { connectables }) =>
      $.evolve({ connectables, connectablesLoaded: true }),
    ConnectFailed: ($, { message }) =>
      $.evolve({
        connecting: message === "",
        error: message === "" ? null : message,
      }),
    SecretConnected: ($) =>
      $.evolve({ connecting: false }).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceChannels({ params: { workspaceId: $.props.workspaceId } }),
        ).pipe(Command.asNoop),
      ),
    SubmittedSecret: ($) => {
      if (
        $.model.connecting ||
        $.props.platform === null ||
        Redacted.value($.model.secret).trim() === ""
      ) {
        return $.model;
      }

      return $.evolve({ connecting: true, error: null }).run(
        submitSecretConnectCmd.make({
          identifier: $.model.identifier,
          locale: $.props.locale,
          platform: $.props.platform,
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

    if (h.props.platform !== null) {
      const parsedPlatform = decodePlatform(
        h.props.platform === "wordpress-com" ? "wordpressCom" : h.props.platform,
      );

      if (Option.isNone(parsedPlatform)) {
        return h.div.class("mx-auto flex max-w-lg flex-col gap-4 p-6").children(
          uiAlert(h, {
            description: tr.t("ChannelsPage.catalogue.unknown"),
            variant: "destructive",
          }),
        );
      }

      const platform = parsedPlatform.value;
      const connectable = model.connectables.find((c) => c.platform === platform);
      const logins = connectable?.logins ?? [];
      const isSecret = connectable?.signIn === "secret";
      const needsServer = connectable?.server === true;

      return h.div.class("mx-auto flex max-w-lg flex-col gap-4 p-6").children(
        h.div
          .class("flex items-center gap-2.5")
          .children(
            platformMark(h, platform, "size-6 shrink-0"),
            h.h2.class("text-base font-semibold capitalize").children(h.props.platform),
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
          ? h.form
              .on("submit", () => NewChannelMsg.SubmittedSecret(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                needsServer &&
                  h.div.class("flex flex-col gap-1.5").children(
                    h.label
                      .attr("for", "connect-server")
                      .class(labelClasses)
                      .children(tr.t("ChannelsPage.websiteAddress")),
                    uiInput(h, {
                      id: "connect-server",
                      onUpdate: (value) => NewChannelMsg.ChangedServer({ value }),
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
                    onUpdate: (value) => NewChannelMsg.ChangedIdentifier({ value }),
                    type: "text",
                    value: model.identifier,
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.label
                    .attr("for", "connect-secret")
                    .class(labelClasses)
                    .children(tr.t("ChannelsPage.secret.secret", { platform })),
                  uiInput(h, {
                    id: "connect-secret",
                    onUpdate: (value) =>
                      NewChannelMsg.ChangedSecret({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.secret),
                  }),
                ),
                uiButton(h, {
                  disabled: model.connecting || Redacted.value(model.secret).trim() === "",
                  type: "submit",
                }).children(
                  model.connecting
                    ? tr.t("ChannelsPage.connecting")
                    : tr.t("ChannelsPage.catalogue.connect", {
                        platform: tr.t("ChannelsPage.platform", { platform }),
                      }),
                ),
              )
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
                    ...logins.map((login) =>
                      h.div
                        .key(login)
                        .class(
                          "hairline rounded-card flex flex-col gap-2 bg-surface-2/45 p-4 shadow-card",
                        )
                        .children(
                          platform === "instagram" &&
                            h.p
                              .class("text-xs text-muted-foreground")
                              .children(
                                tr.t("InstagramChannels.description", { connection: login }),
                              ),
                          h.div.children(
                            uiButton(h, {
                              disabled: model.connecting,
                              onPress: NewChannelMsg.ClickedOAuthConnect({ login }),
                            }).children(
                              model.connecting
                                ? tr.t("PlatformConnect.connecting")
                                : connectButtonLabel(tr, platform, login, true),
                            ),
                          ),
                        ),
                    ),
                  )
                : h.div.children(
                    uiButton(h, {
                      disabled: model.connecting,
                      onPress: NewChannelMsg.ClickedOAuthConnect({ login: logins[0] ?? null }),
                    }).children(
                      model.connecting
                        ? tr.t("PlatformConnect.connecting")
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
        : knownPlatforms.filter(
            (p) => p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q),
          );

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      uiInput(h, {
        ariaLabel: "Search platforms",
        className: "max-w-xs",
        onUpdate: (value) => NewChannelMsg.ChangedQuery({ value }),
        placeholder: "Search platforms",
        size: "search",
        type: "search",
        value: model.query,
      }),
      h.div.class("grid gap-3 sm:grid-cols-2 md:grid-cols-3").children(
        ...visible.map((p) =>
          h.a
            .key(p.id)
            .attr(
              "href",
              localizePath(`/${h.props.workspaceId}/channels/new/${p.id}`, h.props.locale),
            )
            .class(
              "hairline rounded-card flex items-center justify-between gap-2 bg-surface-2/45 px-4 py-3 text-ui font-medium text-foreground shadow-card transition-colors duration-150 hover:bg-surface-2/75",
            )
            .children(
              h.span
                .class("inline-flex items-center gap-2.5")
                .children(platformMark(h, p.id, "size-4 shrink-0"), p.name),
              uiBadge(h, tr.t("ChannelsPage.catalogue.connect", { platform: p.name }), "outline"),
            ),
        ),
      ),
    );
  },
});
