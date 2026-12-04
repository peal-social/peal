import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Power, Trash2 } from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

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

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => ChannelsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div
        .class("flex items-center justify-between gap-2")
        .children(
          h.div.children(
            h.queries.roster.waiting && uiBadge(h, tr.t("ChannelsPage.reconnecting"), "outline"),
          ),
          uiLinkButton(h, { href: newHref, size: "sm" }).children(
            icon(h, Plus, "size-3.5"),
            tr.t("ChannelsPage.list.newChannel"),
          ),
        ),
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

                    return h.div
                      .key(acc.socialAccountId)
                      .class("flex items-center justify-between gap-3 px-4 py-3")
                      .children(
                        h.div
                          .class("min-w-0 flex-1")
                          .children(
                            h.div
                              .class("flex items-center gap-2")
                              .children(
                                platformMark(h, acc.platform, "size-4 shrink-0"),
                                h.span
                                  .class("truncate font-medium text-foreground")
                                  .children(acc.handle ?? acc.platform),
                                uiBadge(h, acc.platform, "secondary"),
                                uiBadge(h, acc.status, isEnabled ? "outline" : "destructive"),
                              ),
                            acc.handle !== null &&
                              h.p
                                .class("truncate text-xs text-muted-foreground")
                                .children(`@${acc.handle}`),
                          ),
                        h.div.class("flex shrink-0 items-center gap-1.5").children(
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
  { id: "instagram", name: "Instagram" },
  { id: "linkedin", name: "LinkedIn" },
  { id: "mastodon", name: "Mastodon" },
  { id: "pinterest", name: "Pinterest" },
  { id: "reddit", name: "Reddit" },
  { id: "threads", name: "Threads" },
  { id: "tiktok", name: "TikTok" },
  { id: "x", name: "X" },
  { id: "youtube", name: "YouTube" },
  { id: "wordpress", name: "WordPress" },
  { id: "ghost", name: "Ghost" },
  { id: "shopify", name: "Shopify" },
  { id: "slack", name: "Slack" },
  { id: "discord", name: "Discord" },
  { id: "telegram", name: "Telegram" },
];

const NewChannelMsg = UiSchema.TaggedEnum({
  ChangedQuery: { value: Schema.String },
});

export const NewChannelPage = Html.component({
  message: NewChannelMsg,
  model: Schema.Struct({
    query: Schema.String,
  }),
  name: "NewChannelPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    platform: Schema.NullOr(Schema.String),
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({ query: "" }),
  update: {
    ChangedQuery: ($, { value }) => $.evolve({ query: value }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (h.props.platform !== null) {
      return h.div.class("mx-auto flex max-w-lg flex-col gap-4 p-6").children(
        h.div
          .class("flex items-center gap-2.5")
          .children(
            platformMark(h, h.props.platform, "size-6 shrink-0"),
            h.h2.class("text-base font-semibold capitalize").children(h.props.platform),
          ),
        h.p
          .class("text-sm text-muted-foreground")
          .children(tr.t("ChannelsPage.connectDescription")),
        uiLinkButton(h, {
          href: `/api/social-accounts/connect/${encodeURIComponent(h.props.platform)}?workspaceId=${encodeURIComponent(h.props.workspaceId)}`,
        }).children(tr.t("ChannelsPage.connectTitle")),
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
      h.input
        .attrs({
          "aria-label": "Search platforms",
          placeholder: "Search platforms",
          type: "search",
        })
        .class(Html.classNames(inputClasses, "max-w-xs"))
        .value(model.query)
        .on("input", ({ value }) => NewChannelMsg.ChangedQuery({ value })),
      h.div.class("grid gap-3 sm:grid-cols-2 md:grid-cols-3").children(
        ...visible.map((p) =>
          h.a
            .key(p.id)
            .attr(
              "href",
              localizePath(`/${h.props.workspaceId}/channels/new/${p.id}`, h.props.locale),
            )
            .class(
              "flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/50",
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
