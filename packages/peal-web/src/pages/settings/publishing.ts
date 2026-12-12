import { Exit, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Pencil, Plus, Trash2 } from "lucide";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { limits } from "peal-domain-publishing/Saved/Saved.aggregate";
import { isDefaultSignature } from "peal-domain-publishing/Saved/Shelf.view";
import {
  maxSocialAccountsPerSet,
  SetOptions,
} from "peal-domain-publishing/Set/CreateSocialAccountSet.command";
import { SocialAccountSetId } from "peal-domain-publishing/Set/SocialAccountSet.id";
import { maxSignatureLength } from "peal-domain-publishing/Signature/CreateSignature.command";
import type { Scope as DomainSignatureScope } from "peal-domain-publishing/Signature/CreateSignature.command";
import { SignatureId } from "peal-domain-publishing/Signature/Signature.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import {
  emptyBlogsIllustration,
  emptyChannelsIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiInput,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsTitle,
  uiSkeleton,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import {
  commandFailureAlert,
  denialKindOf,
  readFailureAlert,
  readFailureOf,
} from "#api/ui-errors.ts";
import type { AnyCommandFailure } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import {
  appliedSet,
  channelSetDetailsOf,
  connectedChannels,
  editableChannelIds,
  missingChannels,
  withChannel,
} from "#channel-sets/selection.ts";
import type { ChannelSet } from "#channel-sets/selection.ts";
import { channelsOf } from "#channels/accounts.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import { socialChannelsOf } from "#posts/shapes.ts";
import type { ChannelOptions, SocialChannel } from "#posts/shapes.ts";
import type { Locale } from "#routes.ts";
import { savedItemErrorOf } from "#settings/saved-item-error.ts";
import {
  defaultSignatures,
  emptySignatureDraft,
  platformOf,
  ScopeKindSchema,
  signatureDetailsOf,
  signatureDraftOf,
} from "#signatures/draft.ts";
import type { ScopeKind, Signature, SignatureDraft, SignatureScope } from "#signatures/draft.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

// ---------------------------------------------------------------------------
// Shared saved-item helpers (used by publishing, automations & tags settings)
// ---------------------------------------------------------------------------

export type SavedItemKind = "channelSet" | "queue" | "signature" | "tag";

/**
 * Renders a saved-item command failure using `#settings/saved-item-error.ts`
 * (`SavedItems.errors.*`) for recognised domain refusals, falling back to
 * `commandFailureAlert` for Unknown retries, TimedOut, session/2FA denials,
 * or unmapped rejections.
 */
export const savedItemFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly inQueue?: boolean | undefined;
    readonly kind: SavedItemKind;
    readonly locale: Locale;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly tr: Translator;
    readonly workspaceId?: string | undefined;
  },
) => {
  const { inQueue = false, kind, locale, onRetry, tr, workspaceId } = options;
  const refusal =
    failure._tag === "Rejected"
      ? failure.rejection
      : failure._tag === "Denied" && denialKindOf(failure) === "none"
        ? failure.error
        : null;

  const mapped = refusal === null ? Option.none() : savedItemErrorOf(Exit.fail(refusal), inQueue);

  if (Option.isSome(mapped) && mapped.value.key !== "unknown") {
    const err = mapped.value;
    const description =
      err.key === "tooMany"
        ? tr.t("SavedItems.errors.tooMany", { allowed: err.allowed, kind })
        : err.key === "invalid" || err.key === "nameTaken" || err.key === "notFound"
          ? tr.t(`SavedItems.errors.${err.key}`, { kind })
          : tr.t(`SavedItems.errors.${err.key}`);

    return uiAlert(h, { description, variant: "destructive" });
  }

  return commandFailureAlert(h, failure, { locale, onRetry, tr, workspaceId });
};

/** Reads the workspace's connected publishing channels from a live Roster query. */
export const rosterSocialChannelsOf = (
  roster: AsyncResult.AsyncResult<
    { readonly state: Option.Option<Parameters<typeof channelsOf>[0]> },
    unknown
  >,
): readonly SocialChannel[] =>
  Option.match(AsyncResult.value(roster), {
    onNone: () => [],
    onSome: (snap) =>
      Option.match(snap.state, {
        onNone: () => [],
        onSome: (state) => socialChannelsOf(channelsOf(state)),
      }),
  });

export const retryShelfCmd = Command.make(
  "SettingsMore/RetryShelf",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => PublishingUI.Shelf.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const ShelfListMsg = UiSchema.TaggedEnum({
  ClickedRetryRead: {},
});

// ---------------------------------------------------------------------------
// 2. Signatures (/settings/signatures) — Shelf + SignatureCard + CRUD
// ---------------------------------------------------------------------------

const decodeScopeKind = Schema.decodeUnknownOption(ScopeKindSchema);

const domainScopeToDraft = (scope: DomainSignatureScope): SignatureScope =>
  scope._tag === "socialAccount" ? { _tag: "channel", channelId: scope.socialAccountId } : scope;

const draftScopeToDomain = (scope: SignatureScope): DomainSignatureScope =>
  scope._tag === "channel"
    ? { _tag: "socialAccount", socialAccountId: SocialAccountId.make(scope.channelId) }
    : scope;

const signatureDraftFromFields = (fields: {
  readonly channelId: string;
  readonly isDefault: boolean;
  readonly name: string;
  readonly platform: PlatformName | null;
  readonly scope: ScopeKind;
  readonly text: string;
}): SignatureDraft => ({
  channelId: fields.channelId,
  isDefault: fields.isDefault,
  name: fields.name,
  platform: fields.platform ?? undefined,
  scope: fields.scope,
  text: fields.text,
});

const signatureScopeLabel = (
  tr: Translator,
  scope: SignatureScope,
  channels: readonly SocialChannel[],
): string => {
  if (scope._tag === "workspace") {
    return tr.t("Signatures.scopeWorkspace");
  }

  if (scope._tag === "platform") {
    return tr.t("Signatures.scopePlatform", {
      platform: tr.t("ChannelsPage.platform", { platform: scope.platform }),
    });
  }

  const found = channels.find((channel) => channel.id === scope.channelId);

  return found === undefined
    ? tr.t("Signatures.scopeChannelGone")
    : tr.t("Signatures.scopeChannel", {
        handle: channelTitle(found),
        platform: tr.t("ChannelsPage.platform", { platform: found.platform }),
      });
};

const SignatureRowError = Schema.Union([
  PublishingUI.ChangeSignature.error,
  PublishingUI.RemoveSignature.error,
]);

const SignatureSelectFieldSchema = Schema.Literals(["scope", "platform", "channel"]);

const SignatureRowMsg = UiSchema.TaggedEnum({
  ChangedChannelId: { value: Schema.String },
  ChangedIsDefault: { checked: Schema.Boolean },
  ChangedName: { value: Schema.String },
  ChangedPlatform: { value: Schema.String },
  ChangedScope: { scope: ScopeKindSchema },
  ChangedText: { value: Schema.String },
  ClickedCancelEdit: {},
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStartEdit: {
    channelId: Schema.String,
    isDefault: Schema.Boolean,
    name: Schema.String,
    platform: Schema.NullOr(PlatformName),
    scope: ScopeKindSchema,
    text: Schema.String,
  },
  ClosedSelect: { field: SignatureSelectFieldSchema },
  Done: { toastKey: Schema.Literals(["Signatures.saved", "Signatures.deleted"]) },
  Failed: { error: SignatureRowError },
  OpenedSelect: { field: SignatureSelectFieldSchema },
  SubmittedEdit: {},
});

const SignatureCardRow = Html.component({
  message: SignatureRowMsg,
  model: Schema.Struct({
    editChannelId: Schema.String,
    editing: Schema.Boolean,
    editIsDefault: Schema.Boolean,
    editName: Schema.String,
    editPlatform: Schema.NullOr(PlatformName),
    editScope: ScopeKindSchema,
    editText: Schema.String,
    failure: Schema.NullOr(SignatureRowError),
    lastAction: Schema.NullOr(Schema.Literals(["change", "remove"])),
    openSelect: Schema.NullOr(SignatureSelectFieldSchema),
    submitting: Schema.Boolean,
  }),
  name: "SignatureCardRow",
  props: Schema.Struct({
    isDefault: Schema.Boolean,
    locale: LocaleSchema,
    signatureId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: SignatureId.make(props.signatureId) }),
      query: PublishingUI.SignatureCard,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
  restore: (model) => ({ ...model, openSelect: null, submitting: false }),
}).make({
  init: () => ({
    editChannelId: emptySignatureDraft.channelId,
    editing: false,
    editIsDefault: emptySignatureDraft.isDefault,
    editName: emptySignatureDraft.name,
    editPlatform: null,
    editScope: emptySignatureDraft.scope,
    editText: emptySignatureDraft.text,
    failure: null,
    lastAction: null,
    openSelect: null,
    submitting: false,
  }),
  update: {
    ChangedChannelId: ($, { value }) =>
      $.evolve({ editChannelId: value, failure: null, openSelect: null }),
    ChangedIsDefault: ($, { checked }) => $.evolve({ editIsDefault: checked, failure: null }),
    ChangedName: ($, { value }) => $.evolve({ editName: value, failure: null }),
    ChangedPlatform: ($, { value }) =>
      $.evolve({
        editPlatform: Option.getOrNull(platformOf(value)),
        failure: null,
        openSelect: null,
      }),
    ChangedScope: ($, { scope }) => $.evolve({ editScope: scope, failure: null, openSelect: null }),
    ChangedText: ($, { value }) => $.evolve({ editText: value, failure: null }),
    ClickedCancelEdit: ($) => $.evolve({ editing: false, failure: null, openSelect: null }),
    ClickedRemove: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "remove" as const, submitting: true }).run(
            PublishingUI.RemoveSignature.make({
              input: { signatureId: SignatureId.make($.props.signatureId) },
            }).pipe(
              Command.match({
                onFailure: (error) => SignatureRowMsg.Failed({ error }),
                onSuccess: () => SignatureRowMsg.Done({ toastKey: "Signatures.deleted" }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "remove") {
        return $.evolve({ failure: null, submitting: true }).run(
          PublishingUI.RemoveSignature.make({
            commandId,
            input: { signatureId: SignatureId.make($.props.signatureId) },
          }).pipe(
            Command.match({
              onFailure: (error) => SignatureRowMsg.Failed({ error }),
              onSuccess: () => SignatureRowMsg.Done({ toastKey: "Signatures.deleted" }),
            }),
          ),
        );
      }

      const details = signatureDetailsOf(
        signatureDraftFromFields({
          channelId: $.model.editChannelId,
          isDefault: $.model.editIsDefault,
          name: $.model.editName,
          platform: $.model.editPlatform,
          scope: $.model.editScope,
          text: $.model.editText,
        }),
      );

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.ChangeSignature.make({
          commandId,
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            scope: draftScopeToDomain(details.value.scope),
            signatureId: SignatureId.make($.props.signatureId),
            text: details.value.text,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SignatureRowMsg.Failed({ error }),
            onSuccess: () => SignatureRowMsg.Done({ toastKey: "Signatures.saved" }),
          }),
        ),
      );
    },
    ClickedStartEdit: ($, { channelId, isDefault, name, platform, scope, text }) =>
      $.evolve({
        editChannelId: channelId,
        editing: true,
        editIsDefault: isDefault,
        editName: name,
        editPlatform: platform,
        editScope: scope,
        editText: text,
        failure: null,
        openSelect: null,
      }),
    ClosedSelect: ($, { field }) =>
      $.model.openSelect === field ? $.evolve({ openSelect: null }) : $.model,
    Done: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        editing: false,
        failure: null,
        lastAction: null,
        openSelect: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `signature-row-${$.props.signatureId}`,
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    OpenedSelect: ($, { field }) => $.evolve({ openSelect: field }),
    SubmittedEdit: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const details = signatureDetailsOf(
        signatureDraftFromFields({
          channelId: $.model.editChannelId,
          isDefault: $.model.editIsDefault,
          name: $.model.editName,
          platform: $.model.editPlatform,
          scope: $.model.editScope,
          text: $.model.editText,
        }),
      );

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, lastAction: "change" as const, submitting: true }).run(
        PublishingUI.ChangeSignature.make({
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            scope: draftScopeToDomain(details.value.scope),
            signatureId: SignatureId.make($.props.signatureId),
            text: details.value.text,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SignatureRowMsg.Failed({ error }),
            onSuccess: () => SignatureRowMsg.Done({ toastKey: "Signatures.saved" }),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () =>
        h.div.class("px-4 py-3 text-ui-xs text-muted-foreground").children(h.props.signatureId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (sig) => {
            if (sig._tag !== "Kept") {
              return h.div.class("hidden");
            }

            const signature: Signature = {
              id: h.props.signatureId,
              isDefault: h.props.isDefault,
              name: sig.name,
              scope: domainScopeToDraft(sig.scope),
              text: sig.text,
            };
            const isDefault = defaultSignatures([signature]).length > 0;
            const editDraft = signatureDraftFromFields({
              channelId: model.editChannelId,
              isDefault: model.editIsDefault,
              name: model.editName,
              platform: model.editPlatform,
              scope: model.editScope,
              text: model.editText,
            });
            const editValid = Option.isSome(signatureDetailsOf(editDraft));
            const scopeOptions = ScopeKindSchema.literals.map((scope) => ({
              label: tr.t("Signatures.scopeOption", { scope }),
              value: scope,
            }));
            const platformOptions = PlatformName.literals.map((platform) => ({
              label: tr.t("ChannelsPage.platform", { platform }),
              value: platform,
            }));
            const channelOptions = channels.map((channel) => ({
              label: `${channelTitle(channel)} (${tr.t("ChannelsPage.platform", { platform: channel.platform })})`,
              value: channel.id,
            }));

            return h.div.class("flex min-h-15 flex-col gap-2 px-4 py-3 text-ui").children(
              model.failure !== null &&
                savedItemFailureAlert(h, model.failure, {
                  kind: "signature",
                  locale: h.props.locale,
                  onRetry: (commandId) => SignatureRowMsg.ClickedRetryCommand({ commandId }),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              model.editing
                ? h.form
                    .on("submit", () => SignatureRowMsg.SubmittedEdit(), { preventDefault: true })
                    .class("flex flex-col gap-3")
                    .children(
                      uiInput(h, {
                        ariaLabel: tr.t("Signatures.name"),
                        onUpdate: (value) => SignatureRowMsg.ChangedName({ value }),
                        placeholder: tr.t("Signatures.name"),
                        required: true,
                        type: "text",
                        value: model.editName,
                      }),
                      h.div.class("flex flex-col gap-1").children(
                        uiTextarea(h, {
                          ariaLabel: tr.t("Signatures.text"),
                          onUpdate: (value) => SignatureRowMsg.ChangedText({ value }),
                          placeholder: tr.t("Signatures.text"),
                          required: true,
                          rows: 3,
                          value: model.editText,
                        }),
                        h.p.class("text-ui-xs text-ink-tertiary").children(
                          tr.t("Signatures.textCount", {
                            count: model.editText.trim().length,
                            max: maxSignatureLength,
                          }),
                        ),
                      ),
                      h.div.class("grid gap-2 sm:grid-cols-2").children(
                        uiSelect(h, {
                          ariaLabel: tr.t("Signatures.scope"),
                          items: scopeOptions,
                          key: `signature-edit-scope-${h.props.signatureId}`,
                          onChange: (value) =>
                            SignatureRowMsg.ChangedScope({
                              scope: Option.getOrElse(
                                decodeScopeKind(value),
                                () => model.editScope,
                              ),
                            }),
                          onClose: () => SignatureRowMsg.ClosedSelect({ field: "scope" }),
                          onOpen: () => SignatureRowMsg.OpenedSelect({ field: "scope" }),
                          open: model.openSelect === "scope",
                          size: "sm",
                          value: model.editScope,
                        }),
                        model.editScope === "platform" &&
                          uiSelect(h, {
                            ariaLabel: tr.t("Signatures.platform"),
                            items: platformOptions,
                            key: `signature-edit-platform-${h.props.signatureId}`,
                            onChange: (value) => SignatureRowMsg.ChangedPlatform({ value }),
                            onClose: () => SignatureRowMsg.ClosedSelect({ field: "platform" }),
                            onOpen: () => SignatureRowMsg.OpenedSelect({ field: "platform" }),
                            open: model.openSelect === "platform",
                            placeholder: tr.t("Signatures.choosePlatform"),
                            size: "sm",
                            value: model.editPlatform ?? "",
                          }),
                        model.editScope === "channel" &&
                          (channels.length === 0
                            ? h.p
                                .class("self-center text-ui-xs text-muted-foreground")
                                .children(tr.t("Signatures.noChannels"))
                            : uiSelect(h, {
                                ariaLabel: tr.t("Signatures.channel"),
                                items: channelOptions,
                                key: `signature-edit-channel-${h.props.signatureId}`,
                                onChange: (value) => SignatureRowMsg.ChangedChannelId({ value }),
                                onClose: () => SignatureRowMsg.ClosedSelect({ field: "channel" }),
                                onOpen: () => SignatureRowMsg.OpenedSelect({ field: "channel" }),
                                open: model.openSelect === "channel",
                                placeholder: tr.t("Signatures.chooseChannel"),
                                size: "sm",
                                value: model.editChannelId,
                              })),
                      ),
                      h.div.class("flex items-center gap-2").children(
                        uiCheckbox(h, {
                          ariaLabel: tr.t("Signatures.isDefault"),
                          checked: model.editIsDefault,
                          id: `signature-edit-default-${h.props.signatureId}`,
                          onToggle: (checked) => SignatureRowMsg.ChangedIsDefault({ checked }),
                        }),
                        h.label
                          .attr("for", `signature-edit-default-${h.props.signatureId}`)
                          .class("text-ui-xs text-foreground")
                          .children(tr.t("Signatures.isDefault")),
                      ),
                      h.div.class("flex justify-end gap-2").children(
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: SignatureRowMsg.ClickedCancelEdit(),
                          size: "xs",
                          variant: "ghost",
                        }).children(tr.t("TwoStep.cancel")),
                        uiButton(h, {
                          disabled: model.submitting || !editValid,
                          size: "xs",
                          type: "submit",
                          variant: "brand",
                        }).children(tr.t("Signatures.save")),
                      ),
                    )
                : h.div.class("flex items-start justify-between gap-2").children(
                    h.div
                      .class("min-w-0 flex-1 space-y-1")
                      .children(
                        h.div
                          .class("flex flex-wrap items-center gap-1.5")
                          .children(
                            h.p.class("font-medium text-foreground").children(signature.name),
                            isDefault && uiBadge(h, tr.t("Signatures.defaultBadge"), "brand"),
                            uiBadge(
                              h,
                              signatureScopeLabel(tr, signature.scope, channels),
                              "secondary",
                            ),
                          ),
                        h.p
                          .class(
                            "whitespace-pre-wrap text-ui-xs leading-copy text-muted-foreground",
                          )
                          .children(signature.text),
                      ),
                    h.div.class("flex shrink-0 items-center gap-1").children(
                      uiButton(h, {
                        ariaLabel: tr.t("Signatures.edit"),
                        disabled: model.submitting,
                        onPress: (() => {
                          const draft = signatureDraftOf(signature);

                          return SignatureRowMsg.ClickedStartEdit({
                            channelId: draft.channelId,
                            isDefault: draft.isDefault,
                            name: draft.name,
                            platform: draft.platform ?? null,
                            scope: draft.scope,
                            text: draft.text,
                          });
                        })(),
                        size: "icon-sm",
                        variant: "ghost",
                      }).children(icon(h, Pencil, "size-3.5")),
                      uiButton(h, {
                        ariaLabel: tr.t("Signatures.deleteTitle", { name: signature.name }),
                        disabled: model.submitting,
                        onPress: SignatureRowMsg.ClickedRemove(),
                        size: "icon-sm",
                        variant: "ghost",
                      }).children(icon(h, Trash2, "size-3.5")),
                    ),
                  ),
            );
          },
        }),
    });
  },
});

const SignaturesMsg = UiSchema.TaggedEnum({
  AllocatedId: { signatureId: Schema.String },
  ChangedChannelId: { value: Schema.String },
  ChangedIsDefault: { checked: Schema.Boolean },
  ChangedName: { value: Schema.String },
  ChangedPlatform: { value: Schema.String },
  ChangedScope: { scope: ScopeKindSchema },
  ChangedText: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedSelect: { field: SignatureSelectFieldSchema },
  Failed: { error: PublishingUI.CreateSignature.error },
  OpenedSelect: { field: SignatureSelectFieldSchema },
  Submitted: {},
  Succeeded: {},
});

export const SignaturesSettingsPage = Html.component({
  message: SignaturesMsg,
  model: Schema.Struct({
    channelId: Schema.String,
    failure: Schema.NullOr(PublishingUI.CreateSignature.error),
    isDefault: Schema.Boolean,
    name: Schema.String,
    openSelect: Schema.NullOr(SignatureSelectFieldSchema),
    pendingId: Schema.NullOr(Schema.String),
    platform: Schema.NullOr(PlatformName),
    scope: ScopeKindSchema,
    submitting: Schema.Boolean,
    text: Schema.String,
  }),
  name: "SignaturesSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
  restore: (model) => ({ ...model, openSelect: null, submitting: false }),
}).make({
  init: () => ({
    channelId: emptySignatureDraft.channelId,
    failure: null,
    isDefault: emptySignatureDraft.isDefault,
    name: emptySignatureDraft.name,
    openSelect: null,
    pendingId: null,
    platform: null,
    scope: emptySignatureDraft.scope,
    submitting: false,
    text: emptySignatureDraft.text,
  }),
  update: {
    AllocatedId: ($, { signatureId }) => {
      const details = signatureDetailsOf(signatureDraftFromFields($.model));

      if (Option.isNone(details)) {
        return $.evolve({ pendingId: null, submitting: false });
      }

      return $.evolve({ pendingId: signatureId, submitting: true }).run(
        PublishingUI.CreateSignature.make({
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            scope: draftScopeToDomain(details.value.scope),
            signatureId: SignatureId.make(signatureId),
            text: details.value.text,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SignaturesMsg.Failed({ error }),
            onSuccess: () => SignaturesMsg.Succeeded(),
          }),
        ),
      );
    },
    ChangedChannelId: ($, { value }) =>
      $.evolve({ channelId: value, failure: null, openSelect: null }),
    ChangedIsDefault: ($, { checked }) => $.evolve({ failure: null, isDefault: checked }),
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ChangedPlatform: ($, { value }) =>
      $.evolve({
        failure: null,
        openSelect: null,
        platform: Option.getOrNull(platformOf(value)),
      }),
    ChangedScope: ($, { scope }) => $.evolve({ failure: null, openSelect: null, scope }),
    ChangedText: ($, { value }) => $.evolve({ failure: null, text: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.pendingId === null) {
        return $.model;
      }

      const details = signatureDetailsOf(signatureDraftFromFields($.model));

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.CreateSignature.make({
          commandId,
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            scope: draftScopeToDomain(details.value.scope),
            signatureId: SignatureId.make($.model.pendingId),
            text: details.value.text,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SignaturesMsg.Failed({ error }),
            onSuccess: () => SignaturesMsg.Succeeded(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClosedSelect: ($, { field }) =>
      $.model.openSelect === field ? $.evolve({ openSelect: null }) : $.model,
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    OpenedSelect: ($, { field }) => $.evolve({ openSelect: field }),
    Submitted: ($) => {
      if (
        $.model.submitting ||
        Option.isNone(signatureDetailsOf(signatureDraftFromFields($.model)))
      ) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "sig" }).pipe(
          Command.map((signatureId) => SignaturesMsg.AllocatedId({ signatureId })),
        ),
      );
    },
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        channelId: emptySignatureDraft.channelId,
        failure: null,
        isDefault: emptySignatureDraft.isDefault,
        name: emptySignatureDraft.name,
        openSelect: null,
        pendingId: null,
        platform: null,
        scope: emptySignatureDraft.scope,
        submitting: false,
        text: emptySignatureDraft.text,
      }).run(
        ShowToastCommand.make({
          id: "signature-saved",
          title: tr.t("Signatures.created"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);
    const draft = signatureDraftFromFields(model);
    const canSubmit = Option.isSome(signatureDetailsOf(draft));
    const scopeOptions = ScopeKindSchema.literals.map((scope) => ({
      label: tr.t("Signatures.scopeOption", { scope }),
      value: scope,
    }));
    const platformOptions = PlatformName.literals.map((platform) => ({
      label: tr.t("ChannelsPage.platform", { platform }),
      value: platform,
    }));
    const channelOptions = channels.map((channel) => ({
      label: `${channelTitle(channel)} (${tr.t("ChannelsPage.platform", { platform: channel.platform })})`,
      value: channel.id,
    }));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        savedItemFailureAlert(h, model.failure, {
          kind: "signature",
          locale: h.props.locale,
          onRetry: (commandId) => SignaturesMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.signatures") }),
      uiSettingsGroup(
        h,
        {
          description: `${tr.t("Signatures.description")} ${tr.t("Signatures.rules", { max: limits.signature })}`,
          title: tr.t("Signatures.createTitle"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => SignaturesMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "signature-name")
                    .class(labelClasses)
                    .children(tr.t("Signatures.name")),
                  uiInput(h, {
                    id: "signature-name",
                    onUpdate: (value) => SignaturesMsg.ChangedName({ value }),
                    placeholder: tr.t("Signatures.name"),
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                  h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Signatures.nameHint")),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "signature-text")
                    .class(labelClasses)
                    .children(tr.t("Signatures.text")),
                  uiTextarea(h, {
                    id: "signature-text",
                    onUpdate: (value) => SignaturesMsg.ChangedText({ value }),
                    placeholder: tr.t("Signatures.text"),
                    required: true,
                    rows: 3,
                    value: model.text,
                  }),
                  h.p.class("text-ui-xs text-ink-tertiary").children(
                    tr.t("Signatures.textCount", {
                      count: model.text.trim().length,
                      max: maxSignatureLength,
                    }),
                  ),
                ),
                h.div.class("grid gap-3 sm:grid-cols-2").children(
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "signature-scope")
                      .class(labelClasses)
                      .children(tr.t("Signatures.scope")),
                    uiSelect(h, {
                      ariaLabel: tr.t("Signatures.scope"),
                      id: "signature-scope",
                      items: scopeOptions,
                      key: "signature-create-scope",
                      onChange: (value) =>
                        SignaturesMsg.ChangedScope({
                          scope: Option.getOrElse(decodeScopeKind(value), () => model.scope),
                        }),
                      onClose: () => SignaturesMsg.ClosedSelect({ field: "scope" }),
                      onOpen: () => SignaturesMsg.OpenedSelect({ field: "scope" }),
                      open: model.openSelect === "scope",
                      size: "sm",
                      value: model.scope,
                    }),
                  ),
                  model.scope === "platform" &&
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "signature-platform")
                        .class(labelClasses)
                        .children(tr.t("Signatures.platform")),
                      uiSelect(h, {
                        ariaLabel: tr.t("Signatures.platform"),
                        id: "signature-platform",
                        items: platformOptions,
                        key: "signature-create-platform",
                        onChange: (value) => SignaturesMsg.ChangedPlatform({ value }),
                        onClose: () => SignaturesMsg.ClosedSelect({ field: "platform" }),
                        onOpen: () => SignaturesMsg.OpenedSelect({ field: "platform" }),
                        open: model.openSelect === "platform",
                        placeholder: tr.t("Signatures.choosePlatform"),
                        size: "sm",
                        value: model.platform ?? "",
                      }),
                    ),
                  model.scope === "channel" &&
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "signature-channel")
                        .class(labelClasses)
                        .children(tr.t("Signatures.channel")),
                      channels.length === 0
                        ? h.p
                            .class("text-ui-xs text-muted-foreground")
                            .children(tr.t("Signatures.noChannels"))
                        : uiSelect(h, {
                            ariaLabel: tr.t("Signatures.channel"),
                            id: "signature-channel",
                            items: channelOptions,
                            key: "signature-create-channel",
                            onChange: (value) => SignaturesMsg.ChangedChannelId({ value }),
                            onClose: () => SignaturesMsg.ClosedSelect({ field: "channel" }),
                            onOpen: () => SignaturesMsg.OpenedSelect({ field: "channel" }),
                            open: model.openSelect === "channel",
                            placeholder: tr.t("Signatures.chooseChannel"),
                            size: "sm",
                            value: model.channelId,
                          }),
                    ),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.div.class("flex items-center gap-2").children(
                    uiCheckbox(h, {
                      ariaLabel: tr.t("Signatures.isDefault"),
                      checked: model.isDefault,
                      id: "signature-default",
                      onToggle: (checked) => SignaturesMsg.ChangedIsDefault({ checked }),
                    }),
                    h.label
                      .attr("for", "signature-default")
                      .class("text-ui text-foreground")
                      .children(tr.t("Signatures.isDefault")),
                  ),
                  h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Signatures.isDefaultHint")),
                ),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting || !canSubmit,
                    type: "submit",
                    variant: "brand",
                  }).children(
                    icon(h, Plus, "size-3.5"),
                    model.submitting ? tr.t("Signatures.creating") : tr.t("Signatures.create"),
                  ),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Signatures.listTitle") },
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
            const shelf = Option.getOrNull(snap.state);
            const ids = shelf === null ? [] : shelf.signature;

            return ids.length === 0
              ? uiEmptyState(h, {
                  headingLevel: 4,
                  illustration: emptyBlogsIllustration(h),
                  title: tr.t("Signatures.empty"),
                })
              : uiSettingsCard(
                  h,
                  ...ids.map((signatureId) =>
                    SignatureCardRow(h, {
                      key: `sig-${signatureId}`,
                      props: {
                        isDefault: shelf !== null && isDefaultSignature(shelf, signatureId),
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
// 3. Channel Sets (/settings/channel-sets) — Shelf + SetCard + CRUD
// ---------------------------------------------------------------------------

const SetOptionsJson = Schema.fromJsonString(SetOptions);
const encodeSetOptionsJson = Schema.encodeOption(SetOptionsJson);
const decodeSetOptionsJson = Schema.decodeUnknownOption(SetOptionsJson);

const decodeChannelOptionsFromJson = (json: string): readonly ChannelOptions[] =>
  Option.match(decodeSetOptionsJson(json), {
    onNone: () => [],
    onSome: (entries) =>
      entries.map((entry) => ({
        channelId: entry.socialAccountId,
        options: entry.options,
      })),
  });

const SetRowError = Schema.Union([
  PublishingUI.ChangeSocialAccountSet.error,
  PublishingUI.RemoveSocialAccountSet.error,
]);

const SetRowMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedCancelEdit: {},
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStartEdit: {
    channelIds: Schema.Array(Schema.String),
    name: Schema.String,
    optionsJson: Schema.String,
  },
  Done: { toastKey: Schema.Literals(["ChannelSets.saved", "ChannelSets.deleted"]) },
  Failed: { error: SetRowError },
  SubmittedEdit: {},
  ToggledChannel: { channelIds: Schema.Array(Schema.String) },
});

const SetCardRow = Html.component({
  message: SetRowMsg,
  model: Schema.Struct({
    editChannelIds: Schema.Array(Schema.String),
    editing: Schema.Boolean,
    editName: Schema.String,
    editOptionsJson: Schema.String,
    failure: Schema.NullOr(SetRowError),
    lastAction: Schema.NullOr(Schema.Literals(["change", "remove"])),
    submitting: Schema.Boolean,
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
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({
    editChannelIds: [],
    editing: false,
    editName: "",
    editOptionsJson: "[]",
    failure: null,
    lastAction: null,
    submitting: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ editName: value, failure: null }),
    ClickedCancelEdit: ($) => $.evolve({ editing: false, failure: null }),
    ClickedRemove: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "remove" as const, submitting: true }).run(
            PublishingUI.RemoveSocialAccountSet.make({
              input: { setId: SocialAccountSetId.make($.props.setId) },
            }).pipe(
              Command.match({
                onFailure: (error) => SetRowMsg.Failed({ error }),
                onSuccess: () => SetRowMsg.Done({ toastKey: "ChannelSets.deleted" }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "remove") {
        return $.evolve({ failure: null, submitting: true }).run(
          PublishingUI.RemoveSocialAccountSet.make({
            commandId,
            input: { setId: SocialAccountSetId.make($.props.setId) },
          }).pipe(
            Command.match({
              onFailure: (error) => SetRowMsg.Failed({ error }),
              onSuccess: () => SetRowMsg.Done({ toastKey: "ChannelSets.deleted" }),
            }),
          ),
        );
      }

      const details = channelSetDetailsOf(
        $.model.editName,
        $.model.editChannelIds,
        decodeChannelOptionsFromJson($.model.editOptionsJson),
      );

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.ChangeSocialAccountSet.make({
          commandId,
          input: {
            name: details.value.name,
            options: details.value.options.map((entry) => ({
              options: entry.options,
              socialAccountId: SocialAccountId.make(entry.channelId),
            })),
            setId: SocialAccountSetId.make($.props.setId),
            socialAccountIds: details.value.channelIds.map((id) => SocialAccountId.make(id)),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SetRowMsg.Failed({ error }),
            onSuccess: () => SetRowMsg.Done({ toastKey: "ChannelSets.saved" }),
          }),
        ),
      );
    },
    ClickedStartEdit: ($, { channelIds, name, optionsJson }) =>
      $.evolve({
        editChannelIds: [...channelIds],
        editing: true,
        editName: name,
        editOptionsJson: optionsJson,
        failure: null,
      }),
    Done: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        editing: false,
        failure: null,
        lastAction: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `channel-set-row-${$.props.setId}`,
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    SubmittedEdit: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const details = channelSetDetailsOf(
        $.model.editName,
        $.model.editChannelIds,
        decodeChannelOptionsFromJson($.model.editOptionsJson),
      );

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, lastAction: "change" as const, submitting: true }).run(
        PublishingUI.ChangeSocialAccountSet.make({
          input: {
            name: details.value.name,
            options: details.value.options.map((entry) => ({
              options: entry.options,
              socialAccountId: SocialAccountId.make(entry.channelId),
            })),
            setId: SocialAccountSetId.make($.props.setId),
            socialAccountIds: details.value.channelIds.map((id) => SocialAccountId.make(id)),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => SetRowMsg.Failed({ error }),
            onSuccess: () => SetRowMsg.Done({ toastKey: "ChannelSets.saved" }),
          }),
        ),
      );
    },
    ToggledChannel: ($, { channelIds }) =>
      $.evolve({ editChannelIds: [...channelIds], failure: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () =>
        h.div.class("px-4 py-3 text-ui-xs text-muted-foreground").children(h.props.setId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (set) => {
            if (set._tag !== "Kept") {
              return h.div.class("hidden");
            }

            const channelSet: ChannelSet = {
              channelIds: set.socialAccountIds,
              id: h.props.setId,
              name: set.name,
              options: set.options.map((entry) => ({
                channelId: entry.socialAccountId,
                options: entry.options,
              })),
            };
            const connected = connectedChannels(channelSet, channels);
            const missing = missingChannels(channelSet, channels);
            const preview = appliedSet(channelSet, channels);
            const editValid = Option.isSome(
              channelSetDetailsOf(
                model.editName,
                model.editChannelIds,
                decodeChannelOptionsFromJson(model.editOptionsJson),
              ),
            );

            return h.div.class("flex min-h-15 flex-col gap-2 px-4 py-3 text-ui").children(
              model.failure !== null &&
                savedItemFailureAlert(h, model.failure, {
                  kind: "channelSet",
                  locale: h.props.locale,
                  onRetry: (commandId) => SetRowMsg.ClickedRetryCommand({ commandId }),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              model.editing
                ? h.form
                    .on("submit", () => SetRowMsg.SubmittedEdit(), { preventDefault: true })
                    .class("flex flex-col gap-3")
                    .children(
                      uiInput(h, {
                        ariaLabel: tr.t("ChannelSets.name"),
                        onUpdate: (value) => SetRowMsg.ChangedName({ value }),
                        placeholder: tr.t("ChannelSets.name"),
                        required: true,
                        type: "text",
                        value: model.editName,
                      }),
                      missing.length > 0 &&
                        h.p
                          .class("text-ui-xs text-warning-text")
                          .children(tr.t("ChannelSets.editDrops", { count: missing.length })),
                      channels.length === 0
                        ? h.p
                            .class("text-ui-xs text-muted-foreground")
                            .children(tr.t("ChannelSets.noChannels"))
                        : h.div.class("flex flex-wrap gap-2").children(
                            ...channels.map((channel) => {
                              const checked = model.editChannelIds.includes(channel.id);
                              const id = `set-edit-${h.props.setId}-${channel.id}`;

                              return h.label
                                .key(channel.id)
                                .attr("for", id)
                                .class(
                                  "hairline inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/60 px-2.5 py-1 text-ui-xs text-foreground",
                                )
                                .children(
                                  uiCheckbox(h, {
                                    ariaLabel: channelTitle(channel),
                                    checked,
                                    id,
                                    onToggle: (next) =>
                                      SetRowMsg.ToggledChannel({
                                        channelIds: [
                                          ...withChannel(
                                            model.editChannelIds,
                                            channels,
                                            channel.id,
                                            next,
                                          ),
                                        ],
                                      }),
                                  }),
                                  platformMark(h, channel.platform, "size-3.5 shrink-0"),
                                  h.span.children(channelTitle(channel)),
                                );
                            }),
                          ),
                      h.div.class("flex justify-end gap-2").children(
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: SetRowMsg.ClickedCancelEdit(),
                          size: "xs",
                          variant: "ghost",
                        }).children(tr.t("TwoStep.cancel")),
                        uiButton(h, {
                          disabled: model.submitting || !editValid,
                          size: "xs",
                          type: "submit",
                          variant: "brand",
                        }).children(tr.t("ChannelSets.save")),
                      ),
                    )
                : h.div.class("flex flex-col gap-2").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.div.class("flex flex-wrap items-center gap-2").children(
                        h.span.class("font-medium text-foreground").children(channelSet.name),
                        uiBadge(
                          h,
                          tr.t("ChannelSets.pickerItem", {
                            count: preview.channelIds.length,
                            name: channelSet.name,
                          }),
                          "secondary",
                        ),
                      ),
                      h.div.class("flex shrink-0 items-center gap-1").children(
                        uiButton(h, {
                          ariaLabel: tr.t("ChannelSets.edit"),
                          disabled: model.submitting,
                          onPress: SetRowMsg.ClickedStartEdit({
                            channelIds: [...editableChannelIds(channelSet, channels)],
                            name: channelSet.name,
                            optionsJson: Option.getOrElse(
                              encodeSetOptionsJson(set.options),
                              () => "[]",
                            ),
                          }),
                          size: "icon-sm",
                          variant: "ghost",
                        }).children(icon(h, Pencil, "size-3.5")),
                        uiButton(h, {
                          ariaLabel: tr.t("ChannelSets.deleteTitle", { name: channelSet.name }),
                          disabled: model.submitting,
                          onPress: SetRowMsg.ClickedRemove(),
                          size: "icon-sm",
                          variant: "ghost",
                        }).children(icon(h, Trash2, "size-3.5")),
                      ),
                    ),
                    connected.length === 0
                      ? h.p
                          .class("text-ui-xs text-muted-foreground")
                          .children(tr.t("ChannelSets.noneLeft"))
                      : h.div
                          .attr(
                            "aria-label",
                            tr.t("ChannelSets.channelsOf", { name: channelSet.name }),
                          )
                          .class("flex flex-wrap items-center gap-1.5")
                          .children(
                            ...connected.map((channel) =>
                              h.span
                                .key(channel.id)
                                .class(
                                  "hairline inline-flex items-center gap-1 rounded-full bg-surface-2/60 px-2 py-0.5 text-ui-xs text-ink-muted",
                                )
                                .children(
                                  platformMark(h, channel.platform, "size-3 shrink-0"),
                                  channelTitle(channel),
                                ),
                            ),
                          ),
                    preview.dropped > 0 &&
                      h.p
                        .class("text-ui-xs text-warning-text")
                        .children(tr.t("ChannelSets.missing", { count: preview.dropped })),
                  ),
            );
          },
        }),
    });
  },
});

const ChannelSetsMsg = UiSchema.TaggedEnum({
  AllocatedId: { setId: Schema.String },
  ChangedName: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: PublishingUI.CreateSocialAccountSet.error },
  Submitted: {},
  Succeeded: {},
  ToggledChannel: { channelIds: Schema.Array(Schema.String) },
});

export const ChannelSetsSettingsPage = Html.component({
  message: ChannelSetsMsg,
  model: Schema.Struct({
    channelIds: Schema.Array(Schema.String),
    failure: Schema.NullOr(PublishingUI.CreateSocialAccountSet.error),
    name: Schema.String,
    pendingId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "ChannelSetsSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({
    channelIds: [],
    failure: null,
    name: "",
    pendingId: null,
    submitting: false,
  }),
  update: {
    AllocatedId: ($, { setId }) => {
      const details = channelSetDetailsOf($.model.name, $.model.channelIds, []);

      if (Option.isNone(details)) {
        return $.evolve({ pendingId: null, submitting: false });
      }

      return $.evolve({ pendingId: setId, submitting: true }).run(
        PublishingUI.CreateSocialAccountSet.make({
          input: {
            name: details.value.name,
            options: [],
            setId: SocialAccountSetId.make(setId),
            socialAccountIds: details.value.channelIds.map((id) => SocialAccountId.make(id)),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ChannelSetsMsg.Failed({ error }),
            onSuccess: () => ChannelSetsMsg.Succeeded(),
          }),
        ),
      );
    },
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.pendingId === null) {
        return $.model;
      }

      const details = channelSetDetailsOf($.model.name, $.model.channelIds, []);

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.CreateSocialAccountSet.make({
          commandId,
          input: {
            name: details.value.name,
            options: [],
            setId: SocialAccountSetId.make($.model.pendingId),
            socialAccountIds: details.value.channelIds.map((id) => SocialAccountId.make(id)),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ChannelSetsMsg.Failed({ error }),
            onSuccess: () => ChannelSetsMsg.Succeeded(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Submitted: ($) => {
      if (
        $.model.submitting ||
        Option.isNone(channelSetDetailsOf($.model.name, $.model.channelIds, []))
      ) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "set" }).pipe(
          Command.map((setId) => ChannelSetsMsg.AllocatedId({ setId })),
        ),
      );
    },
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        channelIds: [],
        failure: null,
        name: "",
        pendingId: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: "channel-set-created",
          title: tr.t("ChannelSets.created"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ToggledChannel: ($, { channelIds }) => $.evolve({ channelIds: [...channelIds], failure: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);
    const canSubmit = Option.isSome(channelSetDetailsOf(model.name, model.channelIds, []));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        savedItemFailureAlert(h, model.failure, {
          kind: "channelSet",
          locale: h.props.locale,
          onRetry: (commandId) => ChannelSetsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.channelSets") }),
      uiSettingsGroup(
        h,
        {
          description: `${tr.t("ChannelSets.description")} ${tr.t("ChannelSets.rules", { max: limits.set })}`,
          title: tr.t("ChannelSets.createTitle"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => ChannelSetsMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "channel-set-name")
                    .class(labelClasses)
                    .children(tr.t("ChannelSets.name")),
                  uiInput(h, {
                    id: "channel-set-name",
                    onUpdate: (value) => ChannelSetsMsg.ChangedName({ value }),
                    placeholder: tr.t("ChannelSets.name"),
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class(labelClasses).children(tr.t("ChannelSets.channels")),
                  h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("ChannelSets.channelsHint", { max: maxSocialAccountsPerSet })),
                  channels.length === 0
                    ? h.p
                        .class("text-ui-xs text-muted-foreground")
                        .children(tr.t("ChannelSets.noChannels"))
                    : h.div.class("flex flex-wrap gap-2").children(
                        ...channels.map((channel) => {
                          const checked = model.channelIds.includes(channel.id);
                          const id = `channel-set-create-${channel.id}`;

                          return h.label
                            .key(channel.id)
                            .attr("for", id)
                            .class(
                              "hairline inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/60 px-2.5 py-1 text-ui-xs text-foreground",
                            )
                            .children(
                              uiCheckbox(h, {
                                ariaLabel: channelTitle(channel),
                                checked,
                                id,
                                onToggle: (next) =>
                                  ChannelSetsMsg.ToggledChannel({
                                    channelIds: [
                                      ...withChannel(model.channelIds, channels, channel.id, next),
                                    ],
                                  }),
                              }),
                              platformMark(h, channel.platform, "size-3.5 shrink-0"),
                              h.span.children(channelTitle(channel)),
                            );
                        }),
                      ),
                ),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting || !canSubmit,
                    type: "submit",
                    variant: "brand",
                  }).children(
                    icon(h, Plus, "size-3.5"),
                    model.submitting ? tr.t("ChannelSets.creating") : tr.t("ChannelSets.create"),
                  ),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("ChannelSets.listTitle") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ChannelSetsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, { onNone: () => [], onSome: (s) => s.set });

            return ids.length === 0
              ? uiEmptyState(h, {
                  headingLevel: 4,
                  illustration: emptyChannelsIllustration(h),
                  title: tr.t("ChannelSets.empty"),
                })
              : uiSettingsCard(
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
