import { Effect, Exit, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Pencil, Trash2 } from "lucide";
import { DeskId } from "peal-domain-agent/Desk.id";
import { maxInstructions, maxSkillName } from "peal-domain-agent/Limits";
import { Instructions, SkillId, SkillName } from "peal-domain-agent/Skill/Skill";
import { ModelName, ProviderId, Use } from "peal-domain-assistant/Provider/Catalogue";
import { messagesAllowed, Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import {
  emptyAssistantIllustration,
  emptyMessagesIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsTitle,
  uiSkeleton,
  uiSwitch,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { deskOf } from "#agent/ids.ts";
import {
  draftOf as skillDraftOf,
  emptySkillDraft,
  isSavable as isSkillSavable,
  problemsOf as skillProblemsOf,
} from "#agent/skill-draft.ts";
import { usableSkillsOf } from "#agent/skills.ts";
import { AgentUI, AssistantUI, InboxUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import {
  commandFailureAlert,
  denialKindOf,
  readFailureAlert,
  readFailureOf,
} from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import {
  connectionErrorKey,
  connectionFailureOf,
  connectionRequestOf,
  connectionsOf,
  draftOf as connectionDraftOf,
  hasFixedAddress,
  isOwnAddress,
  isSandboxAddress,
  isSavable as isConnectionSavable,
  keyNeeded,
  providerChosen,
  sandboxAddressOf,
  sandboxChosen,
  typesItsAddress,
} from "#assistant/connections.ts";
import type { ConnectionDraft, SavedConnection } from "#assistant/connections.ts";
import {
  capabilityOrder,
  connectable,
  modelsFor,
  offers,
  providerNames,
  providerOrder,
  takesModel,
} from "#assistant/provider-catalogue.ts";
import { channelsOf } from "#channels/accounts.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const decodeProviderId = Schema.decodeUnknownOption(ProviderId);
const decodeUse = Schema.decodeUnknownOption(Use);
const decodeModelName = Schema.decodeUnknownOption(ModelName);
const decodeSkillName = Schema.decodeUnknownOption(SkillName);
const decodeInstructions = Schema.decodeUnknownOption(Instructions);
const isInboxPlatform = Schema.is(InboxPlatform);

// ---------------------------------------------------------------------------
// 4. Messages (/settings/messages) — SocialAccountsUI.Roster + InboxUI.Messaging
// ---------------------------------------------------------------------------

const MessagingError = Schema.Union([InboxUI.TurnOnMessages.error, InboxUI.TurnOffMessages.error]);

const MessagingRowMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedToggle: { turnOn: Schema.Boolean },
  Failed: { error: MessagingError },
  Succeeded: {},
});

const MessagingChannelRow = Html.component({
  message: MessagingRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(MessagingError),
    lastTurnOn: Schema.NullOr(Schema.Boolean),
    submitting: Schema.Boolean,
  }),
  name: "MessagingChannelRow",
  props: Schema.Struct({
    accountId: Schema.String,
    handle: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
    platform: Schema.String,
    title: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    abilities: {
      args: ({ props }) => ({
        input: { socialAccountId: SocialAccountId.make(props.accountId) },
      }),
      query: InboxUI.Abilities,
    },
    messaging: {
      args: ({ props }) => ({ key: SocialAccountId.make(props.accountId) }),
      query: InboxUI.Messaging,
    },
  },
}).make({
  init: () => ({ failure: null, lastTurnOn: null, submitting: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.lastTurnOn === null) {
        return $.model;
      }

      const issued = $.model.lastTurnOn
        ? InboxUI.TurnOnMessages.make({
            commandId,
            input: {
              socialAccountId: SocialAccountId.make($.props.accountId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (error) => MessagingRowMsg.Failed({ error }),
              onSuccess: () => MessagingRowMsg.Succeeded(),
            }),
          )
        : InboxUI.TurnOffMessages.make({
            commandId,
            input: { socialAccountId: SocialAccountId.make($.props.accountId) },
          }).pipe(
            Command.match({
              onFailure: (error) => MessagingRowMsg.Failed({ error }),
              onSuccess: () => MessagingRowMsg.Succeeded(),
            }),
          );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
    ClickedToggle: ($, { turnOn }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const issued = turnOn
        ? InboxUI.TurnOnMessages.make({
            input: {
              socialAccountId: SocialAccountId.make($.props.accountId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (error) => MessagingRowMsg.Failed({ error }),
              onSuccess: () => MessagingRowMsg.Succeeded(),
            }),
          )
        : InboxUI.TurnOffMessages.make({
            input: { socialAccountId: SocialAccountId.make($.props.accountId) },
          }).pipe(
            Command.match({
              onFailure: (error) => MessagingRowMsg.Failed({ error }),
              onSuccess: () => MessagingRowMsg.Succeeded(),
            }),
          );

      return $.evolve({ failure: null, lastTurnOn: turnOn, submitting: true }).run(issued);
    },
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Succeeded: ($) => $.evolve({ failure: null, submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const platformLabel = tr.t("ChannelsPage.platform", { platform: h.props.platform });
    const switchLabel = `${h.props.title} on ${platformLabel}`;
    const reconnectHref = localizePath(
      `/${h.props.workspaceId}/channels/new/${encodeURIComponent(h.props.platform)}?reconnect=${encodeURIComponent(h.props.accountId)}`,
      h.props.locale,
    );

    const isOn = Option.match(AsyncResult.value(h.queries.messaging), {
      onNone: () => false,
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => false,
          onSome: (s) => s._tag === "On",
        }),
    });

    const standing = Option.match(AsyncResult.value(h.queries.abilities), {
      onNone: () => null,
      onSome: (ab) => ab.messages,
    });

    const isMeta = h.props.platform === "facebook" || h.props.platform === "instagram";
    const needsReconnect = standing === "reconnect";
    const unsupported = standing === "unsupported";
    const description = needsReconnect
      ? isMeta
        ? tr.t("InboxMessages.settings.metaGrantNeeded")
        : tr.t("InboxMessages.settings.grantNeeded")
      : isOn
        ? tr.t("InboxMessages.title")
        : tr.t("InboxMessages.settings.off");

    return h.div.class("flex flex-col gap-2 px-4 py-3 text-ui").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => MessagingRowMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div.class("flex items-center justify-between gap-3").children(
        h.div
          .class("flex min-w-0 items-center gap-2.5")
          .children(
            platformMark(h, h.props.platform, "size-4 shrink-0"),
            h.div
              .class("min-w-0")
              .children(
                h.div
                  .class("flex flex-wrap items-center gap-2")
                  .children(
                    h.span.class("truncate font-medium text-foreground").children(h.props.title),
                    uiBadge(h, platformLabel, "secondary"),
                  ),
                h.p
                  .class("mt-0.5 text-ui-xs leading-copy text-muted-foreground")
                  .children(description),
              ),
          ),
        needsReconnect
          ? uiLinkButton(h, { href: reconnectHref, size: "xs", variant: "outline" }).children(
              isMeta
                ? tr.t("InboxMessages.settings.metaGrant", { app: h.props.platform })
                : tr.t("InboxMessages.settings.grant"),
            )
          : uiSwitch(h, {
              ariaLabel: switchLabel,
              checked: isOn,
              disabled: model.submitting || unsupported,
              id: `messages-switch-${h.props.accountId}`,
              onToggle: (turnOn) => MessagingRowMsg.ClickedToggle({ turnOn }),
            }),
      ),
    );
  },
});

const ApplicationsError = Schema.Union([
  InboxUI.AllowApplication.error,
  InboxUI.DisallowApplication.error,
]);

const MessagesSettingsMsg = UiSchema.TaggedEnum({
  AppCommandDone: {},
  AppCommandFailed: { error: ApplicationsError },
  ChangedClientId: { value: Schema.String },
  ClickedDisallowApp: { clientId: Schema.String },
  ClickedRetryRead: {},
  SubmittedAllowApp: {},
});

const retryRosterCmd = Command.make(
  "SettingsMore/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const MessagesSettingsPage = Html.component({
  message: MessagesSettingsMsg,
  model: Schema.Struct({
    appError: Schema.NullOr(ApplicationsError),
    appPending: Schema.Boolean,
    clientId: Schema.String,
  }),
  name: "MessagesSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    applications: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: InboxUI.Applications,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({ appError: null, appPending: false, clientId: "" }),
  update: {
    AppCommandDone: ($) => $.evolve({ appError: null, appPending: false, clientId: "" }),
    AppCommandFailed: ($, { error }) => $.evolve({ appError: error, appPending: false }),
    ChangedClientId: ($, { value }) => $.evolve({ appError: null, clientId: value }),
    ClickedDisallowApp: ($, { clientId }) =>
      $.model.appPending
        ? $.model
        : $.evolve({ appError: null, appPending: true }).run(
            InboxUI.DisallowApplication.make({
              input: {
                clientId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (error) => MessagesSettingsMsg.AppCommandFailed({ error }),
                onSuccess: () => MessagesSettingsMsg.AppCommandDone(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    SubmittedAllowApp: ($) => {
      const trimmed = $.model.clientId.trim();

      if ($.model.appPending || trimmed === "") {
        return $.model;
      }

      return $.evolve({ appError: null, appPending: true }).run(
        InboxUI.AllowApplication.make({
          input: {
            clientId: trimmed,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => MessagesSettingsMsg.AppCommandFailed({ error }),
            onSuccess: () => MessagesSettingsMsg.AppCommandDone(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const apps = Option.match(AsyncResult.value(h.queries.applications), {
      onNone: () => [],
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => [],
          onSome: (s) => s.applications,
        }),
    });

    return uiSettingsPage(
      h,
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.messages") }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("InboxMessages.settings.description"),
          title: tr.t("InboxMessages.settings.title"),
        },
        Option.match(AsyncResult.value(h.queries.roster), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.roster)
              ? readFailureAlert(h, readFailureOf(h.queries.roster), {
                  fallbackKey: "ChannelsPage.loadFailed",
                  locale: h.props.locale,
                  onRetry: MessagesSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const list = Option.match(snap.state, {
              onNone: () => [],
              onSome: (r) =>
                channelsOf(r).filter(
                  (ch) => isInboxPlatform(ch.platform) && messagesAllowed(ch.platform),
                ),
            });

            return list.length === 0
              ? uiEmptyState(h, {
                  headingLevel: 4,
                  illustration: emptyMessagesIllustration(h),
                  title: tr.t("InboxMessages.settings.none"),
                })
              : uiSettingsCard(
                  h,
                  ...list.map((ch) =>
                    MessagingChannelRow(h, {
                      key: `msg-ch-${ch.id}`,
                      props: {
                        accountId: ch.id,
                        handle: ch.handle,
                        locale: h.props.locale,
                        platform: ch.platform,
                        title: channelTitle(ch),
                        workspaceId: h.props.workspaceId,
                      },
                    }),
                  ),
                );
          },
        }),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("InboxMessages.settings.applicationsDescription"),
          title: tr.t("InboxMessages.settings.applications"),
        },
        model.appError !== null &&
          commandFailureAlert(h, model.appError, {
            locale: h.props.locale,
            tr,
            workspaceId: h.props.workspaceId,
          }),
        apps.length === 0
          ? uiSettingsCard(
              h,
              uiSettingsCardBody(
                h,
                h.p
                  .class("text-ui-xs text-muted-foreground")
                  .children(tr.t("InboxMessages.settings.noApplications")),
              ),
            )
          : uiSettingsCard(
              h,
              ...apps.map((clientId) =>
                h.div
                  .key(clientId)
                  .class("flex items-center justify-between gap-2 px-4 py-2.5 text-ui")
                  .children(
                    h.span.class("font-mono text-ui-xs text-foreground").children(clientId),
                    uiButton(h, {
                      disabled: model.appPending,
                      onPress: MessagesSettingsMsg.ClickedDisallowApp({ clientId }),
                      size: "xs",
                      variant: "ghost",
                    }).children(tr.t("InboxMessages.settings.revoke")),
                  ),
              ),
            ),
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => MessagesSettingsMsg.SubmittedAllowApp(), { preventDefault: true })
              .class("flex flex-wrap items-end gap-2")
              .children(
                h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                  h.label
                    .attr("for", "messages-app-client-id")
                    .class(labelClasses)
                    .children(tr.t("InboxMessages.settings.clientId")),
                  uiInput(h, {
                    id: "messages-app-client-id",
                    onUpdate: (value) => MessagesSettingsMsg.ChangedClientId({ value }),
                    type: "text",
                    value: model.clientId,
                  }),
                ),
                uiButton(h, {
                  disabled: model.appPending || model.clientId.trim() === "",
                  type: "submit",
                }).children(tr.t("InboxMessages.settings.allow")),
              ),
          ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 5. Assistant Settings (/settings/assistant) — Providers + Connect + Models
// ---------------------------------------------------------------------------

const AssistantError = Schema.Union([
  AssistantUI.ConnectProvider.error,
  AssistantUI.DisconnectProvider.error,
  AssistantUI.ChooseModel.error,
  AssistantUI.ClearModel.error,
]);

const SealedProviderKeySchema = Schema.Struct({
  keyGeneration: Schema.Int,
});

const PendingAssistantActionSchema = Schema.Union([
  Schema.TaggedStruct("Connect", {
    address: Schema.NullOr(Schema.String),
    keyGeneration: Schema.Int,
    provider: ProviderId,
  }),
  Schema.TaggedStruct("Disconnect", { provider: ProviderId }),
  Schema.TaggedStruct("ChooseModel", {
    model: Schema.NullOr(ModelName),
    provider: ProviderId,
    use: Use,
  }),
  Schema.TaggedStruct("ClearModel", { use: Use }),
]);

const SavedConnectionSchema = Schema.Struct({
  baseUrl: Schema.String,
  provider: ProviderId,
});

const providerDisplayName = (
  tr: ReturnType<typeof createTranslator>,
  provider: ProviderId,
): string =>
  provider === "openai-compatible" ? tr.t("Assistant.providers.other") : providerNames[provider];

const hostOfAddress = (address: string): string => URL.parse(address)?.host ?? address;

const connectionCommandErrorKey = (failure: typeof AssistantError.Type): Option.Option<string> => {
  if (failure._tag === "Rejected") {
    const known = Exit.fail(failure.rejection).pipe(connectionFailureOf);

    return Option.isSome(known) ? known.pipe(connectionErrorKey, Option.some) : Option.none();
  }

  if (failure._tag === "Denied") {
    if (denialKindOf(failure) !== "none") {
      return Option.none();
    }

    const known = Exit.fail(failure.error).pipe(connectionFailureOf);

    return Option.isSome(known) ? known.pipe(connectionErrorKey, Option.some) : Option.none();
  }

  return Option.none();
};

const AssistantConnectMsg = UiSchema.TaggedEnum({
  ChangedAddress: { value: Schema.String },
  ChangedApiKey: { value: Schema.Redacted(Schema.String) },
  ChangedProvider: { provider: ProviderId },
  ChangedSandbox: { sandbox: Schema.Boolean },
  ClosedProvider: {},
  KeySealed: {
    address: Schema.NullOr(Schema.String),
    keyGeneration: Schema.Int,
    provider: ProviderId,
  },
  KeySealFailed: { message: Schema.String },
  OpenedProvider: {},
  SubmittedConnect: {},
});

const AssistantConnectEvents = UiSchema.TaggedEnum({
  KeySealed: {
    address: Schema.NullOr(Schema.String),
    keyGeneration: Schema.Int,
    provider: ProviderId,
  },
});

const AssistantSettingsMsg = UiSchema.TaggedEnum({
  ChangedModelName: { value: Schema.String },
  ChangedModelProvider: { provider: ProviderId },
  ChangedModelUse: { use: Use },
  ClickedClearModel: { use: Use },
  ClickedDisconnect: { provider: ProviderId },
  ClickedEditProvider: { provider: ProviderId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSuggestedModel: { modelName: Schema.String },
  ClosedModelProvider: {},
  ClosedModelUse: {},
  Failed: { error: AssistantError },
  KeySealed: {
    address: Schema.NullOr(Schema.String),
    keyGeneration: Schema.Int,
    provider: ProviderId,
  },
  OpenedModelProvider: {},
  OpenedModelUse: {},
  SubmittedChooseModel: {},
  Succeeded: { toastTitle: Schema.String },
});

const retryProvidersCmd = Command.make(
  "SettingsMore/RetryProviders",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AssistantUI.Providers.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const sealProviderKeyCmd = Command.make(
  "SettingsMore/SealProviderKey",
  {
    args: Schema.Struct({
      address: Schema.NullOr(Schema.String),
      apiKey: Schema.Redacted(Schema.String),
      locale: LocaleSchema,
      provider: ProviderId,
      workspaceId: Schema.String,
    }),
  },
  ({ address, apiKey, locale, provider, workspaceId }) => {
    const tr = createTranslator(locale);

    return Effect.gen(function* sealKey() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/assistant/provider-keys").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          ...(address === null ? {} : { address }),
          key: Redacted.value(apiKey),
          provider,
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const errorKey = Exit.fail({ _tag: "KeyRefused", answer: raw }).pipe(
          connectionFailureOf,
          connectionErrorKey,
        );

        return AssistantConnectMsg.KeySealFailed({
          message: tr.t(`Assistant.connections.errors.${errorKey}`),
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(SealedProviderKeySchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () =>
          AssistantConnectMsg.KeySealFailed({
            message: tr.t("Assistant.connections.errors.generic"),
          }),
        onSome: ({ keyGeneration }) =>
          AssistantConnectMsg.KeySealed({ address, keyGeneration, provider }),
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        AssistantConnectMsg.KeySealFailed({
          message: tr.t("Assistant.connections.errors.generic"),
        }),
      ),
    );
  },
);

// Secret-holding leaf so AssistantSettingsPage and its AssistantUI.Providers query hydrate on SSR.
const AssistantConnectForm = Html.component({
  events: AssistantConnectEvents,
  message: AssistantConnectMsg,
  model: Schema.Struct({
    address: Schema.String,
    apiKey: Schema.Redacted(Schema.String),
    provider: ProviderId,
    providerOpen: Schema.Boolean,
    sealError: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "AssistantConnectForm",
  props: Schema.Struct({
    busy: Schema.Boolean,
    connected: Schema.Array(SavedConnectionSchema),
    initialProvider: ProviderId,
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  restore: false,
}).make({
  init: ({ props }) => {
    const saved = props.connected.find((one) => one.provider === props.initialProvider) ?? null;
    const draft = connectionDraftOf(saved, props.initialProvider);

    return {
      address: draft.baseUrl,
      apiKey: Redacted.make(draft.apiKey),
      provider: draft.provider,
      providerOpen: false,
      sealError: null,
      submitting: false,
    };
  },
  update: {
    ChangedAddress: ($, { value }) => $.evolve({ address: value, sealError: null }),
    ChangedApiKey: ($, { value }) => $.evolve({ apiKey: value, sealError: null }),
    ChangedProvider: ($, { provider }) => {
      const saved = $.props.connected.find((one) => one.provider === provider) ?? null;
      const next =
        saved !== null
          ? connectionDraftOf(saved, provider)
          : providerChosen(
              {
                apiKey: Redacted.value($.model.apiKey),
                baseUrl: $.model.address,
                provider: $.model.provider,
              },
              provider,
            );

      return $.evolve({
        address: next.baseUrl,
        apiKey: Redacted.make(""),
        provider: next.provider,
        providerOpen: false,
        sealError: null,
      });
    },
    ChangedSandbox: ($, { sandbox }) => {
      const next = sandboxChosen(
        {
          apiKey: Redacted.value($.model.apiKey),
          baseUrl: $.model.address,
          provider: $.model.provider,
        },
        sandbox,
      );

      return $.evolve({ address: next.baseUrl, sealError: null });
    },
    ClosedProvider: ($) => $.evolve({ providerOpen: false }),
    KeySealed: ($, { address, keyGeneration, provider }) =>
      $.evolve({
        apiKey: Redacted.make(""),
        providerOpen: false,
        sealError: null,
        submitting: false,
      }).emit(AssistantConnectEvents.KeySealed({ address, keyGeneration, provider })),
    KeySealFailed: ($, { message }) => $.evolve({ sealError: message, submitting: false }),
    OpenedProvider: ($) => $.evolve({ providerOpen: true }),
    SubmittedConnect: ($) => {
      if ($.model.submitting || $.props.busy) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);
      const saved: SavedConnection | null =
        $.props.connected.find((one) => one.provider === $.model.provider) ?? null;
      const draft: ConnectionDraft = {
        apiKey: Redacted.value($.model.apiKey),
        baseUrl: $.model.address,
        provider: $.model.provider,
      };
      const needed = keyNeeded(draft, saved);

      if (draft.apiKey.trim() === "" && needed !== null) {
        return $.evolve({ sealError: tr.t("Assistant.connections.errors.keyRequired") });
      }

      const built = connectionRequestOf(draft);

      if (built._tag === "Refused") {
        return $.evolve({
          sealError: tr.t(`Assistant.connections.errors.${built.key}`),
        });
      }

      if (built.request.key === null) {
        return $.evolve({ sealError: tr.t("Assistant.connections.errors.keyRequired") });
      }

      const nextAddress = isOwnAddress(built.request.provider, built.request.address)
        ? null
        : built.request.address;

      return $.evolve({ sealError: null, submitting: true }).run(
        sealProviderKeyCmd.make({
          address: nextAddress,
          apiKey: Redacted.make(built.request.key),
          locale: $.props.locale,
          provider: built.request.provider,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const saved: SavedConnection | null =
      h.props.connected.find((one) => one.provider === model.provider) ?? null;
    const draft: ConnectionDraft = {
      apiKey: Redacted.value(model.apiKey),
      baseUrl: model.address,
      provider: model.provider,
    };
    const providerOptions = providerOrder.map((id) => ({
      label: providerDisplayName(tr, id),
      value: id,
    }));
    const busy = model.submitting || h.props.busy;
    const fixed = hasFixedAddress(model.provider);
    const sandbox = sandboxAddressOf(model.provider);
    const inSandbox = sandbox !== null && isSandboxAddress(model.provider, model.address);
    const needed = keyNeeded(draft, saved);
    const savable = isConnectionSavable(draft, saved) && Redacted.value(model.apiKey).trim() !== "";
    const keyHint =
      needed === "keyAgain"
        ? tr.t("Assistant.connections.keyAgain")
        : needed === null
          ? tr.t("Assistant.connections.apiKeySet")
          : tr.t("Assistant.connections.apiKeyHint");

    return h.div.class("flex flex-col gap-3").children(
      model.sealError !== null &&
        uiAlert(h, { description: model.sealError, variant: "destructive" }),
      uiSettingsCard(
        h,
        uiSettingsCardBody(
          h,
          h.form
            .on("submit", () => AssistantConnectMsg.SubmittedConnect(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "assistant-provider")
                    .class(labelClasses)
                    .children(tr.t("Assistant.providers.provider")),
                  uiSelect(h, {
                    ariaLabel: tr.t("Assistant.providers.provider"),
                    id: "assistant-provider",
                    items: providerOptions,
                    key: "assistant-connect-provider",
                    onChange: (value) =>
                      AssistantConnectMsg.ChangedProvider({
                        provider: Option.getOrElse(decodeProviderId(value), () => providerOrder[0]),
                      }),
                    onClose: () => AssistantConnectMsg.ClosedProvider(),
                    onOpen: () => AssistantConnectMsg.OpenedProvider(),
                    open: model.providerOpen,
                    size: "sm",
                    value: model.provider,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "assistant-api-key")
                    .class(labelClasses)
                    .children(tr.t("Assistant.connections.apiKey")),
                  uiInput(h, {
                    id: "assistant-api-key",
                    onUpdate: (value) =>
                      AssistantConnectMsg.ChangedApiKey({ value: Redacted.make(value) }),
                    placeholder: tr.t("Assistant.connections.apiKeyHint"),
                    required: needed !== null,
                    type: "password",
                    value: Redacted.value(model.apiKey),
                  }),
                  h.p.class("text-ui-xs text-ink-muted").children(keyHint),
                ),
              ),
              sandbox !== null
                ? h.div.class("flex flex-col gap-1.5").children(
                    h.span.class(labelClasses).children(tr.t("Assistant.connections.environment")),
                    h.div.class("flex flex-wrap gap-2").children(
                      uiButton(h, {
                        onPress: AssistantConnectMsg.ChangedSandbox({ sandbox: false }),
                        size: "xs",
                        variant: inSandbox ? "outline" : "brand",
                      }).children(tr.t("Assistant.connections.production")),
                      uiButton(h, {
                        onPress: AssistantConnectMsg.ChangedSandbox({ sandbox: true }),
                        size: "xs",
                        variant: inSandbox ? "brand" : "outline",
                      }).children(tr.t("Assistant.connections.sandbox")),
                    ),
                    h.p
                      .class("text-ui-xs text-ink-muted")
                      .children(
                        inSandbox
                          ? tr.t("Assistant.connections.sandboxHint")
                          : tr.t("Assistant.connections.productionHint"),
                      ),
                  )
                : !fixed &&
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "assistant-address")
                        .class(labelClasses)
                        .children(tr.t("Assistant.connections.baseUrl")),
                      uiInput(h, {
                        id: "assistant-address",
                        onUpdate: (value) => AssistantConnectMsg.ChangedAddress({ value }),
                        placeholder: typesItsAddress(model.provider)
                          ? "https://ai.example.com/v1"
                          : model.address,
                        required: typesItsAddress(model.provider),
                        type: "url",
                        value: model.address,
                      }),
                      h.p
                        .class("text-ui-xs text-ink-muted")
                        .children(
                          typesItsAddress(model.provider)
                            ? tr.t("Assistant.connections.baseUrlOtherHint")
                            : tr.t("Assistant.connections.baseUrlHint"),
                        ),
                    ),
              h.p.class("text-ui-xs text-ink-muted").children(tr.t("Assistant.connections.notice")),
              h.div.class("flex justify-end").children(
                uiButton(h, {
                  disabled: busy || !savable,
                  type: "submit",
                  variant: "brand",
                }).children(
                  busy
                    ? tr.t("Assistant.connections.saving")
                    : saved !== null
                      ? tr.t("Assistant.connections.save")
                      : tr.t("Assistant.connections.connect"),
                ),
              ),
            ),
        ),
      ),
    );
  },
});

export const AssistantSettingsPage = Html.component({
  message: AssistantSettingsMsg,
  model: Schema.Struct({
    connectFormRev: Schema.Int,
    editingProvider: Schema.NullOr(ProviderId),
    failure: Schema.NullOr(AssistantError),
    formError: Schema.NullOr(Schema.String),
    modelName: Schema.String,
    modelProvider: ProviderId,
    modelProviderOpen: Schema.Boolean,
    modelUse: Use,
    modelUseOpen: Schema.Boolean,
    pendingAction: Schema.NullOr(PendingAssistantActionSchema),
    submitting: Schema.Boolean,
  }),
  name: "AssistantSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    providers: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AssistantUI.Providers,
    },
  },
  restore: (model) => ({
    ...model,
    modelProviderOpen: false,
    modelUseOpen: false,
    submitting: false,
  }),
}).make({
  init: () => ({
    connectFormRev: 0,
    editingProvider: null,
    failure: null,
    formError: null,
    modelName: "",
    modelProvider: providerOrder[0],
    modelProviderOpen: false,
    modelUse: capabilityOrder[0] ?? ("text" as const),
    modelUseOpen: false,
    pendingAction: null,
    submitting: false,
  }),
  update: {
    ChangedModelName: ($, { value }) =>
      $.evolve({ failure: null, formError: null, modelName: value }),
    ChangedModelProvider: ($, { provider }) =>
      $.evolve({
        failure: null,
        formError: null,
        modelProvider: provider,
        modelProviderOpen: false,
      }),
    ChangedModelUse: ($, { use }) =>
      $.evolve({
        failure: null,
        formError: null,
        modelProviderOpen: false,
        modelUse: use,
        modelUseOpen: false,
      }),
    ClickedClearModel: ($, { use }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        formError: null,
        pendingAction: { _tag: "ClearModel" as const, use },
        submitting: true,
      }).run(
        AssistantUI.ClearModel.make({
          input: { use, workspaceId: WorkspaceId.make($.props.workspaceId) },
        }).pipe(
          Command.match({
            onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
            onSuccess: () =>
              AssistantSettingsMsg.Succeeded({
                toastTitle: tr.t("Assistant.models.unsetServer", {
                  use: tr.t(`Assistant.models.uses.${use}`),
                }),
              }),
          }),
        ),
      );
    },
    ClickedDisconnect: ($, { provider }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        formError: null,
        pendingAction: { _tag: "Disconnect" as const, provider },
        submitting: true,
      }).run(
        AssistantUI.DisconnectProvider.make({
          input: { provider, workspaceId: WorkspaceId.make($.props.workspaceId) },
        }).pipe(
          Command.match({
            onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
            onSuccess: () =>
              AssistantSettingsMsg.Succeeded({
                toastTitle: tr.t("Assistant.connections.removed", {
                  name: providerDisplayName(tr, provider),
                }),
              }),
          }),
        ),
      );
    },
    ClickedEditProvider: ($, { provider }) =>
      $.evolve({
        connectFormRev: $.model.connectFormRev + 1,
        editingProvider: provider,
        failure: null,
        formError: null,
      }),
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.pendingAction;

      if ($.model.submitting || action === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);
      const workspaceId = WorkspaceId.make($.props.workspaceId);

      switch (action._tag) {
        case "Connect":
          return $.evolve({ failure: null, submitting: true }).run(
            AssistantUI.ConnectProvider.make({
              commandId,
              input: {
                address: action.address,
                keyGeneration: action.keyGeneration,
                provider: action.provider,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
                onSuccess: () =>
                  AssistantSettingsMsg.Succeeded({
                    toastTitle: tr.t("Assistant.connections.saved", {
                      name: providerDisplayName(tr, action.provider),
                    }),
                  }),
              }),
            ),
          );

        case "Disconnect":
          return $.evolve({ failure: null, submitting: true }).run(
            AssistantUI.DisconnectProvider.make({
              commandId,
              input: { provider: action.provider, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
                onSuccess: () =>
                  AssistantSettingsMsg.Succeeded({
                    toastTitle: tr.t("Assistant.connections.removed", {
                      name: providerDisplayName(tr, action.provider),
                    }),
                  }),
              }),
            ),
          );

        case "ChooseModel":
          return $.evolve({ failure: null, submitting: true }).run(
            AssistantUI.ChooseModel.make({
              commandId,
              input: {
                model: action.model,
                provider: action.provider,
                use: action.use,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
                onSuccess: () =>
                  AssistantSettingsMsg.Succeeded({
                    toastTitle:
                      action.model === null
                        ? tr.t("Assistant.models.savedProvider", {
                            provider: providerDisplayName(tr, action.provider),
                            use: tr.t(`Assistant.models.uses.${action.use}`),
                          })
                        : tr.t("Assistant.models.saved", {
                            model: action.model,
                            provider: providerDisplayName(tr, action.provider),
                            use: tr.t(`Assistant.models.uses.${action.use}`),
                          }),
                  }),
              }),
            ),
          );

        case "ClearModel":
          return $.evolve({ failure: null, submitting: true }).run(
            AssistantUI.ClearModel.make({
              commandId,
              input: { use: action.use, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
                onSuccess: () =>
                  AssistantSettingsMsg.Succeeded({
                    toastTitle: tr.t("Assistant.models.unsetServer", {
                      use: tr.t(`Assistant.models.uses.${action.use}`),
                    }),
                  }),
              }),
            ),
          );
      }
    },
    ClickedRetryRead: ($) =>
      $.run(retryProvidersCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedSuggestedModel: ($, { modelName }) =>
      $.evolve({ failure: null, formError: null, modelName }),
    ClosedModelProvider: ($) => $.evolve({ modelProviderOpen: false }),
    ClosedModelUse: ($) => $.evolve({ modelUseOpen: false }),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    KeySealed: ($, { address, keyGeneration, provider }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        formError: null,
        pendingAction: { _tag: "Connect" as const, address, keyGeneration, provider },
        submitting: true,
      }).run(
        AssistantUI.ConnectProvider.make({
          input: {
            address,
            keyGeneration,
            provider,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
            onSuccess: () =>
              AssistantSettingsMsg.Succeeded({
                toastTitle: tr.t("Assistant.connections.saved", {
                  name: providerDisplayName(tr, provider),
                }),
              }),
          }),
        ),
      );
    },
    OpenedModelProvider: ($) => $.evolve({ modelProviderOpen: true, modelUseOpen: false }),
    OpenedModelUse: ($) => $.evolve({ modelProviderOpen: false, modelUseOpen: true }),
    SubmittedChooseModel: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const use = $.model.modelUse;
      const provider = $.model.modelProvider;
      const tr = createTranslator($.props.locale);
      const parsedModel = takesModel(use)
        ? decodeModelName($.model.modelName.trim())
        : Option.some(null);

      if (Option.isNone(parsedModel)) {
        return $.evolve({
          formError: tr.t("Assistant.models.errors.generic", {
            use: tr.t(`Assistant.models.uses.${use}`),
          }),
        });
      }

      const modelValue = parsedModel.value;

      return $.evolve({
        failure: null,
        formError: null,
        pendingAction: { _tag: "ChooseModel" as const, model: modelValue, provider, use },
        submitting: true,
      }).run(
        AssistantUI.ChooseModel.make({
          input: {
            model: modelValue,
            provider,
            use,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
            onSuccess: () =>
              AssistantSettingsMsg.Succeeded({
                toastTitle:
                  modelValue === null
                    ? tr.t("Assistant.models.savedProvider", {
                        provider: providerDisplayName(tr, provider),
                        use: tr.t(`Assistant.models.uses.${use}`),
                      })
                    : tr.t("Assistant.models.saved", {
                        model: modelValue,
                        provider: providerDisplayName(tr, provider),
                        use: tr.t(`Assistant.models.uses.${use}`),
                      }),
              }),
          }),
        ),
      );
    },
    Succeeded: ($, { toastTitle }) =>
      $.evolve({
        editingProvider: null,
        failure: null,
        formError: null,
        modelName: "",
        pendingAction: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: "assistant-settings-updated",
          title: toastTitle,
          type: "success",
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const useOptions = capabilityOrder.map((u) => ({
      label: tr.t(`Assistant.models.uses.${u}`),
      value: u,
    }));
    const savedConnections: readonly SavedConnection[] = Option.match(
      AsyncResult.value(h.queries.providers),
      {
        onNone: () => [],
        onSome: (snap) =>
          Option.match(snap.state, {
            onNone: () => [],
            onSome: (s) => connectionsOf(s.connections),
          }),
      },
    );
    const connectedIds = savedConnections.map((one) => one.provider);
    const remaining = connectable(connectedIds);
    const initialProvider =
      model.editingProvider ?? remaining[0] ?? connectedIds[0] ?? providerOrder[0];
    const mappedErrorKey =
      model.failure === null ? Option.none() : connectionCommandErrorKey(model.failure);

    return uiSettingsPage(
      h,
      model.formError !== null &&
        uiAlert(h, { description: model.formError, variant: "destructive" }),
      Option.isSome(mappedErrorKey)
        ? uiAlert(h, {
            description: tr.t(`Assistant.connections.errors.${mappedErrorKey.value}`),
            variant: "destructive",
          })
        : model.failure !== null &&
            commandFailureAlert(h, model.failure, {
              locale: h.props.locale,
              onRetry: (commandId) => AssistantSettingsMsg.ClickedRetryCommand({ commandId }),
              tr,
              workspaceId: h.props.workspaceId,
            }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.assistant") }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("Assistant.connections.description"),
          title: tr.t("Assistant.connections.title"),
        },
        AssistantConnectForm(h, {
          key: `assistant-connect-${h.props.workspaceId}-${model.connectFormRev}-${AsyncResult.isSuccess(h.queries.providers) ? "ready" : "init"}`,
          onEmit: (event) =>
            event._tag === "KeySealed"
              ? AssistantSettingsMsg.KeySealed({
                  address: event.address,
                  keyGeneration: event.keyGeneration,
                  provider: event.provider,
                })
              : undefined,
          props: {
            busy: model.submitting,
            connected: savedConnections,
            initialProvider,
            locale: h.props.locale,
            workspaceId: h.props.workspaceId,
          },
        }),
        Option.match(AsyncResult.value(h.queries.providers), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.providers)
              ? readFailureAlert(h, readFailureOf(h.queries.providers), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: AssistantSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: () =>
            savedConnections.length === 0
              ? uiEmptyState(h, {
                  headingLevel: 4,
                  illustration: emptyAssistantIllustration(h),
                  title: tr.t("Assistant.connections.none"),
                })
              : uiSettingsCard(
                  h,
                  ...savedConnections.map((connection) => {
                    const addressNote = isSandboxAddress(connection.provider, connection.baseUrl)
                      ? tr.t("Assistant.connections.atSandbox")
                      : isOwnAddress(connection.provider, connection.baseUrl)
                        ? tr.t("Assistant.connections.ownAddress")
                        : tr.t("Assistant.connections.at", {
                            host: hostOfAddress(connection.baseUrl),
                          });

                    return h.div
                      .key(connection.provider)
                      .class(
                        "flex min-h-15 flex-wrap items-center justify-between gap-2 px-4 py-3 text-ui",
                      )
                      .children(
                        h.div
                          .class("flex min-w-0 flex-1 flex-col")
                          .children(
                            h.div
                              .class("flex flex-wrap items-center gap-2")
                              .children(
                                h.span
                                  .class("font-medium text-foreground")
                                  .children(providerDisplayName(tr, connection.provider)),
                                uiBadge(h, tr.t("Assistant.connections.keySaved"), "secondary"),
                              ),
                            h.span
                              .class("truncate text-ui-xs text-ink-tertiary")
                              .children(addressNote),
                          ),
                        h.div.class("flex shrink-0 items-center gap-1.5").children(
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: AssistantSettingsMsg.ClickedEditProvider({
                              provider: connection.provider,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(tr.t("Assistant.providers.edit")),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: AssistantSettingsMsg.ClickedDisconnect({
                              provider: connection.provider,
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children(tr.t("Assistant.connections.remove")),
                        ),
                      );
                  }),
                ),
        }),
      ),
      Option.match(AsyncResult.value(h.queries.providers), {
        onNone: () => null,
        onSome: (snap) => {
          const choices = Option.match(snap.state, {
            onNone: () =>
              [] as readonly (readonly [
                string,
                { readonly model: string; readonly provider: string },
              ])[],
            onSome: (s) => Object.entries(s.choices),
          });
          const offering = connectedIds.filter((id) => offers(id, model.modelUse));
          const activeProvider = offering.includes(model.modelProvider)
            ? model.modelProvider
            : (offering[0] ?? connectedIds[0] ?? providerOrder[0]);
          const needsModel = takesModel(model.modelUse);
          const suggestions = needsModel ? modelsFor(activeProvider, model.modelUse) : [];

          return uiSettingsGroup(
            h,
            {
              description: tr.t("Assistant.models.description"),
              title: tr.t("Assistant.models.title"),
            },
            connectedIds.length > 0 &&
              uiSettingsCard(
                h,
                uiSettingsCardBody(
                  h,
                  h.form
                    .on("submit", () => AssistantSettingsMsg.SubmittedChooseModel(), {
                      preventDefault: true,
                    })
                    .class("flex flex-col gap-3")
                    .children(
                      h.div.class("flex flex-wrap items-end gap-2.5").children(
                        h.div.class("flex w-36 flex-col gap-1").children(
                          h.label
                            .attr("for", "assistant-model-use")
                            .class(labelClasses)
                            .children(tr.t("Assistant.models.title")),
                          uiSelect(h, {
                            ariaLabel: tr.t("Assistant.models.title"),
                            id: "assistant-model-use",
                            items: useOptions,
                            key: "assistant-model-use",
                            onChange: (value) =>
                              AssistantSettingsMsg.ChangedModelUse({
                                use: Option.getOrElse(decodeUse(value), () => "text" as const),
                              }),
                            onClose: () => AssistantSettingsMsg.ClosedModelUse(),
                            onOpen: () => AssistantSettingsMsg.OpenedModelUse(),
                            open: model.modelUseOpen,
                            size: "sm",
                            value: model.modelUse,
                          }),
                        ),
                        h.div.class("flex w-44 flex-col gap-1").children(
                          h.label
                            .attr("for", "assistant-model-provider")
                            .class(labelClasses)
                            .children(tr.t("Assistant.providers.provider")),
                          uiSelect(h, {
                            ariaLabel: tr.t("Assistant.providers.provider"),
                            disabled: offering.length === 0,
                            id: "assistant-model-provider",
                            items: (offering.length > 0 ? offering : connectedIds).map((id) => ({
                              label: providerDisplayName(tr, id),
                              value: id,
                            })),
                            key: "assistant-model-provider",
                            onChange: (value) =>
                              AssistantSettingsMsg.ChangedModelProvider({
                                provider: Option.getOrElse(
                                  decodeProviderId(value),
                                  () => offering[0] ?? providerOrder[0],
                                ),
                              }),
                            onClose: () => AssistantSettingsMsg.ClosedModelProvider(),
                            onOpen: () => AssistantSettingsMsg.OpenedModelProvider(),
                            open: model.modelProviderOpen,
                            size: "sm",
                            value: activeProvider,
                          }),
                        ),
                        needsModel &&
                          h.div.class("flex min-w-44 flex-1 flex-col gap-1").children(
                            h.label
                              .attr("for", "assistant-model-name")
                              .class(labelClasses)
                              .children(
                                tr.t("Assistant.models.modelName", {
                                  use: tr.t(`Assistant.models.uses.${model.modelUse}`),
                                }),
                              ),
                            uiInput(h, {
                              id: "assistant-model-name",
                              onUpdate: (value) => AssistantSettingsMsg.ChangedModelName({ value }),
                              placeholder: suggestions[0] ?? "model-name",
                              required: true,
                              type: "text",
                              value: model.modelName,
                            }),
                          ),
                        uiButton(h, {
                          disabled:
                            model.submitting ||
                            offering.length === 0 ||
                            (needsModel && model.modelName.trim() === ""),
                          type: "submit",
                          variant: "brand",
                        }).children(tr.t("Assistant.connections.save")),
                      ),
                      h.p.class("text-ui-xs text-ink-muted").children(
                        offering.length === 0
                          ? tr.t("Assistant.models.noProvider", {
                              hint: tr.t(`Assistant.models.hints.${model.modelUse}`),
                            })
                          : tr.t(`Assistant.models.hints.${model.modelUse}`),
                      ),
                      suggestions.length > 0 &&
                        h.div.class("flex flex-wrap gap-1.5").children(
                          ...suggestions.map((suggestedModel) =>
                            uiButton(h, {
                              onPress: AssistantSettingsMsg.ClickedSuggestedModel({
                                modelName: suggestedModel,
                              }),
                              size: "xs",
                              variant: model.modelName === suggestedModel ? "brand" : "outline",
                            })
                              .key(suggestedModel)
                              .children(suggestedModel),
                          ),
                        ),
                    ),
                ),
              ),
            choices.length > 0 &&
              uiSettingsCard(
                h,
                ...choices.map(([useKey, choice]) => {
                  const parsedUse = decodeUse(useKey);
                  const parsedProvider = decodeProviderId(choice.provider);
                  const providerText = Option.isSome(parsedProvider)
                    ? providerDisplayName(tr, parsedProvider.value)
                    : choice.provider;

                  return h.div
                    .key(useKey)
                    .class(
                      "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                    )
                    .children(
                      h.div
                        .class("flex min-w-0 flex-1 flex-col gap-0.5")
                        .children(
                          h.span
                            .class("font-medium text-foreground")
                            .children(
                              Option.isSome(parsedUse)
                                ? tr.t(`Assistant.models.uses.${parsedUse.value}`)
                                : useKey,
                            ),
                          h.span
                            .class("truncate font-mono text-ui-xs text-ink-tertiary")
                            .children(
                              choice.model === ""
                                ? providerText
                                : `${providerText} · ${choice.model}`,
                            ),
                        ),
                      Option.isSome(parsedUse) &&
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: AssistantSettingsMsg.ClickedClearModel({
                            use: parsedUse.value,
                          }),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("Assistant.models.server")),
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
// 13. Agent Settings & Skills (/settings/agent*) — PersonalSkills + WorkspaceSkills
// ---------------------------------------------------------------------------

const AgentSkillError = Schema.Union([
  AgentUI.CreateSkill.error,
  AgentUI.EditSkill.error,
  AgentUI.DeleteSkill.error,
]);

const AgentSettingsMsg = UiSchema.TaggedEnum({
  AllocatedSkillId: { skillId: Schema.String },
  ChangedInstructions: { value: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedScope: { scope: Schema.Literals(["personal", "workspace"]) },
  ClickedCancelEdit: {},
  ClosedScope: {},
  ClickedDelete: { skillId: SkillId },
  ClickedEdit: { skillId: SkillId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: AgentSkillError },
  OpenedScope: {},
  Submitted: {},
  Succeeded: { toastKey: Schema.Literals(["created", "deleted", "saved"]) },
});

const retrySkillsCmd = Command.make(
  "SettingsMore/RetrySkills",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) =>
    Effect.all(
      [
        AgentUI.PersonalSkills.invalidate({ key: DeskId.make(deskOf(workspaceId, userId)) }),
        AgentUI.WorkspaceSkills.invalidate({ key: WorkspaceId.make(workspaceId) }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

const firstSkillProblemMessage = (
  tr: ReturnType<typeof createTranslator>,
  draft: {
    readonly instructions: string;
    readonly name: string;
    readonly scope: "personal" | "workspace";
  },
): string | null => {
  const problems = skillProblemsOf(draft);

  if (problems.name === "empty") {
    return tr.t("AgentSkills.form.nameEmpty");
  }

  if (problems.name === "tooLong") {
    return tr.t("AgentSkills.form.nameTooLong", { max: maxSkillName });
  }

  if (problems.instructions === "empty") {
    return tr.t("AgentSkills.form.instructionsEmpty");
  }

  if (problems.instructions === "tooLong") {
    return tr.t("AgentSkills.form.instructionsTooLong", { max: maxInstructions });
  }

  return null;
};

export const AgentSettingsPage = Html.component({
  message: AgentSettingsMsg,
  model: Schema.Struct({
    editingSkillId: Schema.NullOr(SkillId),
    failure: Schema.NullOr(AgentSkillError),
    instructions: Schema.String,
    lastAction: Schema.NullOr(Schema.Literals(["create", "delete", "edit"])),
    lastSkillId: Schema.NullOr(SkillId),
    name: Schema.String,
    scope: Schema.Literals(["personal", "workspace"]),
    /** The scope's select list is open. */
    scopeOpen: Schema.Boolean,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "AgentSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    personal: {
      args: ({ props }) => ({ key: DeskId.make(deskOf(props.workspaceId, props.userId)) }),
      query: AgentUI.PersonalSkills,
    },
    workspace: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AgentUI.WorkspaceSkills,
    },
  },
}).make({
  init: () => ({
    editingSkillId: null,
    failure: null,
    instructions: emptySkillDraft.instructions,
    lastAction: null,
    lastSkillId: null,
    name: emptySkillDraft.name,
    scope: emptySkillDraft.scope,
    scopeOpen: false,
    submitting: false,
    validationError: null,
  }),
  update: {
    AllocatedSkillId: ($, { skillId }) => {
      const tr = createTranslator($.props.locale);
      const name = decodeSkillName($.model.name.trim());
      const instructions = decodeInstructions($.model.instructions);

      if (Option.isNone(name) || Option.isNone(instructions)) {
        return $.evolve({
          submitting: false,
          validationError:
            firstSkillProblemMessage(tr, $.model) ?? tr.t("AgentSkills.errors.unexpected"),
        });
      }

      const id = SkillId.make(skillId);

      return $.evolve({ lastAction: "create", lastSkillId: id, submitting: true }).run(
        AgentUI.CreateSkill.make({
          input: {
            instructions: instructions.value,
            name: name.value,
            scope: $.model.scope,
            skillId: id,
            userId: UserId.make($.props.userId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => AgentSettingsMsg.Failed({ error }),
            onSuccess: () => AgentSettingsMsg.Succeeded({ toastKey: "created" }),
          }),
        ),
      );
    },
    ChangedInstructions: ($, { value }) => $.evolve({ instructions: value, validationError: null }),
    ChangedName: ($, { value }) => $.evolve({ name: value, validationError: null }),
    ChangedScope: ($, { scope }) => $.evolve({ scope, scopeOpen: false }),
    ClosedScope: ($) => $.evolve({ scopeOpen: false }),
    OpenedScope: ($) => $.evolve({ scopeOpen: true }),
    ClickedCancelEdit: ($) =>
      $.evolve({
        editingSkillId: null,
        instructions: emptySkillDraft.instructions,
        name: emptySkillDraft.name,
        scope: emptySkillDraft.scope,
        validationError: null,
      }),
    ClickedDelete: ($, { skillId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            lastAction: "delete",
            lastSkillId: skillId,
            submitting: true,
          }).run(
            AgentUI.DeleteSkill.make({
              input: {
                skillId,
                userId: UserId.make($.props.userId),
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (error) => AgentSettingsMsg.Failed({ error }),
                onSuccess: () => AgentSettingsMsg.Succeeded({ toastKey: "deleted" }),
              }),
            ),
          ),
    ClickedEdit: ($, { skillId }) => {
      const personal = Option.match(AsyncResult.value($.queries.personal), {
        onNone: () => null,
        onSome: (snap) => Option.getOrNull(snap.state),
      });
      const workspace = Option.match(AsyncResult.value($.queries.workspace), {
        onNone: () => null,
        onSome: (snap) => Option.getOrNull(snap.state),
      });
      const found = usableSkillsOf(personal, workspace).find((one) => one.skillId === skillId);

      if (found === undefined) {
        return $.model;
      }

      const draft = skillDraftOf(found);

      return $.evolve({
        editingSkillId: found.skillId,
        failure: null,
        instructions: draft.instructions,
        name: draft.name,
        scope: draft.scope,
        validationError: null,
      });
    },
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.lastSkillId === null || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "delete") {
        return $.evolve({ failure: null, submitting: true }).run(
          AgentUI.DeleteSkill.make({
            commandId,
            input: {
              skillId: $.model.lastSkillId,
              userId: UserId.make($.props.userId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (error) => AgentSettingsMsg.Failed({ error }),
              onSuccess: () => AgentSettingsMsg.Succeeded({ toastKey: "deleted" }),
            }),
          ),
        );
      }

      const name = decodeSkillName($.model.name.trim());
      const instructions = decodeInstructions($.model.instructions);

      if (Option.isNone(name) || Option.isNone(instructions)) {
        return $.model;
      }

      if ($.model.lastAction === "edit") {
        return $.evolve({ failure: null, submitting: true }).run(
          AgentUI.EditSkill.make({
            commandId,
            input: {
              instructions: instructions.value,
              name: name.value,
              skillId: $.model.lastSkillId,
              userId: UserId.make($.props.userId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (error) => AgentSettingsMsg.Failed({ error }),
              onSuccess: () => AgentSettingsMsg.Succeeded({ toastKey: "saved" }),
            }),
          ),
        );
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AgentUI.CreateSkill.make({
          commandId,
          input: {
            instructions: instructions.value,
            name: name.value,
            scope: $.model.scope,
            skillId: $.model.lastSkillId,
            userId: UserId.make($.props.userId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => AgentSettingsMsg.Failed({ error }),
            onSuccess: () => AgentSettingsMsg.Succeeded({ toastKey: "created" }),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(
        retrySkillsCmd
          .make({ userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      if (!isSkillSavable($.model)) {
        return $.evolve({
          validationError:
            firstSkillProblemMessage(tr, $.model) ?? tr.t("AgentSkills.errors.unexpected"),
        });
      }

      if ($.model.editingSkillId !== null) {
        const name = decodeSkillName($.model.name.trim());
        const instructions = decodeInstructions($.model.instructions);

        if (Option.isNone(name) || Option.isNone(instructions)) {
          return $.evolve({
            validationError:
              firstSkillProblemMessage(tr, $.model) ?? tr.t("AgentSkills.errors.unexpected"),
          });
        }

        const skillId = $.model.editingSkillId;

        return $.evolve({
          failure: null,
          lastAction: "edit",
          lastSkillId: skillId,
          submitting: true,
          validationError: null,
        }).run(
          AgentUI.EditSkill.make({
            input: {
              instructions: instructions.value,
              name: name.value,
              skillId,
              userId: UserId.make($.props.userId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (error) => AgentSettingsMsg.Failed({ error }),
              onSuccess: () => AgentSettingsMsg.Succeeded({ toastKey: "saved" }),
            }),
          ),
        );
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "skl" }).pipe(
          Command.map((skillId) => AgentSettingsMsg.AllocatedSkillId({ skillId })),
        ),
      );
    },
    Succeeded: ($, { toastKey }) =>
      $.evolve({
        editingSkillId: null,
        failure: null,
        instructions: emptySkillDraft.instructions,
        lastAction: null,
        lastSkillId: null,
        name: emptySkillDraft.name,
        scope: emptySkillDraft.scope,
        submitting: false,
        validationError: null,
      }).run(
        ShowToastCommand.make({
          id: `agent-skill-${toastKey}`,
          title: createTranslator($.props.locale).t(`AgentSkills.${toastKey}`),
          type: "success",
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const personal = Option.match(AsyncResult.value(h.queries.personal), {
      onNone: () => null,
      onSome: (snap) => Option.getOrNull(snap.state),
    });
    const workspace = Option.match(AsyncResult.value(h.queries.workspace), {
      onNone: () => null,
      onSome: (snap) => Option.getOrNull(snap.state),
    });
    const skills = usableSkillsOf(personal, workspace);
    const problems = skillProblemsOf(model);
    const savable = isSkillSavable(model);

    return uiSettingsPage(
      h,
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => AgentSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { heading: "page", title: tr.t("WorkspaceShell.pages.agentSettings") },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AgentSettingsMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "agent-skill-name")
                      .class(labelClasses)
                      .children(tr.t("AgentSkills.form.name")),
                    uiInput(h, {
                      id: "agent-skill-name",
                      onUpdate: (value) => AgentSettingsMsg.ChangedName({ value }),
                      placeholder: tr.t("AgentSkills.form.name"),
                      required: true,
                      type: "text",
                      value: model.name,
                    }),
                    h.p
                      .class(
                        problems.name === "tooLong"
                          ? "text-ui-xs text-destructive-text"
                          : "text-ui-xs text-ink-muted",
                      )
                      .children(
                        problems.name === "tooLong"
                          ? tr.t("AgentSkills.form.nameTooLong", { max: maxSkillName })
                          : tr.t("AgentSkills.form.nameHint", { max: maxSkillName }),
                      ),
                  ),
                  h.div.class("flex flex-col gap-1").children(
                    h.span.class(labelClasses).children(tr.t("AgentSkills.form.scope")),
                    uiSelect(h, {
                      ariaLabel: tr.t("AgentSkills.form.scope"),
                      disabled: model.editingSkillId !== null,
                      items: [
                        { label: tr.t("AgentSkills.form.personal"), value: "personal" },
                        { label: tr.t("AgentSkills.form.workspace"), value: "workspace" },
                      ],
                      key: "agent-skill-scope",
                      onChange: (value) =>
                        AgentSettingsMsg.ChangedScope({
                          scope: value === "workspace" ? "workspace" : "personal",
                        }),
                      onClose: () => AgentSettingsMsg.ClosedScope(),
                      onOpen: () => AgentSettingsMsg.OpenedScope(),
                      open: model.scopeOpen,
                      size: "sm",
                      value: model.scope,
                      width: "fit",
                    }),
                    h.p
                      .class("text-ui-xs text-ink-muted")
                      .children(
                        model.scope === "workspace"
                          ? tr.t("AgentSkills.form.workspaceHint")
                          : tr.t("AgentSkills.form.personalHint"),
                      ),
                  ),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.div.class("flex items-center justify-between").children(
                    h.label
                      .attr("for", "agent-skill-instructions")
                      .class(labelClasses)
                      .children(tr.t("AgentSkills.form.instructions")),
                    h.span
                      .class(
                        problems.instructions === "tooLong"
                          ? "text-ui-xs text-destructive-text"
                          : "text-ui-xs text-ink-muted",
                      )
                      .children(
                        tr.t("AgentSkills.form.instructionsCount", {
                          count: model.instructions.length,
                          max: maxInstructions,
                        }),
                      ),
                  ),
                  uiTextarea(h, {
                    id: "agent-skill-instructions",
                    onUpdate: (value) => AgentSettingsMsg.ChangedInstructions({ value }),
                    placeholder: tr.t("AgentSkills.form.instructionsHint"),
                    required: true,
                    rows: 3,
                    value: model.instructions,
                  }),
                ),
                h.div.class("flex justify-end gap-2").children(
                  model.editingSkillId !== null &&
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: AgentSettingsMsg.ClickedCancelEdit(),
                      variant: "outline",
                    }).children(tr.t("AgentSkills.form.cancel")),
                  uiButton(h, {
                    disabled: model.submitting || !savable,
                    type: "submit",
                    variant: "brand",
                  }).children(tr.t("AgentSkills.form.save")),
                ),
              ),
          ),
        ),
        skills.length === 0
          ? uiEmptyState(h, {
              description: tr.t("AgentSkills.empty"),
              headingLevel: 3,
              illustration: emptyAssistantIllustration(h),
              title: tr.t("AgentSkills.emptyTitle"),
            })
          : uiSettingsCard(
              h,
              ...skills.map((skill) =>
                h.div
                  .key(skill.skillId)
                  .class("flex min-h-15 items-center justify-between gap-2 px-4 py-3 text-ui")
                  .children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-medium text-foreground").children(skill.name),
                        uiBadge(h, tr.t("AgentSkills.scope", { scope: skill.scope }), "secondary"),
                      ),
                    h.div.class("flex items-center gap-1").children(
                      uiButton(h, {
                        ariaLabel: tr.t("Assistant.providers.edit"),
                        disabled: model.submitting,
                        onPress: AgentSettingsMsg.ClickedEdit({ skillId: skill.skillId }),
                        size: "icon-sm",
                        variant: "ghost",
                      }).children(icon(h, Pencil, "size-3.5")),
                      uiButton(h, {
                        ariaLabel: tr.t("AgentSkills.menu.delete"),
                        disabled: model.submitting,
                        onPress: AgentSettingsMsg.ClickedDelete({ skillId: skill.skillId }),
                        size: "icon-sm",
                        variant: "ghost",
                      }).children(icon(h, Trash2, "size-3.5")),
                    ),
                  ),
              ),
            ),
      ),
    );
  },
});
