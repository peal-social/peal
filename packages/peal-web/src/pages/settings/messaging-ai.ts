import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2 } from "lucide";
import { DeskId } from "peal-domain-agent/Desk.id";
import { Instructions, SkillId, SkillName } from "peal-domain-agent/Skill/Skill";
import { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { messagesAllowed, Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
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
  uiNativeSelect,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSkeleton,
  uiSwitch,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { deskOf } from "#agent/ids.ts";
import { usableSkillsOf } from "#agent/skills.ts";
import { AgentUI, AssistantUI, InboxUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { channelsOf } from "#channels/accounts.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const decodeProviderId = Schema.decodeUnknownOption(ProviderId);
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

    return h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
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
                h.p.class("mt-0.5 text-xs text-muted-foreground").children(description),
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
                  description: tr.t("InboxMessages.settings.none"),
                  title: tr.t("InboxMessages.settings.title"),
                })
              : uiListFrame(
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
          ? h.p
              .class("text-xs text-muted-foreground")
              .children(tr.t("InboxMessages.settings.noApplications"))
          : uiListFrame(
              h,
              ...apps.map((clientId) =>
                h.div
                  .key(clientId)
                  .class("flex items-center justify-between gap-2 px-4 py-2.5 text-sm")
                  .children(
                    h.span.class("font-mono text-xs text-foreground").children(clientId),
                    uiButton(h, {
                      disabled: model.appPending,
                      onPress: MessagesSettingsMsg.ClickedDisallowApp({ clientId }),
                      size: "xs",
                      variant: "ghost",
                    }).children(tr.t("InboxMessages.settings.revoke")),
                  ),
              ),
            ),
        h.form
          .on("submit", () => MessagesSettingsMsg.SubmittedAllowApp(), { preventDefault: true })
          .class("mt-3 flex flex-wrap items-end gap-2")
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
              size: "sm",
              type: "submit",
            }).children(tr.t("InboxMessages.settings.allow")),
          ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 5. Assistant Settings (/settings/assistant) — AssistantUI.Providers + Disconnect
// ---------------------------------------------------------------------------

const AssistantSettingsMsg = UiSchema.TaggedEnum({
  ClickedDisconnect: { provider: ProviderId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: AssistantUI.DisconnectProvider.error },
  Succeeded: {},
});

const retryProvidersCmd = Command.make(
  "SettingsMore/RetryProviders",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AssistantUI.Providers.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const AssistantSettingsPage = Html.component({
  message: AssistantSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(AssistantUI.DisconnectProvider.error),
    lastProvider: Schema.NullOr(ProviderId),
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
}).make({
  init: () => ({ failure: null, lastProvider: null, submitting: false }),
  update: {
    ClickedDisconnect: ($, { provider }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastProvider: provider, submitting: true }).run(
            AssistantUI.DisconnectProvider.make({
              input: { provider, workspaceId: WorkspaceId.make($.props.workspaceId) },
            }).pipe(
              Command.match({
                onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
                onSuccess: () => AssistantSettingsMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.lastProvider === null
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            AssistantUI.DisconnectProvider.make({
              commandId,
              input: {
                provider: $.model.lastProvider,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (error) => AssistantSettingsMsg.Failed({ error }),
                onSuccess: () => AssistantSettingsMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryProvidersCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Succeeded: ($) =>
      $.evolve({ failure: null, lastProvider: null, submitting: false }).run(
        ShowToastCommand.make({
          id: "assistant-provider-disconnected",
          title: "Provider disconnected.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => AssistantSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.assistant") },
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
          onSome: (snap) => {
            const entries = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => Object.entries(s.connections),
            });

            return entries.length === 0
              ? uiEmptyState(h, {
                  description: "Using the server's default assistant models.",
                  title: "No custom AI providers connected",
                })
              : uiListFrame(
                  h,
                  ...entries.map(([provider, info]) => {
                    const parsed = decodeProviderId(provider);

                    return h.div
                      .key(provider)
                      .class("flex items-center justify-between gap-2 px-4 py-3 text-sm")
                      .children(
                        h.div
                          .class("flex flex-col")
                          .children(
                            h.span.class("font-medium text-foreground").children(provider),
                            h.span
                              .class("font-mono text-xs text-muted-foreground")
                              .children(info.address),
                          ),
                        Option.isSome(parsed) &&
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: AssistantSettingsMsg.ClickedDisconnect({
                              provider: parsed.value,
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children("Disconnect"),
                      );
                  }),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 13. Agent Settings & Skills (/settings/agent*) — PersonalSkills + WorkspaceSkills
// ---------------------------------------------------------------------------

const AgentSkillError = Schema.Union([AgentUI.CreateSkill.error, AgentUI.DeleteSkill.error]);

const AgentSettingsMsg = UiSchema.TaggedEnum({
  AllocatedSkillId: { skillId: Schema.String },
  ChangedInstructions: { value: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedScope: { scope: Schema.Literals(["personal", "workspace"]) },
  ClickedDelete: { skillId: SkillId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: AgentSkillError },
  Submitted: {},
  Succeeded: {},
});

const retrySkillsCmd = Command.make(
  "SettingsMore/RetrySkills",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) =>
    Effect.all([
      AgentUI.PersonalSkills.invalidate({ key: DeskId.make(deskOf(workspaceId, userId)) }),
      AgentUI.WorkspaceSkills.invalidate({ key: WorkspaceId.make(workspaceId) }),
    ]).pipe(Effect.asVoid),
);

export const AgentSettingsPage = Html.component({
  message: AgentSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(AgentSkillError),
    instructions: Schema.String,
    lastAction: Schema.NullOr(Schema.Literals(["create", "delete"])),
    lastSkillId: Schema.NullOr(SkillId),
    name: Schema.String,
    scope: Schema.Literals(["personal", "workspace"]),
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
    failure: null,
    instructions: "",
    lastAction: null,
    lastSkillId: null,
    name: "",
    scope: "personal" as const,
    submitting: false,
    validationError: null,
  }),
  update: {
    AllocatedSkillId: ($, { skillId }) => {
      const name = decodeSkillName($.model.name.trim());
      const instructions = decodeInstructions($.model.instructions);

      if (Option.isNone(name) || Option.isNone(instructions)) {
        return $.evolve({
          submitting: false,
          validationError: "Provide a skill name and instructions.",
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
            onSuccess: () => AgentSettingsMsg.Succeeded(),
          }),
        ),
      );
    },
    ChangedInstructions: ($, { value }) => $.evolve({ instructions: value, validationError: null }),
    ChangedName: ($, { value }) => $.evolve({ name: value, validationError: null }),
    ChangedScope: ($, { scope }) => $.evolve({ scope }),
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
                onSuccess: () => AgentSettingsMsg.Succeeded(),
              }),
            ),
          ),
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
              onSuccess: () => AgentSettingsMsg.Succeeded(),
            }),
          ),
        );
      }

      const name = decodeSkillName($.model.name.trim());
      const instructions = decodeInstructions($.model.instructions);

      if (Option.isNone(name) || Option.isNone(instructions)) {
        return $.model;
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
            onSuccess: () => AgentSettingsMsg.Succeeded(),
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

      if (
        Option.isNone(decodeSkillName($.model.name.trim())) ||
        Option.isNone(decodeInstructions($.model.instructions))
      ) {
        return $.evolve({ validationError: "Provide a skill name and instructions." });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "skl_" }).pipe(
          Command.map((skillId) => AgentSettingsMsg.AllocatedSkillId({ skillId })),
        ),
      );
    },
    Succeeded: ($) =>
      $.evolve({
        failure: null,
        instructions: "",
        lastAction: null,
        lastSkillId: null,
        name: "",
        submitting: false,
        validationError: null,
      }).run(
        ShowToastCommand.make({
          id: "agent-skill-saved",
          title: "Skill updated.",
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
        { title: tr.t("WorkspaceShell.pages.agentSettings") },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AgentSettingsMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
                  uiInput(h, {
                    onUpdate: (value) => AgentSettingsMsg.ChangedName({ value }),
                    placeholder: "Skill name",
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                  uiNativeSelect(h, {
                    ariaLabel: "Skill scope",
                    onChange: (value) =>
                      AgentSettingsMsg.ChangedScope({
                        scope: value === "workspace" ? "workspace" : "personal",
                      }),
                    options: [
                      { label: "Personal", value: "personal" },
                      { label: "Workspace", value: "workspace" },
                    ],
                    value: model.scope,
                  }),
                ),
                uiTextarea(h, {
                  onUpdate: (value) => AgentSettingsMsg.ChangedInstructions({ value }),
                  placeholder: "Skill instructions for the agent",
                  required: true,
                  rows: 3,
                  value: model.instructions,
                }),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting,
                    size: "sm",
                    type: "submit",
                  }).children("Save skill"),
                ),
              ),
          ),
        ),
        skills.length === 0
          ? uiEmptyState(h, { title: "No agent skills yet" })
          : uiListFrame(
              h,
              ...skills.map((skill) =>
                h.div
                  .key(skill.skillId)
                  .class("flex items-center justify-between gap-2 px-4 py-3 text-sm")
                  .children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-medium text-foreground").children(skill.name),
                        uiBadge(h, skill.scope, "secondary"),
                      ),
                    uiButton(h, {
                      ariaLabel: "Delete skill",
                      disabled: model.submitting,
                      onPress: AgentSettingsMsg.ClickedDelete({ skillId: skill.skillId }),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
              ),
            ),
      ),
    );
  },
});
