import { Effect, Exit, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy } from "lucide";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { PartnerName } from "peal-domain-access/Partner/Details";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emptySecurityIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AccessUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { mayPublish, publishingPermissions } from "#settings/api-key-publishing.ts";
import { apiErrorKey } from "#settings/errors.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const decodePartnerName = Schema.decodeUnknownOption(PartnerName);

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
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ failure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: "ws-two-step-updated",
          title:
            $.model.lastRequired === true ? tr.t("TwoStep.requireOn") : tr.t("TwoStep.requireOff"),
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
                  description: tr.t("TwoStep.securityAbout"),
                  label: tr.t("TwoStep.requireLabel"),
                },
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: SecuritySettingsMsg.ClickedToggleTwoStep({ required: !required }),
                  size: "sm",
                  variant: required ? "secondary" : "brand",
                }).children(
                  h.props.locale === "en"
                    ? required
                      ? "Required (turn off)"
                      : "Optional (require)"
                    : required
                      ? tr.t("TwoStep.stopRequiring")
                      : tr.t("TwoStep.requireConfirmAction"),
                ),
              );
            },
          }),
        ),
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

const ApiErrorTagSchema = Schema.Struct({
  _tag: Schema.optionalKey(Schema.String),
});

const apiKeyPermissionChoices: readonly string[] = [
  "post:read",
  "post:create",
  ...publishingPermissions,
];

const copyApiKeySecretCmd = Command.make(
  "SettingsSecurity/CopySecret",
  { args: Schema.Struct({ secret: Schema.Redacted(Schema.String) }) },
  ({ secret }) =>
    Effect.promise(async () => {
      try {
        await globalThis.navigator.clipboard.writeText(Redacted.value(secret));

        return true;
      } catch {
        return false;
      }
    }),
);

const ApiKeyCreateMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  CopyFinished: { copied: Schema.Boolean },
  CreateFailed: { errorKey: Schema.String },
  Created: { secret: Schema.Redacted(Schema.String) },
  Submitted: {},
  ToggledPermission: { permission: Schema.String },
});

const ApiKeyCreateEvents = UiSchema.TaggedEnum({
  Created: {},
});

const ApiKeysMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRevoke: { keyId: KeyId },
  KeyCreated: {},
  RevokeFailed: { error: AccessUI.RevokeKey.error },
  Revoked: {},
});

const retryKeysCmd = Command.make(
  "SettingsMore/RetryKeys",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AccessUI.Keys.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const issueApiKeyCmd = Command.make(
  "SettingsMore/IssueApiKey",
  {
    args: Schema.Struct({
      name: Schema.String,
      permissions: Schema.Array(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ name, permissions, workspaceId }) =>
    Effect.gen(function* issueKey() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/keys").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({ name, permissions }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const tagOption = yield* Schema.decodeUnknownEffect(ApiErrorTagSchema)(raw).pipe(
          Effect.option,
        );
        const tag = Option.flatMap(tagOption, (body) => Option.fromUndefinedOr(body._tag));
        const errorKey = Option.match(tag, {
          onNone: () =>
            res.status === 403 ? "forbidden" : res.status === 429 ? "tooManyRequests" : "unknown",
          onSome: (_tag) => Option.getOrElse(apiErrorKey(Exit.fail({ _tag })), () => "unknown"),
        });

        return ApiKeyCreateMsg.CreateFailed({ errorKey });
      }

      const decoded = yield* Schema.decodeUnknownEffect(IssuedKeySchema)(raw).pipe(Effect.option);

      return Option.match(decoded, {
        onNone: () => ApiKeyCreateMsg.CreateFailed({ errorKey: "unknown" }),
        onSome: ({ key }) => ApiKeyCreateMsg.Created({ secret: Redacted.make(key) }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ApiKeyCreateMsg.CreateFailed({ errorKey: "unknown" })),
    ),
);

// Secret-holding leaf so ApiKeysSettingsPage and its AccessUI.Keys query hydrate on SSR.
const ApiKeyCreateForm = Html.component({
  events: ApiKeyCreateEvents,
  message: ApiKeyCreateMsg,
  model: Schema.Struct({
    createErrorKey: Schema.NullOr(Schema.String),
    issuedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    name: Schema.String,
    permissions: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "ApiKeyCreateForm",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
}).make({
  init: () => ({
    createErrorKey: null,
    issuedSecret: null,
    name: "",
    permissions: ["post:read", "post:create"],
    submitting: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ createErrorKey: null, name: value }),
    ClickedCopySecret: ($) =>
      $.model.issuedSecret === null
        ? $.model
        : $.run(
            copyApiKeySecretCmd
              .make({ secret: $.model.issuedSecret })
              .pipe(Command.map((copied) => ApiKeyCreateMsg.CopyFinished({ copied }))),
          ),
    ClickedDismissSecret: ($) => $.evolve({ issuedSecret: null }),
    CopyFinished: ($, { copied }) => {
      const tr = createTranslator($.props.locale);

      return $.run(
        ShowToastCommand.make({
          id: "api-key-secret-copy",
          title: copied
            ? tr.t("WorkspaceSettings.apiKeys.copied")
            : tr.t("WorkspaceSettings.apiKeys.copyFailed"),
          type: copied ? "success" : "error",
        }).pipe(Command.asNoop),
      );
    },
    Created: ($, { secret }) =>
      $.evolve({ createErrorKey: null, issuedSecret: secret, name: "", submitting: false }).emit(
        ApiKeyCreateEvents.Created(),
      ),
    CreateFailed: ($, { errorKey }) => $.evolve({ createErrorKey: errorKey, submitting: false }),
    Submitted: ($) =>
      $.model.submitting || $.model.name.trim() === "" || $.model.permissions.length === 0
        ? $.model
        : $.evolve({ createErrorKey: null, submitting: true }).run(
            issueApiKeyCmd.make({
              name: $.model.name.trim(),
              permissions: $.model.permissions,
              workspaceId: $.props.workspaceId,
            }),
          ),
    ToggledPermission: ($, { permission }) =>
      $.evolve({
        createErrorKey: null,
        permissions: $.model.permissions.includes(permission)
          ? $.model.permissions.filter((p) => p !== permission)
          : [...$.model.permissions, permission],
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const canDraftPublish = mayPublish(model.permissions);

    return h.div.class("flex flex-col gap-3").children(
      model.createErrorKey !== null &&
        uiAlert(h, {
          description: tr.t(`Settings.errors.${model.createErrorKey}`),
          variant: "destructive",
        }),
      model.issuedSecret !== null &&
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-2.5").children(
              h.p
                .class("text-ui font-medium text-foreground")
                .children(tr.t("WorkspaceSettings.apiKeys.createdTitle")),
              h.p
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("WorkspaceSettings.apiKeys.createdDescription")),
              h.code
                .class(
                  "hairline rounded-control bg-surface-3/60 px-3 py-2 font-mono text-ui-xs break-all text-foreground",
                )
                .children(Redacted.value(model.issuedSecret)),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiButton(h, {
                  onPress: ApiKeyCreateMsg.ClickedCopySecret(),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("WorkspaceSettings.apiKeys.copy")),
                uiButton(h, {
                  onPress: ApiKeyCreateMsg.ClickedDismissSecret(),
                  size: "xs",
                  variant: "brand",
                }).children(tr.t("WorkspaceSettings.apiKeys.done")),
              ),
            ),
          ),
        ),
      uiSettingsCard(
        h,
        uiSettingsCardBody(
          h,
          h.form
            .on("submit", () => ApiKeyCreateMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              h.div.class("flex flex-wrap items-end gap-2").children(
                h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                  h.label
                    .attr("for", "api-key-name")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.apiKeys.name")),
                  uiInput(h, {
                    id: "api-key-name",
                    onUpdate: (value) => ApiKeyCreateMsg.ChangedName({ value }),
                    placeholder: "CI / automation",
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                ),
                uiButton(h, {
                  disabled:
                    model.submitting || model.name.trim() === "" || model.permissions.length === 0,
                  size: "sm",
                  type: "submit",
                  variant: "brand",
                }).children(
                  model.submitting
                    ? tr.t("WorkspaceSettings.apiKeys.creating")
                    : tr.t("WorkspaceSettings.apiKeys.create"),
                ),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                  h.span
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.apiKeys.permissions")),
                  uiBadge(
                    h,
                    tr.t("WorkspaceSettings.apiKeys.publishing", {
                      allowed: canDraftPublish ? "yes" : "no",
                    }),
                    canDraftPublish ? "default" : "outline",
                  ),
                ),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("WorkspaceSettings.apiKeys.permissionsHint")),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...apiKeyPermissionChoices.map((permission) => {
                    const selected = model.permissions.includes(permission);

                    return uiButton(h, {
                      onPress: ApiKeyCreateMsg.ToggledPermission({ permission }),
                      size: "xs",
                      variant: selected ? "secondary" : "outline",
                    })
                      .attr("aria-pressed", selected ? "true" : "false")
                      .children(permission);
                  }),
                ),
              ),
            ),
        ),
      ),
    );
  },
});

export const ApiKeysSettingsPage = Html.component({
  message: ApiKeysMsg,
  model: Schema.Struct({
    lastRevokeId: Schema.NullOr(KeyId),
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
    lastRevokeId: null,
    revokeFailure: null,
    submitting: false,
  }),
  update: {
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
    KeyCreated: ($) =>
      $.run(retryKeysCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Revoked: ($) =>
      $.evolve({ lastRevokeId: null, revokeFailure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: "api-key-revoked",
          title: "API key revoked.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    RevokeFailed: ($, { error }) => $.evolve({ revokeFailure: error, submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.revokeFailure !== null &&
        commandFailureAlert(h, model.revokeFailure, {
          locale: h.props.locale,
          onRetry: (commandId) => ApiKeysMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("WorkspaceSettings.apiKeys.description"),
          title: tr.t("WorkspaceShell.pages.apiKeys"),
        },
        ApiKeyCreateForm(h, {
          key: `api-key-create-${h.props.workspaceId}`,
          onEmit: (event) => (event._tag === "Created" ? ApiKeysMsg.KeyCreated() : undefined),
          props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
        }),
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
              ? uiEmptyState(h, {
                  illustration: emptySecurityIllustration(h),
                  title: tr.t("WorkspaceSettings.apiKeys.empty"),
                })
              : uiListFrame(
                  h,
                  ...entries.map(([keyId, item]) => {
                    const keyCanPublish = mayPublish(item.permissions);

                    return h.div
                      .key(keyId)
                      .class(
                        "flex min-h-15 flex-wrap items-center justify-between gap-2 px-4 py-3 text-ui-xs",
                      )
                      .children(
                        h.div.class("flex min-w-0 flex-1 flex-col gap-1").children(
                          h.div.class("flex flex-wrap items-center gap-2").children(
                            h.span.class("font-medium text-foreground").children(item.name),
                            uiBadge(
                              h,
                              tr.t("WorkspaceSettings.apiKeys.publishing", {
                                allowed: keyCanPublish ? "yes" : "no",
                              }),
                              keyCanPublish ? "default" : "outline",
                            ),
                          ),
                          h.span
                            .class("font-mono text-muted-foreground")
                            .children(
                              `${tr.t("WorkspaceSettings.apiKeys.startsWith", { start: item.start })} · ${item.revokedAt === null ? "Active" : "Revoked"}`,
                            ),
                        ),
                        item.revokedAt === null &&
                          uiButton(h, {
                            ariaLabel: tr.t("WorkspaceSettings.apiKeys.revokeKey", {
                              name: item.name,
                            }),
                            disabled: model.submitting,
                            onPress: ApiKeysMsg.ClickedRevoke({ keyId: KeyId.make(keyId) }),
                            size: "xs",
                            variant: "destructive",
                          }).children(tr.t("WorkspaceSettings.apiKeys.revoke")),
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
          onSome: (snap) => {
            const openState = Option.match(snap.state, {
              onNone: () => null,
              onSome: (state) => (state._tag === "Open" ? state : null),
            });

            return openState === null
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
                          uiInput(h, {
                            id: "partner-name",
                            onUpdate: (value) => PartnerSettingsMsg.ChangedName({ value }),
                            required: true,
                            type: "text",
                            value: model.name,
                          }),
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
                      description: `${String(Object.keys(openState.customers).length)} customer workspace(s)`,
                      label: openState.name,
                    },
                    uiBadge(h, "Active partner", "default"),
                  ),
                );
          },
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
                      .class(
                        "flex min-h-15 items-center justify-between gap-2 px-4 py-3 text-ui-xs",
                      )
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
