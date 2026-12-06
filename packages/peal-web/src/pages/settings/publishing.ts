import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2 } from "lucide";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSkeleton,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { PublishingUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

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
              : h.div.class("flex min-h-15 flex-col gap-2 px-4 py-3 text-ui").children(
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
                      ariaLabel: tr.t("Tags.deleteTitle", { name: sig.name }),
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

export const retryShelfCmd = Command.make(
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
            AllocateIdCommand.make({ prefix: "sig" }).pipe(
              Command.map((signatureId) => SignaturesMsg.AllocatedId({ signatureId })),
            ),
          ),
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        name: "",
        pendingId: null,
        submitting: false,
        text: "",
      }).run(
        ShowToastCommand.make({
          id: "signature-saved",
          title: tr.t("Signatures.listTitle"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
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
                uiInput(h, {
                  onUpdate: (value) => SignaturesMsg.ChangedName({ value }),
                  placeholder: tr.t("Signatures.name"),
                  required: true,
                  type: "text",
                  value: model.name,
                }),
                uiTextarea(h, {
                  onUpdate: (value) => SignaturesMsg.ChangedText({ value }),
                  placeholder: tr.t("Signatures.text"),
                  required: true,
                  rows: 3,
                  value: model.text,
                }),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting,
                    size: "sm",
                    type: "submit",
                    variant: "brand",
                  }).children(tr.t("Tags.save")),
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
              ? uiEmptyState(h, { title: tr.t("Signatures.empty") })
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
              : h.div.class("flex min-h-15 flex-col gap-2 px-4 py-3 text-ui").children(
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

export const ShelfListMsg = UiSchema.TaggedEnum({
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
              ? uiEmptyState(h, { title: tr.t("ChannelSets.empty") })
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
