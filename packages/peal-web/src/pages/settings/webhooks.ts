import { Duration, Effect, Exit, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Pencil, Plus, RefreshCw, Send, Trash2 } from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { Listing as WebhookEndpointListing } from "peal-domain-webhooks/Endpoint/Listing";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { maxHeaders, retention as webhookRetention } from "peal-domain-webhooks/Limits";
import { emptyWebhooksIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsTitle,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { WebhooksUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import type { AnyCommandFailure } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import type { Locale } from "#routes.ts";
import {
  changeOf,
  draftOf,
  emptyDraft,
  everyTypeChosen,
  headersNeedValues,
  maxHeaderValueLength,
  newEndpointOf,
  withEveryType,
  withHeader,
  withNewHeader,
  withoutHeader,
  withType,
} from "#webhooks/endpoint-draft.ts";
import type { EndpointDraft } from "#webhooks/endpoint-draft.ts";
import { webhookErrorOf, webhookErrorOfRefusal } from "#webhooks/errors.ts";
import type { WebhookError } from "#webhooks/errors.ts";
import { failedToSendAgain } from "#webhooks/failed-again.ts";
import { decodeAnswer, issuedOf } from "#webhooks/issue.ts";
import { LocaleSchema, formatMediumDate, copySecretCmd } from "./shared.ts";

const WebhookHeaderRowSchema = Schema.Struct({
  name: Schema.String,
  saved: Schema.Boolean,
  value: Schema.Redacted(Schema.String),
});

const WebhookErrorModelSchema = Schema.Union([
  Schema.Struct({ key: Schema.String }),
  Schema.Struct({ allowed: Schema.Finite, key: Schema.Literal("tooMany") }),
  Schema.Struct({ key: Schema.Literal("urlRefused"), reason: Schema.String }),
]);

const WebhookCommandError = Schema.Union([
  WebhooksUI.UpdateEndpoint.error,
  WebhooksUI.DeleteEndpoint.error,
  WebhooksUI.SendTest.error,
  WebhooksUI.ResendDelivery.error,
  WebhooksUI.ResendDeliveries.error,
]);

const PendingWebhookActionSchema = Schema.Union([
  Schema.TaggedStruct("Toggle", { enabled: Schema.Boolean, endpointId: EndpointId }),
  Schema.TaggedStruct("Delete", { endpointId: EndpointId }),
  Schema.TaggedStruct("SendTest", { endpointId: EndpointId, eventId: EventId }),
  Schema.TaggedStruct("Resend", { deliveryId: DeliveryId, endpointId: EndpointId }),
  Schema.TaggedStruct("ResendAllFailed", {
    deliveryIds: Schema.Array(DeliveryId),
    endpointId: EndpointId,
  }),
]);

const defaultWebhookEvents: readonly SubscribableType[] = [
  "post.published",
  "post.failed",
  "social_account.reconnect_needed",
];

const featuredWebhookEvents: readonly SubscribableType[] = [
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.finished",
  "social_account.connected",
  "social_account.reconnect_needed",
  "comment.received",
  "message.received",
  "review.received",
  "article.published",
];

const wordWebhookError = (
  error: WebhookError | typeof WebhookErrorModelSchema.Type,
  tr: Translator,
): string => {
  if ("allowed" in error && error.key === "tooMany") {
    return tr.t("Webhooks.errors.tooMany", { allowed: error.allowed });
  }

  if ("reason" in error && error.key === "urlRefused") {
    return tr.t("Webhooks.errors.urlRefused", { reason: error.reason });
  }

  return tr.t(`Webhooks.errors.${error.key}`);
};

const webhookCommandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly workspaceId?: string | undefined;
  },
) => {
  if (failure._tag === "Rejected") {
    const classified = webhookErrorOf(Exit.fail(failure.rejection));

    if (Option.isSome(classified) && classified.value.key !== "unknown") {
      return uiAlert(h, {
        description: wordWebhookError(classified.value, options.tr),
        variant: "destructive",
      });
    }
  }

  return commandFailureAlert(h, failure, options);
};

interface WebhookDraftModel {
  readonly description: string;
  readonly enabled: boolean;
  readonly headers: readonly (typeof WebhookHeaderRowSchema.Type)[];
  readonly savedHeaderNames: readonly string[];
  readonly savedUrl: string;
  readonly selectedEvents: readonly SubscribableType[];
  readonly socialAccountIds: readonly string[];
  readonly url: string;
}

const draftFromModel = (model: WebhookDraftModel): EndpointDraft => ({
  description: model.description,
  enabled: model.enabled,
  eventTypes: new Set(model.selectedEvents),
  headers: model.headers.map((row) => ({
    name: row.name,
    saved: row.saved,
    value: Redacted.value(row.value),
  })),
  savedHeaderNames: model.savedHeaderNames,
  savedUrl: model.savedUrl,
  socialAccountIds: new Set(model.socialAccountIds),
  url: model.url,
});

const modelFieldsFromDraft = (draft: EndpointDraft): WebhookDraftModel => ({
  description: draft.description,
  enabled: draft.enabled,
  headers: draft.headers.map((row) => ({
    name: row.name,
    saved: row.saved,
    value: Redacted.make(row.value),
  })),
  savedHeaderNames: [...draft.savedHeaderNames],
  savedUrl: draft.savedUrl,
  selectedEvents: [...draft.eventTypes],
  socialAccountIds: [...draft.socialAccountIds],
  url: draft.url,
});

const retryWebhooksCmd = Command.make(
  "Settings/RetryWebhooks",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.all(
      [
        WebhooksUI.Endpoints.invalidate({ key: WorkspaceId.make(workspaceId) }),
        WebhooksUI.List.invalidate({ input: {} }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

const WebhookCreateMsg = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  ChangedHeaderName: { index: Schema.Finite, value: Schema.String },
  ChangedHeaderValue: { index: Schema.Finite, value: Schema.Redacted(Schema.String) },
  ChangedUrl: { value: Schema.String },
  ClickedAddHeader: {},
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClickedRemoveHeader: { index: Schema.Finite },
  ClickedToggleAllEvents: {},
  HttpFailed: { error: WebhookErrorModelSchema },
  SecretIssued: { secret: Schema.Redacted(Schema.String) },
  SubmittedCreate: {},
  ToggledEventType: { eventType: SubscribableType },
});

const WebhookCreateEvents = UiSchema.TaggedEnum({
  Created: {},
});

const WebhookEditMsg = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  ChangedHeaderName: { index: Schema.Finite, value: Schema.String },
  ChangedHeaderValue: { index: Schema.Finite, value: Schema.Redacted(Schema.String) },
  ChangedUrl: { value: Schema.String },
  ClickedAddHeader: {},
  ClickedCancel: {},
  ClickedRemoveHeader: { index: Schema.Finite },
  ClickedToggleAllEvents: {},
  CommandFailed: { failure: WebhooksUI.UpdateEndpoint.error },
  HttpFailed: { error: WebhookErrorModelSchema },
  Saved: {},
  SubmittedEdit: {},
  ToggledEventType: { eventType: SubscribableType },
});

const WebhookEditEvents = UiSchema.TaggedEnum({
  Cancelled: {},
  Saved: {},
});

const WebhookRotateMsg = UiSchema.TaggedEnum({
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClickedRotate: {},
  HttpFailed: { error: WebhookErrorModelSchema },
  SecretRotated: { secret: Schema.Redacted(Schema.String) },
});

const WebhookRotateEvents = UiSchema.TaggedEnum({
  Rotated: {},
});

const WebhooksSettingsMsg = UiSchema.TaggedEnum({
  AllocatedTestEventId: { endpointId: EndpointId, eventId: Schema.String },
  ClickedDelete: { endpointId: EndpointId },
  ClickedLoadMoreDeliveries: {},
  ClickedResendAllFailed: {
    deliveryIds: Schema.Array(DeliveryId),
    endpointId: EndpointId,
  },
  ClickedResendDelivery: { deliveryId: DeliveryId, endpointId: EndpointId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSendTest: { endpointId: EndpointId },
  ClickedToggleEdit: { endpointId: EndpointId },
  ClickedToggleEnabled: { enabled: Schema.Boolean, endpointId: EndpointId },
  ClosedEdit: {},
  CommandDone: { toastKey: Schema.String },
  CommandFailed: { failure: WebhookCommandError },
  EndpointMutatedExternally: {
    closeEdit: Schema.Boolean,
    toastKey: Schema.NullOr(Schema.String),
  },
  ResentAllFailed: { requested: Schema.Finite, sent: Schema.Finite },
});

const createWebhookEndpointCmd = Command.make(
  "Webhooks/CreateEndpointHttp",
  {
    args: Schema.Struct({
      description: Schema.String,
      enabled: Schema.Boolean,
      eventTypes: Schema.Array(Schema.String),
      headers: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          value: Schema.Redacted(Schema.String),
        }),
      ),
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ description, enabled, eventTypes, headers, url, workspaceId }) =>
    Effect.gen(function* createEndpointHttp() {
      const client = yield* HttpClient.HttpClient;
      const body = {
        description,
        enabled,
        eventTypes,
        ...(headers.length > 0
          ? {
              headers: headers.map(({ name, value }) => ({
                name,
                value: Redacted.value(value),
              })),
            }
          : {}),
        url,
      };
      const req = HttpClientRequest.post("/api/webhooks/endpoints").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe(body),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));
      const issued = issuedOf(res.status >= 200 && res.status < 300, decodeAnswer(raw), true);

      if (issued._tag === "Secret") {
        return WebhookCreateMsg.SecretIssued({
          secret: Redacted.make(issued.secret),
        });
      }

      const error =
        issued._tag === "Refused" ? webhookErrorOfRefusal(issued) : ({ key: "unknown" } as const);

      return WebhookCreateMsg.HttpFailed({ error });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookCreateMsg.HttpFailed({ error: { key: "unknown" } })),
    ),
);

const updateWebhookHeadersCmd = Command.make(
  "Webhooks/UpdateEndpointHeadersHttp",
  {
    args: Schema.Struct({
      description: Schema.String,
      endpointId: EndpointId,
      eventTypes: Schema.Array(Schema.String),
      headers: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          value: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
        }),
      ),
      socialAccountIds: Schema.Array(Schema.String),
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ description, endpointId, eventTypes, headers, socialAccountIds, url, workspaceId }) =>
    Effect.gen(function* updateHeadersHttp() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.patch(
        `/api/webhooks/endpoints/${encodeURIComponent(endpointId)}`,
      ).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          description,
          eventTypes,
          headers: headers.map(({ name, value }) => ({
            name,
            value: value === null ? null : Redacted.value(value),
          })),
          socialAccountIds,
          url,
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));
      const issued = issuedOf(res.status >= 200 && res.status < 300, decodeAnswer(raw), false);

      if (issued._tag === "Done") {
        return WebhookEditMsg.Saved();
      }

      const error =
        issued._tag === "Refused" ? webhookErrorOfRefusal(issued) : ({ key: "unknown" } as const);

      return WebhookEditMsg.HttpFailed({ error });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookEditMsg.HttpFailed({ error: { key: "unknown" } })),
    ),
);

const rotateWebhookSecretCmd = Command.make(
  "Webhooks/RotateSecretHttp",
  {
    args: Schema.Struct({
      endpointId: EndpointId,
      workspaceId: Schema.String,
    }),
  },
  ({ endpointId, workspaceId }) =>
    Effect.gen(function* rotateHttp() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(
        `/api/webhooks/endpoints/${encodeURIComponent(endpointId)}/rotate`,
      ).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({}),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));
      const issued = issuedOf(res.status >= 200 && res.status < 300, decodeAnswer(raw), true);

      if (issued._tag === "Secret") {
        return WebhookRotateMsg.SecretRotated({
          secret: Redacted.make(issued.secret),
        });
      }

      const error =
        issued._tag === "Refused" ? webhookErrorOfRefusal(issued) : ({ key: "unknown" } as const);

      return WebhookRotateMsg.HttpFailed({ error });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookRotateMsg.HttpFailed({ error: { key: "unknown" } })),
    ),
);

const initialCreateDraftModel = (): WebhookDraftModel =>
  modelFieldsFromDraft({
    ...emptyDraft,
    eventTypes: new Set(defaultWebhookEvents),
  });

// Secret-holding leaf for webhook creation + custom headers + one-time secret reveal so WebhooksSettingsPage hydrates on SSR.
const WebhookCreateSection = Html.component({
  events: WebhookCreateEvents,
  message: WebhookCreateMsg,
  model: Schema.Struct({
    description: Schema.String,
    enabled: Schema.Boolean,
    headers: Schema.Array(WebhookHeaderRowSchema),
    httpError: Schema.NullOr(WebhookErrorModelSchema),
    issuedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    savedHeaderNames: Schema.Array(Schema.String),
    savedUrl: Schema.String,
    selectedEvents: Schema.Array(SubscribableType),
    socialAccountIds: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    url: Schema.String,
  }),
  name: "WebhookCreateSection",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({
    ...initialCreateDraftModel(),
    httpError: null,
    issuedSecret: null,
    submitting: false,
  }),
  update: {
    ChangedDescription: ($, { value }) => $.evolve({ description: value, httpError: null }),
    ChangedHeaderName: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, { name: value });

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ChangedHeaderValue: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, {
        value: Redacted.value(value).slice(0, maxHeaderValueLength),
      });

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ChangedUrl: ($, { value }) => $.evolve({ httpError: null, url: value }),
    ClickedAddHeader: ($) => {
      if ($.model.headers.length >= maxHeaders) {
        return $.model;
      }

      const next = withNewHeader(draftFromModel($.model));

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ClickedCopySecret: ($) => {
      if ($.model.issuedSecret === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      return $.run(
        copySecretCmd.make({ secret: $.model.issuedSecret }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhook-secret-copied",
          title: tr.t("Webhooks.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedDismissSecret: ($) => $.evolve({ issuedSecret: null }),
    ClickedRemoveHeader: ($, { index }) => {
      const next = withoutHeader(draftFromModel($.model), index);

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ClickedToggleAllEvents: ($) => {
      const current = draftFromModel($.model);
      const next = withEveryType(current, !everyTypeChosen(current));

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    HttpFailed: ($, { error }) => $.evolve({ httpError: error, submitting: false }),
    SecretIssued: ($, { secret }) =>
      $.evolve({
        ...initialCreateDraftModel(),
        httpError: null,
        issuedSecret: secret,
        submitting: false,
      }).emit(WebhookCreateEvents.Created()),
    SubmittedCreate: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const ready = newEndpointOf(draftFromModel($.model));

      if (Option.isNone(ready)) {
        return $.model;
      }

      const payload = ready.value;

      return $.evolve({ httpError: null, submitting: true }).run(
        createWebhookEndpointCmd.make({
          description: payload.description,
          enabled: payload.enabled,
          eventTypes: [...payload.eventTypes],
          headers: (payload.headers ?? []).map(({ name, value }) => ({
            name,
            value: Redacted.make(value),
          })),
          url: payload.url,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
    ToggledEventType: ($, { eventType }) => {
      const current = draftFromModel($.model);
      const next = withType(current, eventType, !current.eventTypes.has(eventType));

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const draft = draftFromModel(model);
    const canSubmit = Option.isSome(newEndpointOf(draft));

    return h.div.class("flex flex-col gap-3").children(
      model.httpError !== null &&
        uiAlert(h, { description: wordWebhookError(model.httpError, tr), variant: "destructive" }),
      model.issuedSecret !== null &&
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-2.5").children(
              h.p
                .class("text-ui font-medium text-foreground")
                .children(tr.t("Webhooks.secretTitle", { rotated: "false" })),
              h.p
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("Webhooks.secretDescription")),
              h.code
                .class(
                  "hairline rounded-lg bg-surface-3/60 px-3 py-2 font-mono text-ui-xs break-all text-foreground",
                )
                .children(Redacted.value(model.issuedSecret)),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiButton(h, {
                  onPress: WebhookCreateMsg.ClickedCopySecret(),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("Webhooks.copy")),
                uiButton(h, {
                  onPress: WebhookCreateMsg.ClickedDismissSecret(),
                  size: "xs",
                  variant: "brand",
                }).children(tr.t("Webhooks.done")),
              ),
            ),
          ),
        ),
      uiSettingsCard(
        h,
        uiSettingsCardBody(
          h,
          h.form
            .on("submit", () => WebhookCreateMsg.SubmittedCreate(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "webhook-url")
                    .class(labelClasses)
                    .children(tr.t("Webhooks.url")),
                  uiInput(h, {
                    id: "webhook-url",
                    onUpdate: (value) => WebhookCreateMsg.ChangedUrl({ value }),
                    placeholder: "https://example.com/webhooks/peal",
                    required: true,
                    type: "url",
                    value: model.url,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "webhook-description")
                    .class(labelClasses)
                    .children(tr.t("Webhooks.descriptionLabel")),
                  uiInput(h, {
                    id: "webhook-description",
                    onUpdate: (value) => WebhookCreateMsg.ChangedDescription({ value }),
                    type: "text",
                    value: model.description,
                  }),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class(labelClasses).children(tr.t("Webhooks.eventsLegend")),
                  uiButton(h, {
                    onPress: WebhookCreateMsg.ClickedToggleAllEvents(),
                    pressed: everyTypeChosen(draft),
                    size: "xs",
                    variant: "ghost",
                  }).children(tr.t("Webhooks.allEvents")),
                ),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...featuredWebhookEvents.map((eventType) =>
                    uiButton(h, {
                      onPress: WebhookCreateMsg.ToggledEventType({ eventType }),
                      pressed: draft.eventTypes.has(eventType),
                      size: "xs",
                      variant: "outline",
                    }).children(eventType),
                  ),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class(labelClasses).children(tr.t("Webhooks.headersLegend")),
                  model.headers.length < maxHeaders &&
                    uiButton(h, {
                      onPress: WebhookCreateMsg.ClickedAddHeader(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Plus, "size-3"), tr.t("Webhooks.addHeader")),
                ),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("Webhooks.headersHint", { max: maxHeaders })),
                ...model.headers.map((row, index) =>
                  h.div
                    .key(`create-hdr-${String(index)}`)
                    .class("flex flex-wrap items-center gap-2")
                    .children(
                      uiInput(h, {
                        ariaLabel: tr.t("Webhooks.headerName"),
                        className: "min-w-36 flex-1",
                        onUpdate: (value) => WebhookCreateMsg.ChangedHeaderName({ index, value }),
                        placeholder: tr.t("Webhooks.headerName"),
                        type: "text",
                        value: row.name,
                      }),
                      uiInput(h, {
                        ariaLabel: tr.t("Webhooks.headerValue"),
                        className: "min-w-44 flex-1",
                        onUpdate: (value) =>
                          WebhookCreateMsg.ChangedHeaderValue({
                            index,
                            value: Redacted.make(value),
                          }),
                        placeholder: tr.t("Webhooks.headerValue"),
                        type: "password",
                        value: Redacted.value(row.value),
                      }),
                      uiButton(h, {
                        ariaLabel: tr.t("Webhooks.removeNewHeader"),
                        onPress: WebhookCreateMsg.ClickedRemoveHeader({ index }),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Webhooks.removeHeaderButton")),
                    ),
                ),
              ),
              h.div.class("flex justify-end").children(
                uiButton(h, {
                  disabled: model.submitting || !canSubmit,
                  type: "submit",
                  variant: "brand",
                }).children(model.submitting ? tr.t("Webhooks.creating") : tr.t("Webhooks.create")),
              ),
            ),
        ),
      ),
    );
  },
});

// Secret-holding leaf for editing an endpoint's URL, description, events, and custom headers.
const WebhookEditControl = Html.component({
  events: WebhookEditEvents,
  message: WebhookEditMsg,
  model: Schema.Struct({
    commandFailure: Schema.NullOr(WebhooksUI.UpdateEndpoint.error),
    description: Schema.String,
    enabled: Schema.Boolean,
    headers: Schema.Array(WebhookHeaderRowSchema),
    httpError: Schema.NullOr(WebhookErrorModelSchema),
    savedHeaderNames: Schema.Array(Schema.String),
    savedUrl: Schema.String,
    selectedEvents: Schema.Array(SubscribableType),
    socialAccountIds: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    url: Schema.String,
  }),
  name: "WebhookEditControl",
  props: Schema.Struct({
    busy: Schema.Boolean,
    endpoint: WebhookEndpointListing,
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
}).make({
  init: ($) => ({
    ...modelFieldsFromDraft(draftOf($.props.endpoint)),
    commandFailure: null,
    httpError: null,
    submitting: false,
  }),
  update: {
    ChangedDescription: ($, { value }) =>
      $.evolve({ commandFailure: null, description: value, httpError: null }),
    ChangedHeaderName: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, { name: value });

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ChangedHeaderValue: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, {
        value: Redacted.value(value).slice(0, maxHeaderValueLength),
      });

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ChangedUrl: ($, { value }) => $.evolve({ commandFailure: null, httpError: null, url: value }),
    ClickedAddHeader: ($) => {
      if ($.model.headers.length >= maxHeaders) {
        return $.model;
      }

      const next = withNewHeader(draftFromModel($.model));

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ClickedCancel: ($) =>
      $.evolve({
        ...modelFieldsFromDraft(draftOf($.props.endpoint)),
        commandFailure: null,
        httpError: null,
        submitting: false,
      }).emit(WebhookEditEvents.Cancelled()),
    ClickedRemoveHeader: ($, { index }) => {
      const next = withoutHeader(draftFromModel($.model), index);

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ClickedToggleAllEvents: ($) => {
      const current = draftFromModel($.model);
      const next = withEveryType(current, !everyTypeChosen(current));

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    CommandFailed: ($, { failure }) => $.evolve({ commandFailure: failure, submitting: false }),
    HttpFailed: ($, { error }) => $.evolve({ httpError: error, submitting: false }),
    Saved: ($) =>
      $.evolve({
        commandFailure: null,
        httpError: null,
        submitting: false,
      }).emit(WebhookEditEvents.Saved()),
    SubmittedEdit: ($) => {
      if ($.model.submitting || $.props.busy) {
        return $.model;
      }

      const change = changeOf(draftFromModel($.model));

      if (Option.isNone(change)) {
        return $.model;
      }

      const resolved = change.value;

      if (resolved._tag === "WithHeaders") {
        const payload = resolved.change;

        return $.evolve({ commandFailure: null, httpError: null, submitting: true }).run(
          updateWebhookHeadersCmd.make({
            description: payload.description ?? "",
            endpointId: $.props.endpoint.endpointId,
            eventTypes: [...(payload.eventTypes ?? $.model.selectedEvents)],
            headers: payload.headers.map(({ name, value }) => ({
              name,
              value: value === null ? null : Redacted.make(value),
            })),
            socialAccountIds: [...(payload.socialAccountIds ?? [])],
            url: payload.url ?? $.model.url.trim(),
            workspaceId: $.props.workspaceId,
          }),
        );
      }

      return $.evolve({ commandFailure: null, httpError: null, submitting: true }).run(
        WebhooksUI.UpdateEndpoint.make({
          input: {
            description: resolved.change.description,
            endpointId: $.props.endpoint.endpointId,
            eventTypes: resolved.change.eventTypes,
            socialAccountIds: resolved.change.socialAccountIds.map((id) =>
              SocialAccountId.make(id),
            ),
            url: resolved.change.url,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => WebhookEditMsg.CommandFailed({ failure }),
            onSuccess: () => WebhookEditMsg.Saved(),
          }),
        ),
      );
    },
    ToggledEventType: ($, { eventType }) => {
      const current = draftFromModel($.model);
      const next = withType(current, eventType, !current.eventTypes.has(eventType));

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const draft = draftFromModel(model);
    const movedHost = headersNeedValues(draft);
    const canSave = Option.isSome(changeOf(draft));

    return h.form
      .on("submit", () => WebhookEditMsg.SubmittedEdit(), { preventDefault: true })
      .class("hairline rounded-lg flex w-full flex-col gap-3 bg-surface-3/40 p-3")
      .children(
        model.httpError !== null &&
          uiAlert(h, {
            description: wordWebhookError(model.httpError, tr),
            variant: "destructive",
          }),
        model.commandFailure !== null &&
          webhookCommandFailureAlert(h, model.commandFailure, {
            locale: h.props.locale,
            tr,
            workspaceId: h.props.workspaceId,
          }),
        movedHost &&
          uiAlert(h, {
            description: tr.t("Webhooks.headersMoved"),
            variant: "destructive",
          }),
        h.div.class("grid grid-cols-1 gap-2.5 sm:grid-cols-2").children(
          h.div.class("flex flex-col gap-1").children(
            h.label
              .attr("for", `webhook-edit-url-${h.props.endpoint.endpointId}`)
              .class(labelClasses)
              .children(tr.t("Webhooks.url")),
            uiInput(h, {
              id: `webhook-edit-url-${h.props.endpoint.endpointId}`,
              onUpdate: (value) => WebhookEditMsg.ChangedUrl({ value }),
              required: true,
              type: "url",
              value: model.url,
            }),
          ),
          h.div.class("flex flex-col gap-1").children(
            h.label
              .attr("for", `webhook-edit-desc-${h.props.endpoint.endpointId}`)
              .class(labelClasses)
              .children(tr.t("Webhooks.descriptionLabel")),
            uiInput(h, {
              id: `webhook-edit-desc-${h.props.endpoint.endpointId}`,
              onUpdate: (value) => WebhookEditMsg.ChangedDescription({ value }),
              type: "text",
              value: model.description,
            }),
          ),
        ),
        h.div.class("flex flex-col gap-1.5").children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class(labelClasses).children(tr.t("Webhooks.eventsLegend")),
            uiButton(h, {
              onPress: WebhookEditMsg.ClickedToggleAllEvents(),
              pressed: everyTypeChosen(draft),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("Webhooks.allEvents")),
          ),
          h.div.class("flex flex-wrap gap-1.5").children(
            ...featuredWebhookEvents.map((eventType) =>
              uiButton(h, {
                onPress: WebhookEditMsg.ToggledEventType({ eventType }),
                pressed: draft.eventTypes.has(eventType),
                size: "xs",
                variant: "outline",
              }).children(eventType),
            ),
          ),
        ),
        h.div.class("flex flex-col gap-2").children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class(labelClasses).children(tr.t("Webhooks.headersLegend")),
            model.headers.length < maxHeaders &&
              uiButton(h, {
                onPress: WebhookEditMsg.ClickedAddHeader(),
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Plus, "size-3"), tr.t("Webhooks.addHeader")),
          ),
          ...model.headers.map((row, index) =>
            h.div
              .key(`edit-hdr-${String(index)}`)
              .class("flex flex-wrap items-center gap-2")
              .children(
                row.saved
                  ? uiBadge(h, `${row.name} (${tr.t("Webhooks.headerSet")})`, "outline")
                  : uiInput(h, {
                      ariaLabel: tr.t("Webhooks.headerName"),
                      className: "min-w-32 flex-1",
                      onUpdate: (value) => WebhookEditMsg.ChangedHeaderName({ index, value }),
                      placeholder: tr.t("Webhooks.headerName"),
                      type: "text",
                      value: row.name,
                    }),
                uiInput(h, {
                  ariaLabel: tr.t("Webhooks.headerValue"),
                  className: "min-w-44 flex-1",
                  onUpdate: (value) =>
                    WebhookEditMsg.ChangedHeaderValue({
                      index,
                      value: Redacted.make(value),
                    }),
                  placeholder: row.saved
                    ? movedHost
                      ? tr.t("Webhooks.headerMovedHint")
                      : tr.t("Webhooks.headerSetHint")
                    : tr.t("Webhooks.headerValue"),
                  type: "password",
                  value: Redacted.value(row.value),
                }),
                uiButton(h, {
                  ariaLabel: row.saved
                    ? tr.t("Webhooks.removeHeader", { name: row.name })
                    : tr.t("Webhooks.removeNewHeader"),
                  onPress: WebhookEditMsg.ClickedRemoveHeader({ index }),
                  size: "xs",
                  variant: "ghost",
                }).children(tr.t("Webhooks.removeHeaderButton")),
              ),
          ),
        ),
        h.div.class("flex items-center justify-end gap-2").children(
          uiButton(h, {
            disabled: model.submitting || h.props.busy,
            onPress: WebhookEditMsg.ClickedCancel(),
            size: "xs",
            variant: "ghost",
          }).children(tr.t("Settings.cancel")),
          uiButton(h, {
            disabled: model.submitting || h.props.busy || !canSave,
            size: "xs",
            type: "submit",
            variant: "brand",
          }).children(model.submitting ? tr.t("Settings.saving") : tr.t("Webhooks.save")),
        ),
      );
  },
});

// Secret-holding leaf for per-endpoint secret rotation.
const WebhookRotateControl = Html.component({
  events: WebhookRotateEvents,
  message: WebhookRotateMsg,
  model: Schema.Struct({
    httpError: Schema.NullOr(WebhookErrorModelSchema),
    rotatedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    rotating: Schema.Boolean,
  }),
  name: "WebhookRotateControl",
  props: Schema.Struct({
    busy: Schema.Boolean,
    endpointId: EndpointId,
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({
    httpError: null,
    rotatedSecret: null,
    rotating: false,
  }),
  update: {
    ClickedCopySecret: ($) => {
      if ($.model.rotatedSecret === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      return $.run(
        copySecretCmd.make({ secret: $.model.rotatedSecret }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhook-secret-copied",
          title: tr.t("Webhooks.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedDismissSecret: ($) => $.evolve({ rotatedSecret: null }),
    ClickedRotate: ($) =>
      $.model.rotating || $.props.busy
        ? $.model
        : $.evolve({ httpError: null, rotating: true }).run(
            rotateWebhookSecretCmd.make({
              endpointId: $.props.endpointId,
              workspaceId: $.props.workspaceId,
            }),
          ),
    HttpFailed: ($, { error }) => $.evolve({ httpError: error, rotating: false }),
    SecretRotated: ($, { secret }) =>
      $.evolve({ httpError: null, rotatedSecret: secret, rotating: false }).emit(
        WebhookRotateEvents.Rotated(),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex max-w-full min-w-0 flex-col items-end gap-2").children(
      uiButton(h, {
        disabled: model.rotating || h.props.busy,
        onPress: WebhookRotateMsg.ClickedRotate(),
        size: "xs",
        variant: "outline",
      }).children(icon(h, RefreshCw, "size-3"), tr.t("Webhooks.rotate")),
      model.httpError !== null &&
        uiAlert(h, {
          description: wordWebhookError(model.httpError, tr),
          variant: "destructive",
        }),
      model.rotatedSecret !== null &&
        h.div
          .class(
            "hairline rounded-lg flex w-full max-w-md flex-col gap-2 bg-surface-3/60 p-3 text-left",
          )
          .children(
            h.p
              .class("text-ui-xs font-medium text-foreground")
              .children(tr.t("Webhooks.secretTitle", { rotated: "true" })),
            h.code
              .class("font-mono text-ui-xs break-all text-foreground")
              .children(Redacted.value(model.rotatedSecret)),
            h.div.class("flex items-center gap-2").children(
              uiButton(h, {
                onPress: WebhookRotateMsg.ClickedCopySecret(),
                size: "xs",
                variant: "outline",
              }).children(icon(h, Copy, "size-3.5"), tr.t("Webhooks.copy")),
              uiButton(h, {
                onPress: WebhookRotateMsg.ClickedDismissSecret(),
                size: "xs",
                variant: "brand",
              }).children(tr.t("Webhooks.done")),
            ),
          ),
    );
  },
});

export const WebhooksSettingsPage = Html.component({
  message: WebhooksSettingsMsg,
  model: Schema.Struct({
    editingEndpointId: Schema.NullOr(EndpointId),
    failure: Schema.NullOr(WebhookCommandError),
    pendingAction: Schema.NullOr(PendingWebhookActionSchema),
    submitting: Schema.Boolean,
  }),
  name: "WebhooksSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    deliveries: {
      args: () => ({ input: {} }),
      query: WebhooksUI.List,
    },
    endpoints: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: WebhooksUI.Endpoints,
    },
  },
  restore: (model) => ({
    ...model,
    editingEndpointId: null,
    submitting: false,
  }),
}).make({
  init: () => ({
    editingEndpointId: null,
    failure: null,
    pendingAction: null,
    submitting: false,
  }),
  update: {
    AllocatedTestEventId: ($, { endpointId, eventId }) => {
      const id = EventId.make(eventId);

      return $.evolve({
        failure: null,
        pendingAction: { _tag: "SendTest" as const, endpointId, eventId: id },
        submitting: true,
      }).run(
        WebhooksUI.SendTest.make({
          input: {
            endpointId,
            eventId: id,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
            onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.testSent" }),
          }),
        ),
      );
    },
    ClickedDelete: ($, { endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "Delete" as const, endpointId },
            submitting: true,
          }).run(
            WebhooksUI.DeleteEndpoint.make({
              input: {
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.deleted" }),
              }),
            ),
          ),
    ClickedLoadMoreDeliveries: ($) => $.loadMore("deliveries"),
    ClickedResendAllFailed: ($, { deliveryIds, endpointId }) =>
      $.model.submitting || deliveryIds.length === 0
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: {
              _tag: "ResendAllFailed" as const,
              deliveryIds,
              endpointId,
            },
            submitting: true,
          }).run(
            WebhooksUI.ResendDeliveries.make({
              input: {
                deliveryIds,
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: ({ reply }) =>
                  WebhooksSettingsMsg.ResentAllFailed({
                    requested: deliveryIds.length,
                    sent: reply.resent.length,
                  }),
              }),
            ),
          ),
    ClickedResendDelivery: ($, { deliveryId, endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "Resend" as const, deliveryId, endpointId },
            submitting: true,
          }).run(
            WebhooksUI.ResendDelivery.make({
              input: {
                deliveryId,
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.sentAgain" }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.pendingAction;

      if ($.model.submitting || action === null) {
        return $.model;
      }

      const workspaceId = WorkspaceId.make($.props.workspaceId);

      switch (action._tag) {
        case "Toggle":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.UpdateEndpoint.make({
              commandId,
              input: { enabled: action.enabled, endpointId: action.endpointId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({
                    toastKey: action.enabled ? "Webhooks.turnedOn" : "Webhooks.turnedOff",
                  }),
              }),
            ),
          );

        case "Delete":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.DeleteEndpoint.make({
              commandId,
              input: { endpointId: action.endpointId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.deleted" }),
              }),
            ),
          );

        case "SendTest":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.SendTest.make({
              commandId,
              input: {
                endpointId: action.endpointId,
                eventId: action.eventId,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.testSent" }),
              }),
            ),
          );

        case "Resend":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.ResendDelivery.make({
              commandId,
              input: {
                deliveryId: action.deliveryId,
                endpointId: action.endpointId,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.sentAgain" }),
              }),
            ),
          );

        case "ResendAllFailed":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.ResendDeliveries.make({
              commandId,
              input: {
                deliveryIds: action.deliveryIds,
                endpointId: action.endpointId,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: ({ reply }) =>
                  WebhooksSettingsMsg.ResentAllFailed({
                    requested: action.deliveryIds.length,
                    sent: reply.resent.length,
                  }),
              }),
            ),
          );
      }
    },
    ClickedRetryRead: ($) =>
      $.run(retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedSendTest: ($, { endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            AllocateIdCommand.make({ prefix: "evt" }).pipe(
              Command.map((eventId) =>
                WebhooksSettingsMsg.AllocatedTestEventId({ endpointId, eventId }),
              ),
            ),
          ),
    ClickedToggleEdit: ($, { endpointId }) =>
      $.evolve({
        editingEndpointId: $.model.editingEndpointId === endpointId ? null : endpointId,
      }),
    ClickedToggleEnabled: ($, { enabled, endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "Toggle" as const, enabled, endpointId },
            submitting: true,
          }).run(
            WebhooksUI.UpdateEndpoint.make({
              input: {
                enabled,
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({
                    toastKey: enabled ? "Webhooks.turnedOn" : "Webhooks.turnedOff",
                  }),
              }),
            ),
          ),
    ClosedEdit: ($) => $.evolve({ editingEndpointId: null }),
    CommandDone: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);
      const deletedEditing =
        $.model.pendingAction?._tag === "Delete" &&
        $.model.editingEndpointId === $.model.pendingAction.endpointId;

      return $.evolve({
        ...(deletedEditing ? { editingEndpointId: null } : {}),
        failure: null,
        pendingAction: null,
        submitting: false,
      }).run(
        retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhooks-action-done",
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    CommandFailed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    EndpointMutatedExternally: ($, { closeEdit, toastKey }) => {
      const invalidate = retryWebhooksCmd
        .make({ workspaceId: $.props.workspaceId })
        .pipe(Command.asNoop);
      const next = closeEdit ? $.evolve({ editingEndpointId: null }) : $;

      if (toastKey === null) {
        return next.run(invalidate);
      }

      const tr = createTranslator($.props.locale);

      return next.run(
        invalidate,
        ShowToastCommand.make({
          id: "webhooks-external-done",
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ResentAllFailed: ($, { requested, sent }) => {
      const tr = createTranslator($.props.locale);
      const skipped = Math.max(0, requested - sent);

      return $.evolve({ failure: null, pendingAction: null, submitting: false }).run(
        retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhooks-bulk-resend-done",
          title: tr.t("Webhooks.sentAllAgain", { remaining: 0, sent, skipped }),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.endpoints);
    const deliveriesFailure = readFailureOf(h.queries.deliveries);
    const endpointsSnapshot = AsyncResult.value(h.queries.endpoints);
    const endpointItems = Option.match(endpointsSnapshot, {
      onNone: () => [],
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.endpoints).map(([endpointId, info]) => ({
              ...info,
              endpointId: EndpointId.make(endpointId),
            })),
        }),
    });
    const enabledEndpointIds = new Set(
      endpointItems.filter((ep) => ep.status._tag === "Enabled").map((ep) => ep.endpointId),
    );
    const endpointUrlById = new Map(endpointItems.map((ep) => [ep.endpointId, ep.url]));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        webhookCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => WebhooksSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.webhooks") }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("Webhooks.description"),
          title: tr.t("Webhooks.createTitle"),
        },
        WebhookCreateSection(h, {
          key: `webhook-create-${h.props.workspaceId}`,
          onEmit: (event) =>
            event._tag === "Created"
              ? WebhooksSettingsMsg.EndpointMutatedExternally({
                  closeEdit: false,
                  toastKey: null,
                })
              : undefined,
          props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
        }),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Webhooks.listTitle") },
        Option.match(endpointsSnapshot, {
          onNone: () =>
            AsyncResult.isFailure(h.queries.endpoints)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: () =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.endpoints) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              endpointItems.length === 0
                ? uiEmptyState(h, {
                    headingLevel: 4,
                    illustration: emptyWebhooksIllustration(h),
                    title: tr.t("Webhooks.empty"),
                  })
                : uiSettingsCard(
                    h,
                    ...endpointItems.map((ep) => {
                      const isEnabled = ep.status._tag === "Enabled";
                      const isEditing = model.editingEndpointId === ep.endpointId;

                      return h.div
                        .key(ep.endpointId)
                        .class("flex min-h-15 flex-col gap-2.5 px-4 py-3 text-ui")
                        .children(
                          h.div
                            .class("flex flex-wrap items-center justify-between gap-2.5")
                            .children(
                              h.div.class("flex min-w-0 flex-1 basis-48 flex-col gap-0.5").children(
                                h.div.class("flex flex-wrap items-center gap-2").children(
                                  h.span
                                    .class(
                                      "min-w-0 max-w-full truncate font-mono text-ui-xs text-foreground",
                                    )
                                    .children(ep.url),
                                  uiBadge(
                                    h,
                                    tr.t("Webhooks.status", {
                                      enabled: isEnabled ? "true" : "false",
                                    }),
                                    isEnabled ? "secondary" : "outline",
                                  ),
                                ),
                                ep.description !== "" &&
                                  h.span
                                    .class("truncate text-ui-xs text-ink-tertiary")
                                    .children(ep.description),
                                ep.headerNames.length > 0 &&
                                  h.span.class("text-ui-xs text-ink-tertiary").children(
                                    tr.t("Webhooks.headersShown", {
                                      names: ep.headerNames.join(", "),
                                    }),
                                  ),
                              ),
                              h.div
                                .attr("data-slot", "webhook-endpoint-actions")
                                .class("flex max-w-full min-w-0 flex-wrap items-center gap-1.5")
                                .children(
                                  uiButton(h, {
                                    disabled: model.submitting,
                                    onPress: WebhooksSettingsMsg.ClickedToggleEdit({
                                      endpointId: ep.endpointId,
                                    }),
                                    pressed: isEditing,
                                    size: "xs",
                                    variant: "outline",
                                  }).children(icon(h, Pencil, "size-3"), tr.t("Webhooks.edit")),
                                  uiButton(h, {
                                    disabled: model.submitting || !isEnabled,
                                    onPress: WebhooksSettingsMsg.ClickedSendTest({
                                      endpointId: ep.endpointId,
                                    }),
                                    size: "xs",
                                    variant: "outline",
                                  }).children(icon(h, Send, "size-3"), tr.t("Webhooks.sendTest")),
                                  WebhookRotateControl(h, {
                                    key: `webhook-rotate-${ep.endpointId}`,
                                    onEmit: (event) =>
                                      event._tag === "Rotated"
                                        ? WebhooksSettingsMsg.EndpointMutatedExternally({
                                            closeEdit: false,
                                            toastKey: null,
                                          })
                                        : undefined,
                                    props: {
                                      busy: model.submitting,
                                      endpointId: ep.endpointId,
                                      locale: h.props.locale,
                                      workspaceId: h.props.workspaceId,
                                    },
                                  }),
                                  uiButton(h, {
                                    disabled: model.submitting,
                                    onPress: WebhooksSettingsMsg.ClickedToggleEnabled({
                                      enabled: !isEnabled,
                                      endpointId: ep.endpointId,
                                    }),
                                    size: "xs",
                                    variant: "outline",
                                  }).children(
                                    isEnabled ? tr.t("Webhooks.turnOff") : tr.t("Webhooks.turnOn"),
                                  ),
                                  uiButton(h, {
                                    ariaLabel: tr.t("Webhooks.delete"),
                                    disabled: model.submitting,
                                    onPress: WebhooksSettingsMsg.ClickedDelete({
                                      endpointId: ep.endpointId,
                                    }),
                                    size: "icon-sm",
                                    variant: "ghost",
                                  }).children(icon(h, Trash2, "size-3.5")),
                                ),
                            ),
                          isEditing &&
                            WebhookEditControl(h, {
                              key: `webhook-edit-${ep.endpointId}`,
                              onEmit: (event) =>
                                event._tag === "Saved"
                                  ? WebhooksSettingsMsg.EndpointMutatedExternally({
                                      closeEdit: true,
                                      toastKey: "Webhooks.saved",
                                    })
                                  : WebhooksSettingsMsg.ClosedEdit(),
                              props: {
                                busy: model.submitting,
                                endpoint: ep,
                                locale: h.props.locale,
                                workspaceId: h.props.workspaceId,
                              },
                            }),
                        );
                    }),
                  ),
            ),
        }),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Webhooks.deliveriesTitle") },
        Option.match(AsyncResult.value(h.queries.deliveries), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.deliveries)
              ? readFailureAlert(h, deliveriesFailure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (page) => {
            const failedByEndpoint = new Map<EndpointId, (typeof page.items)[number][]>();

            for (const row of page.items) {
              if (row.status === "failed" && enabledEndpointIds.has(row.endpointId)) {
                const existing = failedByEndpoint.get(row.endpointId) ?? [];

                existing.push(row);
                failedByEndpoint.set(row.endpointId, existing);
              }
            }

            const bulkResendGroups = [...failedByEndpoint.entries()]
              .map(([endpointId, rows]) => ({
                deliveryIds: failedToSendAgain(rows).map((id) => DeliveryId.make(id)),
                endpointId,
                url: endpointUrlById.get(endpointId) ?? endpointId,
              }))
              .filter(({ deliveryIds }) => deliveryIds.length > 0);

            return h.div.class("flex flex-col gap-3").children(
              bulkResendGroups.length > 0 &&
                h.div.class("flex flex-wrap items-center justify-end gap-2").children(
                  ...bulkResendGroups.map((group) =>
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: WebhooksSettingsMsg.ClickedResendAllFailed({
                        deliveryIds: group.deliveryIds,
                        endpointId: group.endpointId,
                      }),
                      size: "xs",
                      variant: "outline",
                    })
                      .key(`resend-failed-${group.endpointId}`)
                      .children(
                        icon(h, RefreshCw, "size-3"),
                        bulkResendGroups.length === 1
                          ? tr.t("Webhooks.sendAllFailed")
                          : `${tr.t("Webhooks.sendAllFailed")} (${group.url})`,
                      ),
                  ),
                ),
              page.items.length === 0
                ? uiEmptyState(h, {
                    headingLevel: 4,
                    illustration: emptyWebhooksIllustration(h),
                    title: tr.t("Webhooks.deliveriesEmpty", {
                      days: Duration.toDays(webhookRetention),
                    }),
                  })
                : uiSettingsCard(
                    h,
                    ...page.items.map((row) => {
                      const lastAttempt = row.attempts[row.attempts.length - 1];
                      const statusText = tr.t("Webhooks.deliveryStatus", { status: row.status });
                      const answerText =
                        lastAttempt === undefined
                          ? tr.t("Webhooks.notAttempted")
                          : lastAttempt.outcome._tag === "Answered"
                            ? tr.t("Webhooks.answerStatus", {
                                status: lastAttempt.outcome.status,
                              })
                            : tr.t("Webhooks.attemptError", {
                                error: lastAttempt.outcome.reason,
                              });

                      return h.div
                        .key(row.deliveryId)
                        .class(
                          "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                        )
                        .children(
                          h.div
                            .class("flex min-w-0 flex-1 flex-col gap-0.5")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center gap-2")
                                .children(
                                  h.span
                                    .class("font-mono text-ui-xs text-foreground")
                                    .children(row.type),
                                  uiBadge(
                                    h,
                                    statusText,
                                    row.status === "failed" ? "destructive" : "secondary",
                                  ),
                                ),
                              h.span
                                .class("text-ui-xs text-ink-tertiary")
                                .children(
                                  `${answerText} · ${formatMediumDate(h.props.locale, row.createdAt)}`,
                                ),
                            ),
                          row.status !== "pending" &&
                            uiButton(h, {
                              disabled: model.submitting,
                              onPress: WebhooksSettingsMsg.ClickedResendDelivery({
                                deliveryId: row.deliveryId,
                                endpointId: row.endpointId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(tr.t("Webhooks.sendAgain")),
                        );
                    }),
                  ),
              page.more._tag === "Available" &&
                h.div.class("flex justify-center").children(
                  uiButton(h, {
                    disabled: h.queries.deliveries.waiting,
                    onPress: WebhooksSettingsMsg.ClickedLoadMoreDeliveries(),
                    variant: "outline",
                  }).children(tr.t("Webhooks.loadMore")),
                ),
            );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Tags Settings (/settings/tags) — Create / Rename / Recolor / Delete
// ---------------------------------------------------------------------------
