import { Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2 } from "lucide";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { PartnerName } from "peal-domain-access/Partner/Details";
import { DeskId } from "peal-domain-agent/Desk.id";
import { Instructions, SkillId, SkillName } from "peal-domain-agent/Skill/Skill";
import { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { messagesAllowed, Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import { FollowUpRuleId } from "peal-domain-publishing/FollowUps/FollowUpRule.id";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  labelClasses,
  selectClasses,
  textareaClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiLinkButton,
  uiListFrame,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
  uiSwitch,
} from "peal-ui/effect/primitives";
import { deskOf } from "#agent/ids.ts";
import { usableSkillsOf } from "#agent/skills.ts";
import {
  AccessUI,
  AgentUI,
  AssistantUI,
  InboxUI,
  PublishingUI,
  SocialAccountsUI,
} from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { channelsOf } from "#channels/accounts.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const decodePartnerName = Schema.decodeUnknownOption(PartnerName);
const decodeProviderId = Schema.decodeUnknownOption(ProviderId);
const decodeSkillName = Schema.decodeUnknownOption(SkillName);
const decodeInstructions = Schema.decodeUnknownOption(Instructions);
const isInboxPlatform = Schema.is(InboxPlatform);

// ---------------------------------------------------------------------------
// 1. Workspace Security (/settings/security) — AccessUI.Members + RequireTwoStep
// ---------------------------------------------------------------------------

const SecuritySettingsMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedToggleTwoStep: { required: Schema.Boolean },
  Failed: { error: AccessUI.RequireTwoStep.error },
  Succeeded: {},
});

const retrySecurityReadCmd = Command.make(
  "Settings/RetrySecurity",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AccessUI.Members.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const SecuritySettingsPage = Html.component({
  message: SecuritySettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(AccessUI.RequireTwoStep.error),
    lastRequired: Schema.NullOr(Schema.Boolean),
    submitting: Schema.Boolean,
  }),
  name: "SecuritySettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    members: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.Members,
    },
  },
}).make({
  init: () => ({ failure: null, lastRequired: null, submitting: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.lastRequired === null) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AccessUI.RequireTwoStep.make({
          commandId,
          input: {
            required: $.model.lastRequired,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SecuritySettingsMsg.Failed({ error }),
            onSuccess: () => SecuritySettingsMsg.Succeeded(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retrySecurityReadCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedToggleTwoStep: ($, { required }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastRequired: required, submitting: true }).run(
            AccessUI.RequireTwoStep.make({
              input: { required, workspaceId: WorkspaceId.make($.props.workspaceId) },
            }).pipe(
              Command.match({
                onFailure: (error) => SecuritySettingsMsg.Failed({ error }),
                onSuccess: () => SecuritySettingsMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Succeeded: ($) =>
      $.evolve({ failure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: "ws-two-step-updated",
          title: "Two-step requirement updated.",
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
          onRetry: (commandId) => SecuritySettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      AsyncResult.isFailure(h.queries.members) &&
        readFailureAlert(h, readFailureOf(h.queries.members), {
          fallbackKey: "Refusals.unknown",
          locale: h.props.locale,
          onRetry: SecuritySettingsMsg.ClickedRetryRead(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.security") },
        uiSettingsCard(
          h,
          Option.match(AsyncResult.value(h.queries.members), {
            onNone: () => uiSettingsCardBody(h, uiSkeleton(h, "h-16 w-full")),
            onSome: (snap) => {
              const required = Option.match(snap.state, {
                onNone: () => false,
                onSome: (roster) => roster.twoStepRequired,
              });

              return uiSettingsRow(
                h,
                {
                  description:
                    "Require every member of this workspace to enable two-step verification before acting.",
                  label: "Require two-step verification",
                },
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: SecuritySettingsMsg.ClickedToggleTwoStep({ required: !required }),
                  size: "sm",
                  variant: required ? "secondary" : "outline",
                }).children(required ? "Required (turn off)" : "Optional (require)"),
              );
            },
          }),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 2. Signatures (/settings/signatures) — Shelf + SignatureCard + Create/Remove
// ---------------------------------------------------------------------------

const SignatureRowMsg = UiSchema.TaggedEnum({
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.RemoveSignature.error },
  Succeeded: {},
});

const SignatureCardRow = Html.component({
  message: SignatureRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.RemoveSignature.error),
    removing: Schema.Boolean,
  }),
  name: "SignatureCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    signatureId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: SignatureId.make(props.signatureId) }),
      query: PublishingUI.SignatureCard,
    },
  },
}).make({
  init: () => ({ failure: null, removing: false }),
  update: {
    ClickedRemove: ($) =>
      $.model.removing
        ? $.model
        : $.evolve({ failure: null, removing: true }).run(
            PublishingUI.RemoveSignature.make({
              input: { signatureId: SignatureId.make($.props.signatureId) },
            }).pipe(
              Command.match({
                onFailure: (error) => SignatureRowMsg.Failed({ error }),
                onSuccess: () => SignatureRowMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, removing: true }).run(
        PublishingUI.RemoveSignature.make({
          commandId,
          input: { signatureId: SignatureId.make($.props.signatureId) },
        }).pipe(
          Command.match({
            onFailure: (error) => SignatureRowMsg.Failed({ error }),
            onSuccess: () => SignatureRowMsg.Succeeded(),
          }),
        ),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, removing: false }),
    Succeeded: ($) => $.evolve({ failure: null, removing: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () =>
        h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.signatureId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (sig) =>
            sig._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => SignatureRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-start justify-between gap-2").children(
                    h.div
                      .class("min-w-0")
                      .children(
                        h.p.class("font-medium text-foreground").children(sig.name),
                        h.p
                          .class("whitespace-pre-wrap text-xs text-muted-foreground")
                          .children(sig.text),
                      ),
                    uiButton(h, {
                      ariaLabel: "Remove signature",
                      disabled: model.removing,
                      onPress: SignatureRowMsg.ClickedRemove(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
                ),
        }),
    });
  },
});

const SignaturesMsg = UiSchema.TaggedEnum({
  AllocatedId: { signatureId: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedText: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: PublishingUI.CreateSignature.error },
  Submitted: {},
  Succeeded: {},
});

const retryShelfCmd = Command.make(
  "SettingsMore/RetryShelf",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => PublishingUI.Shelf.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const SignaturesSettingsPage = Html.component({
  message: SignaturesMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.CreateSignature.error),
    name: Schema.String,
    pendingId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
    text: Schema.String,
  }),
  name: "SignaturesSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({ failure: null, name: "", pendingId: null, submitting: false, text: "" }),
  update: {
    AllocatedId: ($, { signatureId }) =>
      $.evolve({ pendingId: signatureId, submitting: true }).run(
        PublishingUI.CreateSignature.make({
          input: {
            isDefault: false,
            name: $.model.name.trim(),
            scope: { _tag: "workspace" },
            signatureId: SignatureId.make(signatureId),
            text: $.model.text,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SignaturesMsg.Failed({ error }),
            onSuccess: () => SignaturesMsg.Succeeded(),
          }),
        ),
      ),
    ChangedName: ($, { value }) => $.evolve({ name: value }),
    ChangedText: ($, { value }) => $.evolve({ text: value }),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.pendingId === null
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            PublishingUI.CreateSignature.make({
              commandId,
              input: {
                isDefault: false,
                name: $.model.name.trim(),
                scope: { _tag: "workspace" },
                signatureId: SignatureId.make($.model.pendingId),
                text: $.model.text,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (error) => SignaturesMsg.Failed({ error }),
                onSuccess: () => SignaturesMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Submitted: ($) =>
      $.model.submitting || $.model.name.trim() === "" || $.model.text.trim() === ""
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            AllocateIdCommand.make({ prefix: "sig_" }).pipe(
              Command.map((signatureId) => SignaturesMsg.AllocatedId({ signatureId })),
            ),
          ),
    Succeeded: ($) =>
      $.evolve({ failure: null, name: "", pendingId: null, submitting: false, text: "" }).run(
        ShowToastCommand.make({
          id: "signature-saved",
          title: "Signature saved.",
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
          onRetry: (commandId) => SignaturesMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.signatures") },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => SignaturesMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.input
                  .attrs({ placeholder: "Signature name", required: "", type: "text" })
                  .class(inputClasses)
                  .value(model.name)
                  .on("input", ({ value }) => SignaturesMsg.ChangedName({ value })),
                h.textarea
                  .attrs({
                    placeholder: "Sign-off or hashtags appended to posts",
                    required: "",
                    rows: "3",
                  })
                  .class(textareaClasses)
                  .value(model.text)
                  .on("input", ({ value }) => SignaturesMsg.ChangedText({ value })),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting,
                    size: "sm",
                    type: "submit",
                  }).children("Save signature"),
                ),
              ),
          ),
        ),
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: SignaturesMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => s.signature,
            });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No saved signatures" })
              : uiListFrame(
                  h,
                  ...ids.map((signatureId) =>
                    SignatureCardRow(h, {
                      key: `sig-${signatureId}`,
                      props: {
                        locale: h.props.locale,
                        signatureId,
                        workspaceId: h.props.workspaceId,
                      },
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
// 3. Channel Sets (/settings/channel-sets) — Shelf + SetCard + Remove
// ---------------------------------------------------------------------------

const SetRowMsg = UiSchema.TaggedEnum({
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.RemoveSocialAccountSet.error },
  Succeeded: {},
});

const SetCardRow = Html.component({
  message: SetRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.RemoveSocialAccountSet.error),
    removing: Schema.Boolean,
  }),
  name: "SetCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    setId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: SocialAccountSetId.make(props.setId) }),
      query: PublishingUI.SetCard,
    },
  },
}).make({
  init: () => ({ failure: null, removing: false }),
  update: {
    ClickedRemove: ($) =>
      $.model.removing
        ? $.model
        : $.evolve({ failure: null, removing: true }).run(
            PublishingUI.RemoveSocialAccountSet.make({
              input: { setId: SocialAccountSetId.make($.props.setId) },
            }).pipe(
              Command.match({
                onFailure: (error) => SetRowMsg.Failed({ error }),
                onSuccess: () => SetRowMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, removing: true }).run(
        PublishingUI.RemoveSocialAccountSet.make({
          commandId,
          input: { setId: SocialAccountSetId.make($.props.setId) },
        }).pipe(
          Command.match({
            onFailure: (error) => SetRowMsg.Failed({ error }),
            onSuccess: () => SetRowMsg.Succeeded(),
          }),
        ),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, removing: false }),
    Succeeded: ($) => $.evolve({ failure: null, removing: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.setId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (set) =>
            set._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => SetRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-medium text-foreground").children(set.name),
                        uiBadge(h, `${String(set.socialAccountIds.length)} channels`, "secondary"),
                      ),
                    uiButton(h, {
                      ariaLabel: "Remove channel set",
                      disabled: model.removing,
                      onPress: SetRowMsg.ClickedRemove(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
                ),
        }),
    });
  },
});

const ShelfListMsg = UiSchema.TaggedEnum({
  ClickedRetryRead: {},
});

export const ChannelSetsSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "ChannelSetsSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.channelSets") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, { onNone: () => [], onSome: (s) => s.set });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No channel sets saved" })
              : uiListFrame(
                  h,
                  ...ids.map((setId) =>
                    SetCardRow(h, {
                      key: `set-${setId}`,
                      props: { locale: h.props.locale, setId, workspaceId: h.props.workspaceId },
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
              h.input
                .attrs({
                  id: "messages-app-client-id",
                  type: "text",
                })
                .class(inputClasses)
                .value(model.clientId)
                .on("input", ({ value }) => MessagesSettingsMsg.ChangedClientId({ value })),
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
// 6–10. Queues, Recycling, Follow-ups, Comment Rules, Feeds
// ---------------------------------------------------------------------------

const QueueRowMsg = UiSchema.TaggedEnum({
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.RemoveQueue.error },
  Succeeded: {},
});

const QueueCardRow = Html.component({
  message: QueueRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.RemoveQueue.error),
    removing: Schema.Boolean,
  }),
  name: "QueueCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    queueId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: QueueId.make(props.queueId) }),
      query: PublishingUI.Timetable,
    },
  },
}).make({
  init: () => ({ failure: null, removing: false }),
  update: {
    ClickedRemove: ($) =>
      $.model.removing
        ? $.model
        : $.evolve({ failure: null, removing: true }).run(
            PublishingUI.RemoveQueue.make({
              input: { queueId: QueueId.make($.props.queueId) },
            }).pipe(
              Command.match({
                onFailure: (error) => QueueRowMsg.Failed({ error }),
                onSuccess: () => QueueRowMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, removing: true }).run(
        PublishingUI.RemoveQueue.make({
          commandId,
          input: { queueId: QueueId.make($.props.queueId) },
        }).pipe(
          Command.match({
            onFailure: (error) => QueueRowMsg.Failed({ error }),
            onSuccess: () => QueueRowMsg.Succeeded(),
          }),
        ),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, removing: false }),
    Succeeded: ($) => $.evolve({ failure: null, removing: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () =>
        h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.queueId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (q) =>
            q._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => QueueRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-medium text-foreground").children(q.name),
                        uiBadge(h, `${String(q.week.length)} slots · ${q.timeZone}`, "secondary"),
                      ),
                    uiButton(h, {
                      ariaLabel: "Remove queue",
                      disabled: model.removing,
                      onPress: QueueRowMsg.ClickedRemove(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
                ),
        }),
    });
  },
});

export const QueuesSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "QueuesSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.queues") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, { onNone: () => [], onSome: (s) => s.queue });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No publishing queues" })
              : uiListFrame(
                  h,
                  ...ids.map((queueId) =>
                    QueueCardRow(h, {
                      key: `queue-${queueId}`,
                      props: { locale: h.props.locale, queueId, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

const RecyclingRowMsg = UiSchema.TaggedEnum({
  ClickedStop: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.StopRecycling.error },
  Succeeded: {},
});

const RecyclingCardRow = Html.component({
  message: RecyclingRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.StopRecycling.error),
    stopping: Schema.Boolean,
  }),
  name: "RecyclingCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    ruleId: RecyclingRuleId,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: props.ruleId }),
      query: PublishingUI.RecyclingCard,
    },
  },
}).make({
  init: () => ({ failure: null, stopping: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, stopping: true }).run(
        PublishingUI.StopRecycling.make({ commandId, input: { ruleId: $.props.ruleId } }).pipe(
          Command.match({
            onFailure: (error) => RecyclingRowMsg.Failed({ error }),
            onSuccess: () => RecyclingRowMsg.Succeeded(),
          }),
        ),
      ),
    ClickedStop: ($) =>
      $.model.stopping
        ? $.model
        : $.evolve({ failure: null, stopping: true }).run(
            PublishingUI.StopRecycling.make({ input: { ruleId: $.props.ruleId } }).pipe(
              Command.match({
                onFailure: (error) => RecyclingRowMsg.Failed({ error }),
                onSuccess: () => RecyclingRowMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { error }) => $.evolve({ failure: error, stopping: false }),
    Succeeded: ($) => $.evolve({ failure: null, stopping: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.ruleId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (rule) =>
            rule._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => RecyclingRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span
                          .class("font-mono text-xs text-foreground")
                          .children(rule.sourcePostId),
                        uiBadge(h, `${String(rule.made)} made`, "secondary"),
                      ),
                    uiButton(h, {
                      disabled: model.stopping,
                      onPress: RecyclingRowMsg.ClickedStop(),
                      size: "xs",
                      variant: "destructive",
                    }).children("Stop"),
                  ),
                ),
        }),
    });
  },
});

export const RecyclingSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "RecyclingSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.recycling") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => s.recyclingRule,
            });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No active recycling rules" })
              : uiListFrame(
                  h,
                  ...ids.map((ruleId) =>
                    RecyclingCardRow(h, {
                      key: `rec-${ruleId}`,
                      props: { locale: h.props.locale, ruleId, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

const FollowUpRowMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStop: {},
  Failed: { error: PublishingUI.StopFollowUpRule.error },
  Succeeded: {},
});

const FollowUpCardRow = Html.component({
  message: FollowUpRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.StopFollowUpRule.error),
    stopping: Schema.Boolean,
  }),
  name: "FollowUpCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    ruleId: FollowUpRuleId,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: props.ruleId }),
      query: PublishingUI.RuleDetails,
    },
  },
}).make({
  init: () => ({ failure: null, stopping: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, stopping: true }).run(
        PublishingUI.StopFollowUpRule.make({ commandId, input: { ruleId: $.props.ruleId } }).pipe(
          Command.match({
            onFailure: (error) => FollowUpRowMsg.Failed({ error }),
            onSuccess: () => FollowUpRowMsg.Succeeded(),
          }),
        ),
      ),
    ClickedStop: ($) =>
      $.model.stopping
        ? $.model
        : $.evolve({ failure: null, stopping: true }).run(
            PublishingUI.StopFollowUpRule.make({ input: { ruleId: $.props.ruleId } }).pipe(
              Command.match({
                onFailure: (error) => FollowUpRowMsg.Failed({ error }),
                onSuccess: () => FollowUpRowMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { error }) => $.evolve({ failure: error, stopping: false }),
    Succeeded: ($) => $.evolve({ failure: null, stopping: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.ruleId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (rule) =>
            rule._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => FollowUpRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-mono text-xs text-foreground").children(h.props.ruleId),
                        uiBadge(h, rule.status._tag, "secondary"),
                      ),
                    uiButton(h, {
                      disabled: model.stopping,
                      onPress: FollowUpRowMsg.ClickedStop(),
                      size: "xs",
                      variant: "destructive",
                    }).children("Stop"),
                  ),
                ),
        }),
    });
  },
});

export const FollowUpsSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "FollowUpsSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.followUps") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => s.followUpRule,
            });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No active follow-up rules" })
              : uiListFrame(
                  h,
                  ...ids.map((ruleId) =>
                    FollowUpCardRow(h, {
                      key: `fu-${ruleId}`,
                      props: { locale: h.props.locale, ruleId, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

const CommentRuleError = Schema.Union([
  InboxUI.PauseAutomation.error,
  InboxUI.ResumeAutomation.error,
  InboxUI.StopAutomation.error,
]);

const CommentRulesMsg = UiSchema.TaggedEnum({
  ClickedAction: {
    action: Schema.Literals(["pause", "resume", "stop"]),
    automationId: AutomationId,
  },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: CommentRuleError },
  Succeeded: {},
});

const retryAutomationsCmd = Command.make("SettingsMore/RetryAutomations", {}, () =>
  InboxUI.Automations.invalidate({ input: {} }),
);

export const CommentRulesSettingsPage = Html.component({
  message: CommentRulesMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(CommentRuleError),
    lastAction: Schema.NullOr(Schema.Literals(["pause", "resume", "stop"])),
    lastAutomationId: Schema.NullOr(AutomationId),
    submitting: Schema.Boolean,
  }),
  name: "CommentRulesSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    automations: {
      args: () => ({ input: {} }),
      query: InboxUI.Automations,
    },
  },
}).make({
  init: () => ({ failure: null, lastAction: null, lastAutomationId: null, submitting: false }),
  update: {
    ClickedAction: ($, { action, automationId }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const issued =
        action === "pause"
          ? InboxUI.PauseAutomation.make({ input: { automationId } }).pipe(
              Command.match({
                onFailure: (error) => CommentRulesMsg.Failed({ error }),
                onSuccess: () => CommentRulesMsg.Succeeded(),
              }),
            )
          : action === "resume"
            ? InboxUI.ResumeAutomation.make({ input: { automationId } }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              )
            : InboxUI.StopAutomation.make({
                input: { automationId, workspaceId: WorkspaceId.make($.props.workspaceId) },
              }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              );

      return $.evolve({
        failure: null,
        lastAction: action,
        lastAutomationId: automationId,
        submitting: true,
      }).run(issued);
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.lastAction;
      const automationId = $.model.lastAutomationId;

      if (action === null || automationId === null) {
        return $.model;
      }

      const issued =
        action === "pause"
          ? InboxUI.PauseAutomation.make({ commandId, input: { automationId } }).pipe(
              Command.match({
                onFailure: (error) => CommentRulesMsg.Failed({ error }),
                onSuccess: () => CommentRulesMsg.Succeeded(),
              }),
            )
          : action === "resume"
            ? InboxUI.ResumeAutomation.make({ commandId, input: { automationId } }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              )
            : InboxUI.StopAutomation.make({
                commandId,
                input: { automationId, workspaceId: WorkspaceId.make($.props.workspaceId) },
              }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
    ClickedRetryRead: ($) => $.run(retryAutomationsCmd.make().pipe(Command.asNoop)),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Succeeded: ($) =>
      $.evolve({ failure: null, submitting: false }).run(
        retryAutomationsCmd.make().pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => CommentRulesMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.commentRules") },
        Option.match(AsyncResult.value(h.queries.automations), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.automations)
              ? readFailureAlert(h, readFailureOf(h.queries.automations), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: CommentRulesMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (rows) =>
            rows.length === 0
              ? uiEmptyState(h, { title: "No comment automations" })
              : uiListFrame(
                  h,
                  ...rows.map((row) =>
                    h.div
                      .key(row.automationId)
                      .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.span
                              .class("font-medium text-foreground")
                              .children(row.keywords.join(", ")),
                            h.span.class("text-muted-foreground").children(row.reply),
                          ),
                        h.div.class("flex items-center gap-1.5").children(
                          uiBadge(h, row.paused ? "Paused" : "Active", "secondary"),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: CommentRulesMsg.ClickedAction({
                              action: row.paused ? "resume" : "pause",
                              automationId: row.automationId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(row.paused ? "Resume" : "Pause"),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: CommentRulesMsg.ClickedAction({
                              action: "stop",
                              automationId: row.automationId,
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children("Stop"),
                        ),
                      ),
                  ),
                ),
        }),
      ),
    );
  },
});

const FeedRowMsg = UiSchema.TaggedEnum({
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.RemoveFeed.error },
  Succeeded: {},
});

const FeedCardRow = Html.component({
  message: FeedRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.RemoveFeed.error),
    removing: Schema.Boolean,
  }),
  name: "FeedCardRow",
  props: Schema.Struct({ feedId: FeedId, locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    card: {
      args: ({ props }) => ({ key: props.feedId }),
      query: PublishingUI.FeedCard,
    },
  },
}).make({
  init: () => ({ failure: null, removing: false }),
  update: {
    ClickedRemove: ($) =>
      $.model.removing
        ? $.model
        : $.evolve({ failure: null, removing: true }).run(
            PublishingUI.RemoveFeed.make({ input: { feedId: $.props.feedId } }).pipe(
              Command.match({
                onFailure: (error) => FeedRowMsg.Failed({ error }),
                onSuccess: () => FeedRowMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, removing: true }).run(
        PublishingUI.RemoveFeed.make({ commandId, input: { feedId: $.props.feedId } }).pipe(
          Command.match({
            onFailure: (error) => FeedRowMsg.Failed({ error }),
            onSuccess: () => FeedRowMsg.Succeeded(),
          }),
        ),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, removing: false }),
    Succeeded: ($) => $.evolve({ failure: null, removing: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.feedId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (feed) =>
            feed._tag !== "Following"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => FeedRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("min-w-0")
                      .children(
                        h.p
                          .class("truncate font-medium text-foreground")
                          .children(feed.title ?? feed.address),
                        h.p
                          .class("truncate font-mono text-xs text-muted-foreground")
                          .children(feed.address),
                      ),
                    uiButton(h, {
                      ariaLabel: "Remove feed",
                      disabled: model.removing,
                      onPress: FeedRowMsg.ClickedRemove(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
                ),
        }),
    });
  },
});

export const FeedsSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "FeedsSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.feeds") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, { onNone: () => [], onSome: (s) => s.feed });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No RSS / Atom feeds followed" })
              : uiListFrame(
                  h,
                  ...ids.map((feedId) =>
                    FeedCardRow(h, {
                      key: `feed-${feedId}`,
                      props: { feedId, locale: h.props.locale, workspaceId: h.props.workspaceId },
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
// 11. API Keys (/settings/api-keys) — AccessUI.Keys + RevokeKey + POST /api/keys
// ---------------------------------------------------------------------------

const IssuedKeySchema = Schema.Struct({
  key: Schema.String,
});

const ApiKeysMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedDismissSecret: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRevoke: { keyId: KeyId },
  CreateFailed: { message: Schema.String },
  Created: { secret: Schema.Redacted(Schema.String) },
  RevokeFailed: { error: AccessUI.RevokeKey.error },
  Revoked: {},
  Submitted: {},
});

const retryKeysCmd = Command.make(
  "SettingsMore/RetryKeys",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AccessUI.Keys.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const issueApiKeyCmd = Command.make(
  "SettingsMore/IssueApiKey",
  { args: Schema.Struct({ name: Schema.String, workspaceId: Schema.String }) },
  ({ name, workspaceId }) =>
    Effect.gen(function* issueKey() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/keys").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({ name, permissions: ["post:read", "post:create"] }),
      );
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return ApiKeysMsg.CreateFailed({
          message: `Issuing API key answered ${String(res.status)}.`,
        });
      }

      const raw = yield* res.json;
      const decoded = Schema.decodeUnknownOption(IssuedKeySchema)(raw);

      return Option.match(decoded, {
        onNone: () => ApiKeysMsg.CreateFailed({ message: "Unexpected API key response." }),
        onSome: ({ key }) => ApiKeysMsg.Created({ secret: Redacted.make(key) }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ApiKeysMsg.CreateFailed({ message: "Could not issue API key." })),
    ),
);

export const ApiKeysSettingsPage = Html.component({
  message: ApiKeysMsg,
  model: Schema.Struct({
    createError: Schema.NullOr(Schema.String),
    issuedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    lastRevokeId: Schema.NullOr(KeyId),
    name: Schema.String,
    revokeFailure: Schema.NullOr(AccessUI.RevokeKey.error),
    submitting: Schema.Boolean,
  }),
  name: "ApiKeysSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    keys: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.Keys,
    },
  },
}).make({
  init: () => ({
    createError: null,
    issuedSecret: null,
    lastRevokeId: null,
    name: "",
    revokeFailure: null,
    submitting: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ createError: null, name: value }),
    ClickedDismissSecret: ($) => $.evolve({ issuedSecret: null }),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.lastRevokeId === null
        ? $.model
        : $.evolve({ revokeFailure: null, submitting: true }).run(
            AccessUI.RevokeKey.make({
              commandId,
              input: { keyId: $.model.lastRevokeId },
            }).pipe(
              Command.match({
                onFailure: (error) => ApiKeysMsg.RevokeFailed({ error }),
                onSuccess: () => ApiKeysMsg.Revoked(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryKeysCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedRevoke: ($, { keyId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ lastRevokeId: keyId, revokeFailure: null, submitting: true }).run(
            AccessUI.RevokeKey.make({ input: { keyId } }).pipe(
              Command.match({
                onFailure: (error) => ApiKeysMsg.RevokeFailed({ error }),
                onSuccess: () => ApiKeysMsg.Revoked(),
              }),
            ),
          ),
    Created: ($, { secret }) =>
      $.evolve({ createError: null, issuedSecret: secret, name: "", submitting: false }).run(
        retryKeysCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
      ),
    CreateFailed: ($, { message }) => $.evolve({ createError: message, submitting: false }),
    Revoked: ($) =>
      $.evolve({ lastRevokeId: null, revokeFailure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: "api-key-revoked",
          title: "API key revoked.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    RevokeFailed: ($, { error }) => $.evolve({ revokeFailure: error, submitting: false }),
    Submitted: ($) =>
      $.model.submitting || $.model.name.trim() === ""
        ? $.model
        : $.evolve({ createError: null, submitting: true }).run(
            issueApiKeyCmd.make({ name: $.model.name.trim(), workspaceId: $.props.workspaceId }),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.createError !== null &&
        uiAlert(h, { description: model.createError, variant: "destructive" }),
      model.revokeFailure !== null &&
        commandFailureAlert(h, model.revokeFailure, {
          locale: h.props.locale,
          onRetry: (commandId) => ApiKeysMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      model.issuedSecret !== null &&
        uiAlert(h, {
          description: Redacted.value(model.issuedSecret),
          title: "Copy your API key now — it is shown once",
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.apiKeys") },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => ApiKeysMsg.Submitted(), { preventDefault: true })
              .class("flex flex-wrap items-end gap-2")
              .children(
                h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                  h.label.attr("for", "api-key-name").class(labelClasses).children("Key name"),
                  h.input
                    .attrs({
                      id: "api-key-name",
                      placeholder: "CI / automation",
                      required: "",
                      type: "text",
                    })
                    .class(inputClasses)
                    .value(model.name)
                    .on("input", ({ value }) => ApiKeysMsg.ChangedName({ value })),
                ),
                uiButton(h, { disabled: model.submitting, size: "sm", type: "submit" }).children(
                  "Create key",
                ),
              ),
          ),
        ),
        Option.match(AsyncResult.value(h.queries.keys), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.keys)
              ? readFailureAlert(h, readFailureOf(h.queries.keys), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ApiKeysMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const entries = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => Object.entries(s.keys),
            });

            return entries.length === 0
              ? uiEmptyState(h, { title: "No API keys yet" })
              : uiListFrame(
                  h,
                  ...entries.map(([keyId, item]) =>
                    h.div
                      .key(keyId)
                      .class("flex items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.div
                          .class("flex flex-col")
                          .children(
                            h.span.class("font-medium text-foreground").children(item.name),
                            h.span
                              .class("font-mono text-muted-foreground")
                              .children(
                                `${item.start}… · ${item.revokedAt === null ? "Active" : "Revoked"}`,
                              ),
                          ),
                        item.revokedAt === null &&
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: ApiKeysMsg.ClickedRevoke({ keyId: KeyId.make(keyId) }),
                            size: "xs",
                            variant: "destructive",
                          }).children("Revoke"),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 12. Partner Settings (/settings/partner) — AccessUI.Partnership + PartnerKeys
// ---------------------------------------------------------------------------

const PartnerError = Schema.Union([AccessUI.OpenPartner.error, AccessUI.RevokePartnerKey.error]);

const PartnerSettingsMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRevokeKey: { keyId: KeyId },
  Failed: { error: PartnerError },
  SubmittedOpen: {},
  Succeeded: {},
});

const retryPartnerCmd = Command.make(
  "SettingsMore/RetryPartner",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => {
    const id = WorkspaceId.make(workspaceId);

    return Effect.all([
      AccessUI.Partnership.invalidate({ key: id }),
      AccessUI.PartnerKeys.invalidate({ key: id }),
    ]).pipe(Effect.asVoid);
  },
);

export const PartnerSettingsPage = Html.component({
  message: PartnerSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PartnerError),
    lastAction: Schema.NullOr(Schema.Literals(["open", "revoke"])),
    lastKeyId: Schema.NullOr(KeyId),
    name: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "PartnerSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    partnerKeys: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.PartnerKeys,
    },
    partnership: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.Partnership,
    },
  },
}).make({
  init: () => ({
    failure: null,
    lastAction: null,
    lastKeyId: null,
    name: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ name: value, validationError: null }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.lastAction === "open") {
        const name = decodePartnerName($.model.name);

        if (Option.isNone(name)) {
          return $.model;
        }

        return $.evolve({ failure: null, submitting: true }).run(
          AccessUI.OpenPartner.make({
            commandId,
            input: { name: name.value, workspaceId: WorkspaceId.make($.props.workspaceId) },
          }).pipe(
            Command.match({
              onFailure: (error) => PartnerSettingsMsg.Failed({ error }),
              onSuccess: () => PartnerSettingsMsg.Succeeded(),
            }),
          ),
        );
      }

      if ($.model.lastAction === "revoke" && $.model.lastKeyId !== null) {
        return $.evolve({ failure: null, submitting: true }).run(
          AccessUI.RevokePartnerKey.make({
            commandId,
            input: { keyId: $.model.lastKeyId },
          }).pipe(
            Command.match({
              onFailure: (error) => PartnerSettingsMsg.Failed({ error }),
              onSuccess: () => PartnerSettingsMsg.Succeeded(),
            }),
          ),
        );
      }

      return $.model;
    },
    ClickedRetryRead: ($) =>
      $.run(retryPartnerCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedRevokeKey: ($, { keyId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "revoke", lastKeyId: keyId, submitting: true }).run(
            AccessUI.RevokePartnerKey.make({ input: { keyId } }).pipe(
              Command.match({
                onFailure: (error) => PartnerSettingsMsg.Failed({ error }),
                onSuccess: () => PartnerSettingsMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    SubmittedOpen: ($) => {
      const name = decodePartnerName($.model.name);

      if ($.model.submitting || Option.isNone(name)) {
        return $.evolve({ validationError: "Enter a partner name." });
      }

      return $.evolve({ failure: null, lastAction: "open", submitting: true }).run(
        AccessUI.OpenPartner.make({
          input: { name: name.value, workspaceId: WorkspaceId.make($.props.workspaceId) },
        }).pipe(
          Command.match({
            onFailure: (error) => PartnerSettingsMsg.Failed({ error }),
            onSuccess: () => PartnerSettingsMsg.Succeeded(),
          }),
        ),
      );
    },
    Succeeded: ($) =>
      $.evolve({ failure: null, lastAction: null, lastKeyId: null, name: "", submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => PartnerSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.partner") },
        Option.match(AsyncResult.value(h.queries.partnership), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.partnership)
              ? readFailureAlert(h, readFailureOf(h.queries.partnership), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: PartnerSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) =>
            Option.match(snap.state, {
              onNone: () => uiEmptyState(h, { title: "Partner account not opened" }),
              onSome: (state) =>
                state._tag !== "Open"
                  ? uiSettingsCard(
                      h,
                      uiSettingsCardBody(
                        h,
                        h.form
                          .on("submit", () => PartnerSettingsMsg.SubmittedOpen(), {
                            preventDefault: true,
                          })
                          .class("flex flex-wrap items-end gap-2")
                          .children(
                            h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                              h.label
                                .attr("for", "partner-name")
                                .class(labelClasses)
                                .children("Partner display name"),
                              h.input
                                .attrs({ id: "partner-name", required: "", type: "text" })
                                .class(inputClasses)
                                .value(model.name)
                                .on("input", ({ value }) =>
                                  PartnerSettingsMsg.ChangedName({ value }),
                                ),
                            ),
                            uiButton(h, {
                              disabled: model.submitting,
                              size: "sm",
                              type: "submit",
                            }).children("Open partner account"),
                          ),
                      ),
                    )
                  : uiSettingsCard(
                      h,
                      uiSettingsRow(
                        h,
                        {
                          description: `${String(Object.keys(state.customers).length)} customer workspace(s)`,
                          label: state.name,
                        },
                        uiBadge(h, "Active partner", "default"),
                      ),
                    ),
            }),
        }),
        Option.match(AsyncResult.value(h.queries.partnerKeys), {
          onNone: () => null,
          onSome: (snap) => {
            const entries = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => Object.entries(s.keys),
            });

            return entries.length === 0
              ? null
              : uiListFrame(
                  h,
                  ...entries.map(([keyId, item]) =>
                    h.div
                      .key(keyId)
                      .class("flex items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.span
                          .class("font-mono text-foreground")
                          .children(`${item.name} (${item.start}…)`),
                        item.revokedAt === null &&
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: PartnerSettingsMsg.ClickedRevokeKey({
                              keyId: KeyId.make(keyId),
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children("Revoke"),
                      ),
                  ),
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
                  h.input
                    .attrs({ placeholder: "Skill name", required: "", type: "text" })
                    .class(inputClasses)
                    .value(model.name)
                    .on("input", ({ value }) => AgentSettingsMsg.ChangedName({ value })),
                  h.select
                    .class(selectClasses)
                    .value(model.scope)
                    .on("change", ({ value }) =>
                      AgentSettingsMsg.ChangedScope({
                        scope: value === "workspace" ? "workspace" : "personal",
                      }),
                    )
                    .children(
                      h.option.attr("value", "personal").children("Personal"),
                      h.option.attr("value", "workspace").children("Workspace"),
                    ),
                ),
                h.textarea
                  .attrs({
                    placeholder: "Skill instructions for the agent",
                    required: "",
                    rows: "3",
                  })
                  .class(textareaClasses)
                  .value(model.instructions)
                  .on("input", ({ value }) => AgentSettingsMsg.ChangedInstructions({ value })),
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
