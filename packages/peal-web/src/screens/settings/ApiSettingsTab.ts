import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, KeyRound, Send, Trash2, Webhook, X } from "lucide";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { readAnalytics } from "peal-domain-analytics/Permissions";
import { readMedia, uploadMedia } from "peal-domain-media/Grants";
import {
  createPosts,
  readPosts,
  schedulePosts,
  updatePosts,
} from "peal-domain-publishing/Permissions";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readSocialAccounts } from "peal-domain-social-accounts/Permissions";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { HELP_LINKS } from "#lib/support";
import {
  isMissingPermissionResult,
  matchSettingsCommand,
  outcomeToastMessage,
  queryDenialMsg,
  SettledFields,
  settingsResourceSection,
  SettingsTabEvents,
} from "#screens/settings/shared";
import { AccessUI, WebhooksUI } from "#sync/domain";
import { DenialTagSchema } from "#sync/refusals";
import { CreateApiKeyCommand, CreateWebhookEndpointCommand } from "#sync/rest";
import { Alert } from "#ui/alert";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Input } from "#ui/input";
import { ToastProvider, toastError } from "#ui/toast";
import { Toggle } from "#ui/toggle";

export const defaultApiKeyPermissions: ReadonlyArray<string> = [
  readPosts,
  createPosts,
  updatePosts,
  schedulePosts,
  readMedia,
  uploadMedia,
  readSocialAccounts,
  readAnalytics,
];

const commonWebhookEvents: ReadonlyArray<SubscribableType> = [
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.finished",
  "social_account.connected",
  "social_account.reconnect_needed",
  "media.ready",
  "comment.received",
  "message.received",
];

const isValidHttpsWebhookUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && parsed.hostname !== "";
  } catch {
    return false;
  }
};

const NewWebhookTestEventIdCommand = Command.make("peal/settings/NewTestEventId", {}, () =>
  Effect.sync(() => EventId.make(SecureRandom.uuidV4Unsafe())),
);

const InvalidateKeysCommand = Command.make("peal/settings/InvalidateKeys", {}, () =>
  AccessUI.Keys.invalidate(),
);

const InvalidateWebhooksCommand = Command.make("peal/settings/InvalidateWebhooks", {}, () =>
  WebhooksUI.Endpoints.invalidate(),
);

const ApiTabMsg = UiSchema.TaggedEnum({
  // API keys
  OpenedCreateKey: {},
  ClosedCreateKey: {},
  KeyNameChanged: { value: Schema.String },
  SubmittedCreateKey: {},
  KeyCreated: {
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedKeySecret: {},
  RequestedRevokeKey: { keyId: Schema.String },
  CancelledRevokeKey: {},
  ConfirmedRevokeKey: { keyId: KeyId },
  // Webhooks
  OpenedCreateWebhook: {},
  ClosedCreateWebhook: {},
  WebhookUrlChanged: { value: Schema.String },
  WebhookDescChanged: { value: Schema.String },
  ToggledWebhookEvent: { eventType: SubscribableType },
  SubmittedCreateWebhook: {},
  WebhookCreated: {
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedWebhookSecret: {},
  RequestedSendTestWebhook: { endpointId: EndpointId },
  PreparedTestEventId: { endpointId: EndpointId, eventId: EventId },
  RequestedDeleteWebhook: { endpointId: Schema.String },
  CancelledDeleteWebhook: {},
  ConfirmedDeleteWebhook: { endpointId: EndpointId },
  // Shared
  MutationSettled: SettledFields,
  DetectedDenial: { tag: DenialTagSchema },
});

/**
 * Unified API-first workspace settings tab combining API keys and Webhooks.
 * Displays calm resource cards with `Docs ↗` links, one-time secret banners,
 * and launches creation forms strictly inside `#ui/dialog` modals.
 */
export const ApiSettingsTab = Html.component({
  name: "ApiSettingsTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({
    createKeyOpen: Schema.Boolean,
    keyNameDraft: Schema.String,
    creatingKey: Schema.Boolean,
    revealedKeySecret: Schema.NullOr(Schema.Redacted(Schema.String)),
    confirmRevokeKeyId: Schema.NullOr(Schema.String),
    createWebhookOpen: Schema.Boolean,
    webhookUrlDraft: Schema.String,
    webhookDescDraft: Schema.String,
    webhookEventsDraft: Schema.Array(SubscribableType),
    creatingWebhook: Schema.Boolean,
    revealedWebhookSecret: Schema.NullOr(Schema.Redacted(Schema.String)),
    confirmDeleteWebhookId: Schema.NullOr(Schema.String),
  }),
  message: ApiTabMsg,
  events: SettingsTabEvents,
  queries: {
    keys: {
      query: AccessUI.Keys,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => ApiTabMsg.DetectedDenial({ tag })),
    },
    endpoints: {
      query: WebhooksUI.Endpoints,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => ApiTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({
    createKeyOpen: false,
    keyNameDraft: "",
    creatingKey: false,
    revealedKeySecret: null,
    confirmRevokeKeyId: null,
    createWebhookOpen: false,
    webhookUrlDraft: "",
    webhookDescDraft: "",
    webhookEventsDraft: ["post.published", "post.failed"],
    creatingWebhook: false,
    revealedWebhookSecret: null,
    confirmDeleteWebhookId: null,
  }),
  update: {
    OpenedCreateKey: ($) => $.evolve({ createKeyOpen: true, keyNameDraft: "" }),

    ClosedCreateKey: ($) =>
      $.model.creatingKey ? $.model : $.evolve({ createKeyOpen: false, keyNameDraft: "" }),

    KeyNameChanged: ($, { value }) => $.evolve({ keyNameDraft: value }),

    SubmittedCreateKey: ($) => {
      if ($.model.creatingKey) {
        return $.model;
      }
      const name = $.model.keyNameDraft.trim();
      if (name === "") {
        return $.send(ToastProvider, toastError("settings-error", t("settings.keys.invalidName")));
      }
      return $.evolve({ creatingKey: true }).run(
        CreateApiKeyCommand.make({
          workspaceId: $.props.workspaceId,
          name,
          permissions: [...defaultApiKeyPermissions],
          expiresAt: null,
        }).pipe(
          Command.map((res) =>
            res._tag === "Created"
              ? ApiTabMsg.KeyCreated({ secret: res.secret, error: null, denial: null })
              : ApiTabMsg.KeyCreated({ secret: null, error: res.message, denial: res.denial }),
          ),
        ),
      );
    },

    KeyCreated: ($, { secret, error, denial }) => {
      if (secret !== null) {
        return $.evolve({
          createKeyOpen: false,
          creatingKey: false,
          keyNameDraft: "",
          revealedKeySecret: secret,
        }).run(InvalidateKeysCommand.make({}).pipe(Command.asNoop));
      }
      const base = $.evolve({ creatingKey: false });
      if (denial !== null) {
        return base.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return error === null ? base : base.send(ToastProvider, toastError("settings-error", error));
    },

    DismissedKeySecret: ($) => $.evolve({ revealedKeySecret: null }),

    RequestedRevokeKey: ($, { keyId }) => $.evolve({ confirmRevokeKeyId: keyId }),

    CancelledRevokeKey: ($) => $.evolve({ confirmRevokeKeyId: null }),

    ConfirmedRevokeKey: ($, { keyId }) =>
      $.evolve({ confirmRevokeKeyId: null }).run(
        matchSettingsCommand(AccessUI.RevokeKey.make({ input: { keyId } }), (outcome) =>
          ApiTabMsg.MutationSettled(outcome),
        ),
      ),

    OpenedCreateWebhook: ($) =>
      $.evolve({
        createWebhookOpen: true,
        webhookUrlDraft: "",
        webhookDescDraft: "",
        webhookEventsDraft: ["post.published", "post.failed"],
      }),

    ClosedCreateWebhook: ($) =>
      $.model.creatingWebhook ? $.model : $.evolve({ createWebhookOpen: false }),

    WebhookUrlChanged: ($, { value }) => $.evolve({ webhookUrlDraft: value }),

    WebhookDescChanged: ($, { value }) => $.evolve({ webhookDescDraft: value }),

    ToggledWebhookEvent: ($, { eventType }) =>
      $.evolve({
        webhookEventsDraft: (cur) =>
          cur.includes(eventType) ? cur.filter((item) => item !== eventType) : [...cur, eventType],
      }),

    SubmittedCreateWebhook: ($) => {
      if ($.model.creatingWebhook) {
        return $.model;
      }
      const url = $.model.webhookUrlDraft.trim();
      if (!isValidHttpsWebhookUrl(url)) {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.webhooks.invalidUrl")),
        );
      }
      if ($.model.webhookEventsDraft.length === 0) {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.webhooks.missingEvents")),
        );
      }
      return $.evolve({ creatingWebhook: true }).run(
        CreateWebhookEndpointCommand.make({
          workspaceId: $.props.workspaceId,
          url,
          description: $.model.webhookDescDraft.trim(),
          eventTypes: [...$.model.webhookEventsDraft],
          enabled: true,
        }).pipe(
          Command.map((res) =>
            res._tag === "Created"
              ? ApiTabMsg.WebhookCreated({ secret: res.secret, error: null, denial: null })
              : ApiTabMsg.WebhookCreated({
                  secret: null,
                  error: res.message,
                  denial: res.denial,
                }),
          ),
        ),
      );
    },

    WebhookCreated: ($, { secret, error, denial }) => {
      if (secret !== null) {
        return $.evolve({
          createWebhookOpen: false,
          creatingWebhook: false,
          webhookUrlDraft: "",
          webhookDescDraft: "",
          revealedWebhookSecret: secret,
        }).run(InvalidateWebhooksCommand.make({}).pipe(Command.asNoop));
      }
      const base = $.evolve({ creatingWebhook: false });
      if (denial !== null) {
        return base.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return error === null ? base : base.send(ToastProvider, toastError("settings-error", error));
    },

    DismissedWebhookSecret: ($) => $.evolve({ revealedWebhookSecret: null }),

    RequestedSendTestWebhook: ($, { endpointId }) =>
      $.run(
        NewWebhookTestEventIdCommand.make({}).pipe(
          Command.map((eventId) => ApiTabMsg.PreparedTestEventId({ endpointId, eventId })),
        ),
      ),

    PreparedTestEventId: ($, { endpointId, eventId }) =>
      $.run(
        matchSettingsCommand(
          WebhooksUI.SendTest.make({
            input: { endpointId, workspaceId: $.props.workspaceId, eventId },
          }),
          (outcome) => ApiTabMsg.MutationSettled(outcome),
          t("settings.webhooks.testSent"),
        ),
      ),

    RequestedDeleteWebhook: ($, { endpointId }) => $.evolve({ confirmDeleteWebhookId: endpointId }),

    CancelledDeleteWebhook: ($) => $.evolve({ confirmDeleteWebhookId: null }),

    ConfirmedDeleteWebhook: ($, { endpointId }) =>
      $.evolve({ confirmDeleteWebhookId: null }).run(
        matchSettingsCommand(
          WebhooksUI.DeleteEndpoint.make({
            input: { endpointId, workspaceId: $.props.workspaceId },
          }),
          (outcome) => ApiTabMsg.MutationSettled(outcome),
        ),
      ),

    MutationSettled: ($, outcome) => {
      if (outcome.denial !== null) {
        return $.emit(SettingsTabEvents.DenialDetected({ tag: outcome.denial }));
      }
      const toastMsg = outcomeToastMessage(outcome);
      return toastMsg === null ? $.model : $.send(ToastProvider, toastMsg);
    },

    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const keysForbidden = isMissingPermissionResult(h.queries.keys);
    const keysSnap = Option.getOrUndefined(AsyncResult.value(h.queries.keys));
    const keysMap =
      keysSnap === undefined ? {} : Option.getOrElse(keysSnap.state, () => ({ keys: {} })).keys;
    const keyEntries = Object.entries(keysMap).toSorted(
      ([, a], [, b]) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
    );

    const webhooksForbidden = isMissingPermissionResult(h.queries.endpoints);
    const endpointsSnap = Option.getOrUndefined(AsyncResult.value(h.queries.endpoints));
    const endpointsMap =
      endpointsSnap === undefined
        ? {}
        : Option.getOrElse(endpointsSnap.state, () => ({ endpoints: {} })).endpoints;
    const webhookEntries = Object.values(endpointsMap).toSorted(
      (a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
    );

    const renderSecretBanner = (
      key: string,
      bannerLabel: string,
      secret: Redacted.Redacted<string>,
      onDismiss: typeof ApiTabMsg.Type,
    ) =>
      Alert(h, {
        variant: "info",
        role: "none",
        class: "flex-col items-stretch gap-2 rounded-canvas border border-brand p-4 text-xs",
      })
        .key(key)
        .children(
          h.span
            .attrs({ role: "status", "aria-live": "polite" })
            .class("font-medium text-brand-soft-foreground")
            .children(bannerLabel),
          h.code
            .class(
              "break-all rounded-control bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink-primary",
            )
            .children(Redacted.value(secret)),
          Button(h, {
            variant: "pill",
            size: "pill",
            class: "self-start text-ink-primary",
            onPress: onDismiss,
          }).children(t("settings.keys.dismissSecret")),
        );

    return h.div.class("flex flex-col gap-8").children(
      // 1. API keys
      settingsResourceSection(h, {
        heading: t("settings.tab.keys"),
        description: t("settings.keys.description"),
        docsHref: HELP_LINKS.docs,
        actionLabel: t("settings.api.newKeyButton"),
        onAction: ApiTabMsg.OpenedCreateKey(),
        emptyText: t("settings.keys.empty"),
        forbidden: keysForbidden,
        isEmpty: keyEntries.length === 0,
        banner:
          model.revealedKeySecret === null
            ? undefined
            : renderSecretBanner(
                "revealed-key-secret",
                t("settings.keys.secretBanner"),
                model.revealedKeySecret,
                ApiTabMsg.DismissedKeySecret(),
              ),
        children: keyEntries.map(([rawKeyId, item]) => {
          const revoked = item.revokedAt !== null;
          const confirming = model.confirmRevokeKeyId === rawKeyId;
          return h.div
            .key(`key-${rawKeyId}`)
            .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
            .children(
              h.div
                .class("flex min-w-0 flex-1 flex-col gap-0.5")
                .children(
                  h.div
                    .class("flex min-w-0 items-center gap-2")
                    .children(
                      h.span
                        .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                        .children(item.name),
                      Badge(h).children(
                        revoked ? t("settings.keys.revoked") : t("settings.keys.active"),
                      ),
                    ),
                  h.span
                    .class("font-mono text-[11px] text-ink-tertiary")
                    .children(
                      `${item.start}… · ${formatShortDate(DateTime.toEpochMillis(item.createdAt))}`,
                    ),
                ),
              !revoked &&
                (confirming
                  ? h.div.class("flex shrink-0 items-center gap-1").children(
                      Button(h, {
                        variant: "destructive",
                        size: "pill-compact",
                        onPress: ApiTabMsg.ConfirmedRevokeKey({ keyId: KeyId.make(rawKeyId) }),
                      }).children(t("settings.keys.confirmRevoke")),
                      Button(h, {
                        variant: "ghost",
                        size: "pill-compact",
                        onPress: ApiTabMsg.CancelledRevokeKey(),
                      }).children(t("common.cancel")),
                    )
                  : Button(h, {
                      variant: "ghost",
                      size: "pill-compact",
                      onPress: ApiTabMsg.RequestedRevokeKey({ keyId: rawKeyId }),
                    }).children(t("settings.keys.revoke"))),
            );
        }),
      }),

      // 2. Webhooks
      settingsResourceSection(h, {
        heading: t("settings.tab.webhooks"),
        description: t("settings.webhooks.description"),
        docsHref: HELP_LINKS.docs,
        actionLabel: t("settings.api.newWebhookButton"),
        onAction: ApiTabMsg.OpenedCreateWebhook(),
        emptyText: t("settings.webhooks.empty"),
        forbidden: webhooksForbidden,
        isEmpty: webhookEntries.length === 0,
        banner:
          model.revealedWebhookSecret === null
            ? undefined
            : renderSecretBanner(
                "revealed-webhook-secret",
                t("settings.webhooks.secretBanner"),
                model.revealedWebhookSecret,
                ApiTabMsg.DismissedWebhookSecret(),
              ),
        children: webhookEntries.map((ep) => {
          const confirming = model.confirmDeleteWebhookId === ep.endpointId;
          return h.div
            .key(`ep-${ep.endpointId}`)
            .class("flex flex-col gap-2 px-4 py-3.5 text-xs")
            .children(
              h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                h.div
                  .class("flex min-w-0 flex-1 flex-col gap-0.5")
                  .children(
                    h.div
                      .class("flex min-w-0 items-center gap-2")
                      .children(
                        h.span
                          .class("min-w-0 truncate font-mono text-xs font-medium text-ink-primary")
                          .children(ep.url),
                        Badge(h).children(
                          ep.status._tag === "Enabled"
                            ? t("settings.webhooks.enabled")
                            : t("settings.webhooks.disabled", { reason: ep.status.reason }),
                        ),
                      ),
                    ep.description !== "" &&
                      h.span.class("break-words text-ink-tertiary").children(ep.description),
                  ),
                h.div.class("flex shrink-0 items-center gap-1.5").children(
                  Button(h, {
                    variant: "pill",
                    size: "pill",
                    props: { disabled: ep.status._tag !== "Enabled" },
                    onPress: ApiTabMsg.RequestedSendTestWebhook({ endpointId: ep.endpointId }),
                  }).children(icon(h, Send, { class: "size-3" }), t("settings.webhooks.sendTest")),
                  confirming
                    ? h.div.class("flex items-center gap-1").children(
                        Button(h, {
                          variant: "destructive",
                          size: "pill-compact",
                          onPress: ApiTabMsg.ConfirmedDeleteWebhook({ endpointId: ep.endpointId }),
                        }).children(t("settings.webhooks.confirmDelete")),
                        Button(h, {
                          variant: "ghost",
                          size: "pill-compact",
                          onPress: ApiTabMsg.CancelledDeleteWebhook(),
                        }).children(t("common.cancel")),
                      )
                    : Button(h, {
                        variant: "ghost",
                        size: "icon-xs",
                        onPress: ApiTabMsg.RequestedDeleteWebhook({ endpointId: ep.endpointId }),
                      })
                        .attr("aria-label", t("settings.webhooks.delete"))
                        .children(icon(h, Trash2, { class: "size-3.5" })),
                ),
              ),
              h.div
                .class("flex flex-wrap gap-1")
                .children(
                  ...ep.eventTypes.map((ev) => Badge(h).key(`${ep.endpointId}-${ev}`).children(ev)),
                ),
            );
        }),
      }),

      // Create API key dialog
      Dialog(h, {
        key: "create-api-key-dialog",
        props: { open: model.createKeyOpen },
        onEmit: {
          RequestedOpen: () => ApiTabMsg.OpenedCreateKey(),
          RequestedClose: () => ApiTabMsg.ClosedCreateKey(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          DialogPortal(h, dialog)?.children(
            DialogBackdrop(h, dialog),
            DialogViewport(h, dialog).children(
              DialogPopup(h, dialog, { class: "max-w-[440px] p-0" }).children(
                h.div
                  .class(
                    "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                  )
                  .children(
                    h.div
                      .class("min-w-0")
                      .children(
                        DialogTitle(h, dialog).children(t("settings.api.newKeyTitle")),
                        DialogDescription(h, dialog, { class: "mt-0.5 text-xs" }).children(
                          t("settings.api.newKeyDescription"),
                        ),
                      ),
                    dialog
                      .close(Button(h, { variant: "pill-ghost", size: "icon-xs" }))
                      .attr("aria-label", t("common.close"))
                      .children(icon(h, X, { class: "size-3.5" })),
                  ),
                h.form
                  .attrs({ novalidate: "" })
                  .class("flex flex-col gap-4 px-5 py-4")
                  .on("submit", ApiTabMsg.SubmittedCreateKey(), { preventDefault: true })
                  .children(
                    h.div.class("flex flex-col gap-1.5").children(
                      h.label
                        .attrs({ for: "settings-key-name" })
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("settings.keys.nameLabel")),
                      Input(h, {
                        element: h.input.attrs({
                          id: "settings-key-name",
                          type: "text",
                          placeholder: t("settings.keys.namePlaceholder"),
                          autofocus: "",
                        }),
                        props: { value: model.keyNameDraft, disabled: model.creatingKey },
                        onUpdate: ({ value }) => ApiTabMsg.KeyNameChanged({ value }),
                      }),
                    ),
                    DialogFooter(h, { class: "mt-1" }).children(
                      Button(h, {
                        variant: "ghost",
                        size: "default",
                        props: { disabled: model.creatingKey },
                        onPress: ApiTabMsg.ClosedCreateKey(),
                      }).children(t("common.cancel")),
                      Button(h, {
                        variant: "default",
                        size: "default",
                        loading: model.creatingKey,
                        props: { type: "submit" },
                      }).children(
                        icon(h, KeyRound, { class: "size-3.5" }),
                        t("settings.keys.createButton"),
                      ),
                    ),
                  ),
              ),
            ),
          ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
      }),

      // Create webhook dialog
      Dialog(h, {
        key: "create-webhook-dialog",
        props: { open: model.createWebhookOpen },
        onEmit: {
          RequestedOpen: () => ApiTabMsg.OpenedCreateWebhook(),
          RequestedClose: () => ApiTabMsg.ClosedCreateWebhook(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          DialogPortal(h, dialog)?.children(
            DialogBackdrop(h, dialog),
            DialogViewport(h, dialog).children(
              DialogPopup(h, dialog, { class: "max-w-[520px] p-0" }).children(
                h.div
                  .class(
                    "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                  )
                  .children(
                    h.div
                      .class("min-w-0")
                      .children(
                        DialogTitle(h, dialog).children(t("settings.api.newWebhookTitle")),
                        DialogDescription(h, dialog, { class: "mt-0.5 text-xs" }).children(
                          t("settings.api.newWebhookDescription"),
                        ),
                      ),
                    dialog
                      .close(Button(h, { variant: "pill-ghost", size: "icon-xs" }))
                      .attr("aria-label", t("common.close"))
                      .children(icon(h, X, { class: "size-3.5" })),
                  ),
                h.form
                  .attrs({ novalidate: "" })
                  .class("flex flex-col gap-4 px-5 py-4")
                  .on("submit", ApiTabMsg.SubmittedCreateWebhook(), { preventDefault: true })
                  .children(
                    h.div.class("flex flex-col gap-1.5").children(
                      h.label
                        .attrs({ for: "settings-webhook-url" })
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("settings.webhooks.urlLabel")),
                      Input(h, {
                        element: h.input.attrs({
                          id: "settings-webhook-url",
                          type: "url",
                          placeholder: t("settings.webhooks.urlPlaceholder"),
                          autofocus: "",
                        }),
                        props: { value: model.webhookUrlDraft, disabled: model.creatingWebhook },
                        onUpdate: ({ value }) => ApiTabMsg.WebhookUrlChanged({ value }),
                      }),
                    ),
                    h.div.class("flex flex-col gap-1.5").children(
                      h.label
                        .attrs({ for: "settings-webhook-desc" })
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("settings.webhooks.descriptionLabel")),
                      Input(h, {
                        element: h.input.attrs({
                          id: "settings-webhook-desc",
                          type: "text",
                          placeholder: t("settings.webhooks.descriptionPlaceholder"),
                        }),
                        props: { value: model.webhookDescDraft, disabled: model.creatingWebhook },
                        onUpdate: ({ value }) => ApiTabMsg.WebhookDescChanged({ value }),
                      }),
                    ),
                    h.div.class("flex flex-col gap-1.5").children(
                      h.span
                        .id("settings-webhook-events-label")
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("settings.webhooks.eventsLabel")),
                      h.div
                        .attrs({
                          role: "group",
                          "aria-labelledby": "settings-webhook-events-label",
                        })
                        .class("flex flex-wrap gap-1.5")
                        .children(
                          ...commonWebhookEvents.map((ev) => {
                            const active = model.webhookEventsDraft.includes(ev);
                            return Toggle(h, {
                              variant: "outline",
                              size: "xs",
                              class: "rounded-full text-[11px]",
                              props: { pressed: active, disabled: model.creatingWebhook },
                              onToggle: () => ApiTabMsg.ToggledWebhookEvent({ eventType: ev }),
                            })
                              .key(`wh-ev-${ev}`)
                              .children(
                                active &&
                                  icon(h, Check, { class: "size-3 text-brand-soft-foreground" }),
                                ev,
                              );
                          }),
                        ),
                    ),
                    DialogFooter(h, { class: "mt-1" }).children(
                      Button(h, {
                        variant: "ghost",
                        size: "default",
                        props: { disabled: model.creatingWebhook },
                        onPress: ApiTabMsg.ClosedCreateWebhook(),
                      }).children(t("common.cancel")),
                      Button(h, {
                        variant: "default",
                        size: "default",
                        loading: model.creatingWebhook,
                        props: { type: "submit" },
                      }).children(
                        icon(h, Webhook, { class: "size-3.5" }),
                        t("settings.webhooks.createButton"),
                      ),
                    ),
                  ),
              ),
            ),
          ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
      }),
    );
  },
});
