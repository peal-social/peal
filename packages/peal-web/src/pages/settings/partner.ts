import { DateTime, Effect, Exit, Option, Redacted, Result, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy } from "lucide";
import { KeyId } from "peal-domain-access/Key/Key.id";
import {
  accentOf,
  connectOriginOf,
  logoOf,
  maxNameLength,
  originsOf,
  PartnerName,
} from "peal-domain-access/Partner/Details";
import { partnerKeyPermissions, PartnerScope } from "peal-domain-access/Partner/Scope";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiInput,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSettingsTitle,
  uiSkeleton,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { AccessUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { apiErrorKey } from "#settings/errors.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const decodePartnerName = Schema.decodeUnknownOption(PartnerName);

const IssuedPartnerKeySchema = Schema.Struct({
  key: Schema.String,
});

const ApiErrorTagSchema = Schema.Struct({
  _tag: Schema.optionalKey(Schema.String),
});

const ExpiryChoiceSchema = Schema.Literals(["never", "30", "90", "365"]);
type ExpiryChoice = typeof ExpiryChoiceSchema.Type;

const partnerScopeChoices: readonly PartnerScope[] = [
  "workspaces:read",
  "workspaces:write",
  "workspaces:delete",
];

const defaultPartnerScopes: readonly PartnerScope[] = ["workspaces:read", "workspaces:write"];

const defaultPartnerPermissions: readonly string[] = [
  "social-accounts:read",
  "social-accounts:connect",
  "post:read",
  "post:create",
  "post:schedule",
  "post:publish",
  "media:read",
  "media:upload",
];

const copyPartnerSecretCmd = Command.make(
  "SettingsPartner/CopySecret",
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

// ---------------------------------------------------------------------------
// 1. Partner Branding & Return Origins Form (AccessUI.UpdatePartner)
// ---------------------------------------------------------------------------

const ValidationFieldSchema = Schema.Literals([
  "name",
  "logoUrl",
  "accentColor",
  "connectOrigin",
  "returnOrigins",
]);

const PartnerDetailsMsg = UiSchema.TaggedEnum({
  ChangedAccentColor: { value: Schema.String },
  ChangedConnectOrigin: { value: Schema.String },
  ChangedLogoUrl: { value: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedOriginsText: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: AccessUI.UpdatePartner.error },
  Submitted: {},
  Succeeded: {},
});

const parseDetailsInput = (model: {
  readonly accentColor: string;
  readonly connectOrigin: string;
  readonly logoUrl: string;
  readonly name: string;
  readonly originsText: string;
}):
  | {
      readonly ok: true;
      readonly value: {
        readonly accentColor: string | null;
        readonly connectOrigin: string | null;
        readonly logoUrl: string | null;
        readonly name: string;
        readonly returnOrigins: readonly string[];
      };
    }
  | {
      readonly field: typeof ValidationFieldSchema.Type;
      readonly ok: false;
    } => {
  const name = decodePartnerName(model.name);

  if (Option.isNone(name)) {
    return { field: "name", ok: false };
  }

  const trimmedLogo = model.logoUrl.trim();
  let logoUrl: string | null = null;

  if (trimmedLogo !== "") {
    const checked = logoOf(trimmedLogo);

    if (Result.isFailure(checked)) {
      return { field: "logoUrl", ok: false };
    }

    logoUrl = checked.success;
  }

  const trimmedAccent = model.accentColor.trim();
  let accentColor: string | null = null;

  if (trimmedAccent !== "") {
    const checked = accentOf(trimmedAccent);

    if (Result.isFailure(checked)) {
      return { field: "accentColor", ok: false };
    }

    accentColor = checked.success;
  }

  const trimmedConnectOrigin = model.connectOrigin.trim();
  let connectOrigin: string | null = null;

  if (trimmedConnectOrigin !== "") {
    const checked = connectOriginOf(trimmedConnectOrigin);

    if (Result.isFailure(checked)) {
      return { field: "connectOrigin", ok: false };
    }

    connectOrigin = checked.success;
  }

  const lines = model.originsText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const checkedOrigins = originsOf(lines);

  if (Result.isFailure(checkedOrigins)) {
    return { field: "returnOrigins", ok: false };
  }

  return {
    ok: true,
    value: {
      accentColor,
      connectOrigin,
      logoUrl,
      name: name.value,
      returnOrigins: checkedOrigins.success,
    },
  };
};

const PartnerDetailsForm = Html.component({
  message: PartnerDetailsMsg,
  model: Schema.Struct({
    accentColor: Schema.String,
    connectOrigin: Schema.String,
    failure: Schema.NullOr(AccessUI.UpdatePartner.error),
    logoUrl: Schema.String,
    name: Schema.String,
    originsText: Schema.String,
    submitting: Schema.Boolean,
    validationField: Schema.NullOr(ValidationFieldSchema),
  }),
  name: "PartnerDetailsForm",
  props: Schema.Struct({
    accentColor: Schema.NullOr(Schema.String),
    connectOrigin: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
    logoUrl: Schema.NullOr(Schema.String),
    name: Schema.String,
    returnOrigins: Schema.Array(Schema.String),
    workspaceId: Schema.String,
  }),
}).make({
  init: ({ props }) => ({
    accentColor: props.accentColor ?? "",
    connectOrigin: props.connectOrigin ?? "",
    failure: null,
    logoUrl: props.logoUrl ?? "",
    name: props.name,
    originsText: props.returnOrigins.join("\n"),
    submitting: false,
    validationField: null,
  }),
  update: {
    ChangedAccentColor: ($, { value }) =>
      $.evolve({ accentColor: value, failure: null, validationField: null }),
    ChangedConnectOrigin: ($, { value }) =>
      $.evolve({ connectOrigin: value, failure: null, validationField: null }),
    ChangedLogoUrl: ($, { value }) =>
      $.evolve({ failure: null, logoUrl: value, validationField: null }),
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value, validationField: null }),
    ChangedOriginsText: ($, { value }) =>
      $.evolve({ failure: null, originsText: value, validationField: null }),
    ClickedRetryCommand: ($, { commandId }) => {
      const parsed = parseDetailsInput($.model);

      if (!parsed.ok) {
        return $.evolve({ validationField: parsed.field });
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AccessUI.UpdatePartner.make({
          commandId,
          input: {
            accentColor: parsed.value.accentColor,
            connectOrigin: parsed.value.connectOrigin,
            logoUrl: parsed.value.logoUrl,
            name: parsed.value.name,
            returnOrigins: [...parsed.value.returnOrigins],
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => PartnerDetailsMsg.Failed({ error }),
            onSuccess: () => PartnerDetailsMsg.Succeeded(),
          }),
        ),
      );
    },
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const parsed = parseDetailsInput($.model);

      if (!parsed.ok) {
        return $.evolve({ validationField: parsed.field });
      }

      return $.evolve({ failure: null, submitting: true, validationField: null }).run(
        AccessUI.UpdatePartner.make({
          input: {
            accentColor: parsed.value.accentColor,
            connectOrigin: parsed.value.connectOrigin,
            logoUrl: parsed.value.logoUrl,
            name: parsed.value.name,
            returnOrigins: [...parsed.value.returnOrigins],
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => PartnerDetailsMsg.Failed({ error }),
            onSuccess: () => PartnerDetailsMsg.Succeeded(),
          }),
        ),
      );
    },
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ failure: null, submitting: false, validationField: null }).run(
        ShowToastCommand.make({
          id: "partner-details-saved",
          title: tr.t("WorkspaceSettings.partner.saved"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const validAccent = accentOf(model.accentColor);
    const swatchColor = Result.isSuccess(validAccent) ? validAccent.success : null;

    const validationMessage =
      model.validationField === null
        ? null
        : model.validationField === "name"
          ? tr.t("WorkspaceSettings.partner.nameHint")
          : tr.t(`WorkspaceSettings.partner.refusals.${model.validationField}`);

    return uiSettingsCard(
      h,
      uiSettingsCardBody(
        h,
        h.form
          .on("submit", () => PartnerDetailsMsg.Submitted(), { preventDefault: true })
          .class("flex flex-col gap-4")
          .children(
            validationMessage !== null &&
              uiAlert(h, { description: validationMessage, variant: "destructive" }),
            model.failure !== null &&
              commandFailureAlert(h, model.failure, {
                locale: h.props.locale,
                onRetry: (commandId) => PartnerDetailsMsg.ClickedRetryCommand({ commandId }),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attr("for", "partner-brand-name")
                .class(labelClasses)
                .children(tr.t("WorkspaceSettings.partner.name")),
              uiInput(h, {
                id: "partner-brand-name",
                invalid: model.validationField === "name",
                maxLength: maxNameLength,
                onUpdate: (value) => PartnerDetailsMsg.ChangedName({ value }),
                required: true,
                type: "text",
                value: model.name,
              }),
              h.p
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("WorkspaceSettings.partner.nameHint")),
            ),
            h.div.class("grid gap-4 sm:grid-cols-2").children(
              h.div.class("flex flex-col gap-1").children(
                h.label
                  .attr("for", "partner-logo-url")
                  .class(labelClasses)
                  .children(tr.t("WorkspaceSettings.partner.logo")),
                uiInput(h, {
                  id: "partner-logo-url",
                  invalid: model.validationField === "logoUrl",
                  onUpdate: (value) => PartnerDetailsMsg.ChangedLogoUrl({ value }),
                  placeholder: "https://app.example.com/logo.svg",
                  type: "url",
                  value: model.logoUrl,
                }),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("WorkspaceSettings.partner.logoHint")),
              ),
              h.div.class("flex flex-col gap-1").children(
                h.label
                  .attr("for", "partner-accent-color")
                  .class(labelClasses)
                  .children(tr.t("WorkspaceSettings.partner.accent")),
                h.div.class("flex items-center gap-2").children(
                  swatchColor !== null &&
                    h.span
                      .attr("aria-hidden", "true")
                      .class("hairline size-8 shrink-0 rounded-lg")
                      .style({ backgroundColor: swatchColor }),
                  uiInput(h, {
                    className: "flex-1",
                    id: "partner-accent-color",
                    invalid: model.validationField === "accentColor",
                    maxLength: 7,
                    onUpdate: (value) => PartnerDetailsMsg.ChangedAccentColor({ value }),
                    placeholder: "#RRGGBB",
                    type: "text",
                    value: model.accentColor,
                  }),
                ),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("WorkspaceSettings.partner.accentHint")),
              ),
            ),
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attr("for", "partner-connect-origin")
                .class(labelClasses)
                .children(tr.t("WorkspaceSettings.partner.connectOrigin")),
              uiInput(h, {
                id: "partner-connect-origin",
                invalid: model.validationField === "connectOrigin",
                onUpdate: (value) => PartnerDetailsMsg.ChangedConnectOrigin({ value }),
                placeholder: "https://connect.example.com",
                type: "url",
                value: model.connectOrigin,
              }),
              h.p
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("WorkspaceSettings.partner.connectOriginHint")),
            ),
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attr("for", "partner-return-origins")
                .class(labelClasses)
                .children(tr.t("WorkspaceSettings.partner.origins")),
              uiTextarea(h, {
                id: "partner-return-origins",
                invalid: model.validationField === "returnOrigins",
                onUpdate: (value) => PartnerDetailsMsg.ChangedOriginsText({ value }),
                placeholder: "https://app.example.com",
                rows: 3,
                value: model.originsText,
              }),
              h.p
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("WorkspaceSettings.partner.originsHint")),
            ),
            h.div.class("flex justify-end").children(
              uiButton(h, {
                disabled: model.submitting || model.name.trim() === "",
                type: "submit",
                variant: "brand",
              }).children(tr.t("WorkspaceSettings.partner.save")),
            ),
          ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 2. Partner Key Creation Form (secret-holding leaf -> POST /api/partner/keys)
// ---------------------------------------------------------------------------

const PartnerKeyCreateMsg = UiSchema.TaggedEnum({
  ChangedExpiry: { value: ExpiryChoiceSchema },
  ChangedName: { value: Schema.String },
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClosedExpiry: {},
  CopyFinished: { copied: Schema.Boolean },
  CreateFailed: { errorKey: Schema.String },
  Created: { secret: Schema.Redacted(Schema.String) },
  OpenedExpiry: {},
  Submitted: {},
  ToggledPermission: { permission: Schema.String },
  ToggledScope: { scope: PartnerScope },
});

const PartnerKeyCreateEvents = UiSchema.TaggedEnum({
  Created: {},
});

const requestUrlOf = (path: string): URL | null =>
  typeof globalThis.location !== "undefined" && globalThis.location.origin !== ""
    ? new URL(path, globalThis.location.origin)
    : null;

const issuePartnerKeyCmd = Command.make(
  "SettingsPartner/IssuePartnerKey",
  {
    args: Schema.Struct({
      expiryDays: ExpiryChoiceSchema,
      name: Schema.String,
      permissions: Schema.Array(Schema.String),
      scopes: Schema.Array(PartnerScope),
      workspaceId: Schema.String,
    }),
  },
  ({ expiryDays, name, permissions, scopes, workspaceId }) =>
    Effect.gen(function* issueKey() {
      const url = requestUrlOf("/api/partner/keys");

      if (url === null) {
        return PartnerKeyCreateMsg.CreateFailed({ errorKey: "unknown" });
      }

      const now = yield* DateTime.now;
      const expiresAt =
        expiryDays === "never"
          ? undefined
          : DateTime.formatIso(DateTime.add(now, { days: Number(expiryDays) }));

      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(url).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          name,
          permissions,
          scopes,
          ...(expiresAt === undefined ? {} : { expiresAt }),
        }),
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

        return PartnerKeyCreateMsg.CreateFailed({ errorKey });
      }

      const decoded = yield* Schema.decodeUnknownEffect(IssuedPartnerKeySchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => PartnerKeyCreateMsg.CreateFailed({ errorKey: "unknown" }),
        onSome: ({ key }) => PartnerKeyCreateMsg.Created({ secret: Redacted.make(key) }),
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
      Effect.orElseSucceed(() => PartnerKeyCreateMsg.CreateFailed({ errorKey: "unknown" })),
    ),
);

const expiryChoiceOf = (raw: string): ExpiryChoice =>
  raw === "30" || raw === "90" || raw === "365" ? raw : "never";

// Secret-holding leaf so PartnerSettingsPage and its queries hydrate cleanly on SSR.
const PartnerKeyCreateForm = Html.component({
  events: PartnerKeyCreateEvents,
  message: PartnerKeyCreateMsg,
  model: Schema.Struct({
    createErrorKey: Schema.NullOr(Schema.String),
    expiryDays: ExpiryChoiceSchema,
    expiryOpen: Schema.Boolean,
    issuedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    name: Schema.String,
    permissions: Schema.Array(Schema.String),
    scopes: Schema.Array(PartnerScope),
    submitting: Schema.Boolean,
  }),
  name: "PartnerKeyCreateForm",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  restore: false,
}).make({
  init: () => ({
    createErrorKey: null,
    expiryDays: "never" as const,
    expiryOpen: false,
    issuedSecret: null,
    name: "",
    permissions: [...defaultPartnerPermissions],
    scopes: [...defaultPartnerScopes],
    submitting: false,
  }),
  update: {
    ChangedExpiry: ($, { value }) =>
      $.evolve({ createErrorKey: null, expiryDays: value, expiryOpen: false }),
    ChangedName: ($, { value }) => $.evolve({ createErrorKey: null, name: value }),
    ClickedCopySecret: ($) =>
      $.model.issuedSecret === null
        ? $.model
        : $.run(
            copyPartnerSecretCmd
              .make({ secret: $.model.issuedSecret })
              .pipe(Command.map((copied) => PartnerKeyCreateMsg.CopyFinished({ copied }))),
          ),
    ClickedDismissSecret: ($) => $.evolve({ issuedSecret: null }),
    ClosedExpiry: ($) => $.evolve({ expiryOpen: false }),
    CopyFinished: ($, { copied }) => {
      const tr = createTranslator($.props.locale);

      return $.run(
        ShowToastCommand.make({
          id: "partner-key-secret-copy",
          title: copied
            ? tr.t("WorkspaceSettings.apiKeys.copied")
            : tr.t("WorkspaceSettings.apiKeys.copyFailed"),
          type: copied ? "success" : "error",
        }).pipe(Command.asNoop),
      );
    },
    Created: ($, { secret }) =>
      $.evolve({
        createErrorKey: null,
        expiryOpen: false,
        issuedSecret: secret,
        name: "",
        submitting: false,
      }).emit(PartnerKeyCreateEvents.Created()),
    CreateFailed: ($, { errorKey }) => $.evolve({ createErrorKey: errorKey, submitting: false }),
    OpenedExpiry: ($) => $.evolve({ expiryOpen: true }),
    Submitted: ($) =>
      $.model.submitting ||
      $.model.name.trim() === "" ||
      ($.model.scopes.length === 0 && $.model.permissions.length === 0)
        ? $.model
        : $.evolve({ createErrorKey: null, submitting: true }).run(
            issuePartnerKeyCmd.make({
              expiryDays: $.model.expiryDays,
              name: $.model.name.trim(),
              permissions: [...$.model.permissions],
              scopes: [...$.model.scopes],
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
    ToggledScope: ($, { scope }) =>
      $.evolve({
        createErrorKey: null,
        scopes: $.model.scopes.includes(scope)
          ? $.model.scopes.filter((s) => s !== scope)
          : [...$.model.scopes, scope],
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const expiryOptions: readonly { readonly label: string; readonly value: ExpiryChoice }[] = [
      { label: tr.t("WorkspaceSettings.apiKeys.expiresIn", { days: "never" }), value: "never" },
      { label: tr.t("WorkspaceSettings.apiKeys.expiresIn", { days: "30" }), value: "30" },
      { label: tr.t("WorkspaceSettings.apiKeys.expiresIn", { days: "90" }), value: "90" },
      { label: tr.t("WorkspaceSettings.apiKeys.expiresIn", { days: "365" }), value: "365" },
    ];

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
                  "hairline rounded-lg bg-surface-3/60 px-3 py-2 font-mono text-ui-xs break-all text-foreground",
                )
                .children(Redacted.value(model.issuedSecret)),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiButton(h, {
                  onPress: PartnerKeyCreateMsg.ClickedCopySecret(),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("WorkspaceSettings.apiKeys.copy")),
                uiButton(h, {
                  onPress: PartnerKeyCreateMsg.ClickedDismissSecret(),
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
            .on("submit", () => PartnerKeyCreateMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              h.div.class("flex flex-wrap items-end gap-2").children(
                h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                  h.label
                    .attr("for", "partner-key-name")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.partner.keyName")),
                  uiInput(h, {
                    id: "partner-key-name",
                    maxLength: 80,
                    onUpdate: (value) => PartnerKeyCreateMsg.ChangedName({ value }),
                    placeholder: tr.t("WorkspaceSettings.partner.keyNamePlaceholder"),
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                ),
                h.div.class("flex w-44 flex-col gap-1").children(
                  h.label
                    .attr("for", "partner-key-expiry")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.apiKeys.expiry")),
                  uiSelect(h, {
                    ariaLabel: tr.t("WorkspaceSettings.apiKeys.expiry"),
                    id: "partner-key-expiry",
                    items: expiryOptions,
                    key: "partner-key-expiry",
                    onChange: (value) =>
                      PartnerKeyCreateMsg.ChangedExpiry({ value: expiryChoiceOf(value) }),
                    onClose: () => PartnerKeyCreateMsg.ClosedExpiry(),
                    onOpen: () => PartnerKeyCreateMsg.OpenedExpiry(),
                    open: model.expiryOpen,
                    size: "sm",
                    value: model.expiryDays,
                  }),
                ),
                uiButton(h, {
                  disabled:
                    model.submitting ||
                    model.name.trim() === "" ||
                    (model.scopes.length === 0 && model.permissions.length === 0),
                  type: "submit",
                  variant: "brand",
                }).children(
                  model.submitting
                    ? tr.t("WorkspaceSettings.partner.creatingKey")
                    : tr.t("WorkspaceSettings.partner.createKey"),
                ),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.span.class(labelClasses).children(tr.t("WorkspaceSettings.partner.scopes")),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("WorkspaceSettings.partner.scopesHint")),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...partnerScopeChoices.map((scope) => {
                    const selected = model.scopes.includes(scope);

                    return uiButton(h, {
                      onPress: PartnerKeyCreateMsg.ToggledScope({ scope }),
                      pressed: selected,
                      size: "xs",
                      variant: "outline",
                    }).children(scope);
                  }),
                ),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.span.class(labelClasses).children(tr.t("WorkspaceSettings.partner.permissions")),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("WorkspaceSettings.partner.permissionsHint")),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...partnerKeyPermissions.map((permission) => {
                    const selected = model.permissions.includes(permission);

                    return uiButton(h, {
                      onPress: PartnerKeyCreateMsg.ToggledPermission({ permission }),
                      pressed: selected,
                      size: "xs",
                      variant: "outline",
                    }).children(permission);
                  }),
                ),
              ),
            ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 3. Partner Settings Page (/settings/partner)
// ---------------------------------------------------------------------------

const PartnerError = Schema.Union([
  AccessUI.OpenPartner.error,
  AccessUI.RevokePartnerKey.error,
  AccessUI.ClosePartner.error,
]);

const PartnerSettingsMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedCancelClose: {},
  ClickedClose: {},
  ClickedConfirmClose: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRevokeKey: { keyId: KeyId, name: Schema.String },
  Failed: { error: PartnerError },
  KeyCreated: {},
  SubmittedOpen: {},
  Succeeded: {},
});

const retryPartnerCmd = Command.make(
  "SettingsMore/RetryPartner",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => {
    const id = WorkspaceId.make(workspaceId);

    return Effect.all(
      [
        AccessUI.Partnership.invalidate({ key: id }),
        AccessUI.PartnerKeys.invalidate({ key: id }),
        AccessUI.SelfService.invalidate({ input: {} }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid);
  },
);

const refreshPartnerKeysCmd = Command.make(
  "SettingsPartner/RefreshKeys",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AccessUI.PartnerKeys.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

// ---------------------------------------------------------------------------
// 2b. Partner BYO OAuth Apps (leaf calling /api/v1/oauth-apps on home workspace)
// ---------------------------------------------------------------------------

const OAuthAppItemSchema = Schema.Struct({
  clientId: Schema.String,
  id: Schema.String,
  name: Schema.String,
  platform: Schema.String,
});

const OAuthAppListSchema = Schema.Struct({
  items: Schema.Array(OAuthAppItemSchema),
});

const byoPlatformChoices: readonly { readonly label: string; readonly value: string }[] = [
  { label: "Instagram", value: "instagram" },
  { label: "Facebook", value: "facebook" },
  { label: "LinkedIn", value: "linkedin" },
  { label: "TikTok", value: "tiktok" },
  { label: "YouTube", value: "youtube" },
  { label: "Pinterest", value: "pinterest" },
  { label: "X", value: "x" },
  { label: "Threads", value: "threads" },
  { label: "Reddit", value: "reddit" },
  { label: "Snapchat", value: "snapchat" },
  { label: "Slack", value: "slack" },
  { label: "Google Business", value: "googleBusiness" },
];

const PartnerOAuthAppsMsg = UiSchema.TaggedEnum({
  ChangedClientId: { value: Schema.String },
  ChangedClientSecret: { value: Schema.Redacted(Schema.String) },
  ChangedName: { value: Schema.String },
  ChangedPlatform: { value: Schema.String },
  ClickedRemove: { id: Schema.String },
  ClosedPlatform: {},
  Created: { item: OAuthAppItemSchema },
  Failed: { errorKey: Schema.String },
  Loaded: { items: Schema.Array(OAuthAppItemSchema) },
  OpenedPlatform: {},
  Removed: { id: Schema.String },
  Submitted: {},
});

const loadOAuthAppsCmd = Command.make(
  "SettingsPartner/LoadOAuthApps",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.gen(function* loadApps() {
      const url = requestUrlOf("/api/v1/oauth-apps");

      if (url === null) {
        return PartnerOAuthAppsMsg.Loaded({ items: [] });
      }

      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.get(url).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
      );
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return PartnerOAuthAppsMsg.Loaded({ items: [] });
      }

      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));
      const decoded = yield* Schema.decodeUnknownEffect(OAuthAppListSchema)(raw).pipe(
        Effect.option,
      );

      return PartnerOAuthAppsMsg.Loaded({
        items: Option.match(decoded, {
          onNone: () => [],
          onSome: ({ items }) => [...items],
        }),
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
      Effect.orElseSucceed(() => PartnerOAuthAppsMsg.Loaded({ items: [] })),
    ),
);

const createOAuthAppCmd = Command.make(
  "SettingsPartner/CreateOAuthApp",
  {
    args: Schema.Struct({
      clientId: Schema.String,
      clientSecret: Schema.Redacted(Schema.String),
      name: Schema.String,
      platform: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ clientId, clientSecret, name, platform, workspaceId }) =>
    Effect.gen(function* createApp() {
      const url = requestUrlOf("/api/v1/oauth-apps");

      if (url === null) {
        return PartnerOAuthAppsMsg.Failed({ errorKey: "unknown" });
      }

      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(url).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          clientId,
          clientSecret: Redacted.value(clientSecret),
          name,
          platform,
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        return PartnerOAuthAppsMsg.Failed({
          errorKey: res.status === 403 ? "forbidden" : "unknown",
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(OAuthAppItemSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => PartnerOAuthAppsMsg.Failed({ errorKey: "unknown" }),
        onSome: (item) => PartnerOAuthAppsMsg.Created({ item }),
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
      Effect.orElseSucceed(() => PartnerOAuthAppsMsg.Failed({ errorKey: "unknown" })),
    ),
);

const removeOAuthAppCmd = Command.make(
  "SettingsPartner/RemoveOAuthApp",
  { args: Schema.Struct({ id: Schema.String, workspaceId: Schema.String }) },
  ({ id, workspaceId }) =>
    Effect.gen(function* removeApp() {
      const url = requestUrlOf(`/api/v1/oauth-apps/${encodeURIComponent(id)}`);

      if (url === null) {
        return PartnerOAuthAppsMsg.Failed({ errorKey: "unknown" });
      }

      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.delete(url).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
      );
      const res = yield* client.execute(req);

      return res.status >= 200 && res.status < 300
        ? PartnerOAuthAppsMsg.Removed({ id })
        : PartnerOAuthAppsMsg.Failed({ errorKey: res.status === 403 ? "forbidden" : "unknown" });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
      Effect.orElseSucceed(() => PartnerOAuthAppsMsg.Failed({ errorKey: "unknown" })),
    ),
);

const PartnerOAuthAppsSection = Html.component({
  message: PartnerOAuthAppsMsg,
  model: Schema.Struct({
    clientId: Schema.String,
    clientSecret: Schema.Redacted(Schema.String),
    errorKey: Schema.NullOr(Schema.String),
    items: Schema.Array(OAuthAppItemSchema),
    loaded: Schema.Boolean,
    name: Schema.String,
    platform: Schema.String,
    platformOpen: Schema.Boolean,
    submitting: Schema.Boolean,
  }),
  name: "PartnerOAuthAppsSection",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  restore: false,
}).make({
  init: ($) =>
    $.set({
      clientId: "",
      clientSecret: Redacted.make(""),
      errorKey: null,
      items: [],
      loaded: false,
      name: "",
      platform: "instagram",
      platformOpen: false,
      submitting: false,
    }).run(loadOAuthAppsCmd.make({ workspaceId: $.props.workspaceId })),
  update: {
    ChangedClientId: ($, { value }) => $.evolve({ clientId: value, errorKey: null }),
    ChangedClientSecret: ($, { value }) => $.evolve({ clientSecret: value, errorKey: null }),
    ChangedName: ($, { value }) => $.evolve({ errorKey: null, name: value }),
    ChangedPlatform: ($, { value }) =>
      $.evolve({ errorKey: null, platform: value, platformOpen: false }),
    ClickedRemove: ($, { id }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ errorKey: null, submitting: true }).run(
            removeOAuthAppCmd.make({ id, workspaceId: $.props.workspaceId }),
          ),
    ClosedPlatform: ($) => $.evolve({ platformOpen: false }),
    Created: ($, { item }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        clientId: "",
        clientSecret: Redacted.make(""),
        errorKey: null,
        items: [item, ...$.model.items],
        name: "",
        platformOpen: false,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `partner-oauth-app-added-${item.id}`,
          title: tr.t("WorkspaceSettings.partner.oauthAppAdded"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { errorKey }) => $.evolve({ errorKey, submitting: false }),
    Loaded: ($, { items }) => $.evolve({ items: [...items], loaded: true }),
    OpenedPlatform: ($) => $.evolve({ platformOpen: true }),
    Removed: ($, { id }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        errorKey: null,
        items: $.model.items.filter((item) => item.id !== id),
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `partner-oauth-app-removed-${id}`,
          title: tr.t("WorkspaceSettings.partner.oauthAppRemoved"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Submitted: ($) => {
      const secret = Redacted.value($.model.clientSecret).trim();

      if (
        $.model.submitting ||
        $.model.name.trim() === "" ||
        $.model.clientId.trim() === "" ||
        secret === ""
      ) {
        return $.model;
      }

      return $.evolve({ errorKey: null, submitting: true }).run(
        createOAuthAppCmd.make({
          clientId: $.model.clientId.trim(),
          clientSecret: Redacted.make(secret),
          name: $.model.name.trim(),
          platform: $.model.platform,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-3").children(
      model.errorKey !== null &&
        uiAlert(h, {
          description: tr.t(`Settings.errors.${model.errorKey}`),
          variant: "destructive",
        }),
      uiSettingsCard(
        h,
        uiSettingsCardBody(
          h,
          h.form
            .on("submit", () => PartnerOAuthAppsMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              h.div.class("grid gap-3 sm:grid-cols-2").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "partner-oauth-platform")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.partner.oauthAppPlatform")),
                  uiSelect(h, {
                    ariaLabel: tr.t("WorkspaceSettings.partner.oauthAppPlatform"),
                    id: "partner-oauth-platform",
                    items: byoPlatformChoices,
                    key: "partner-oauth-platform",
                    onChange: (value) => PartnerOAuthAppsMsg.ChangedPlatform({ value }),
                    onClose: () => PartnerOAuthAppsMsg.ClosedPlatform(),
                    onOpen: () => PartnerOAuthAppsMsg.OpenedPlatform(),
                    open: model.platformOpen,
                    size: "sm",
                    value: model.platform,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "partner-oauth-name")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.partner.oauthAppName")),
                  uiInput(h, {
                    id: "partner-oauth-name",
                    maxLength: 100,
                    onUpdate: (value) => PartnerOAuthAppsMsg.ChangedName({ value }),
                    placeholder: tr.t("WorkspaceSettings.partner.oauthAppNamePlaceholder"),
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                ),
              ),
              h.div.class("grid gap-3 sm:grid-cols-2").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "partner-oauth-client-id")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.partner.oauthAppClientId")),
                  uiInput(h, {
                    id: "partner-oauth-client-id",
                    onUpdate: (value) => PartnerOAuthAppsMsg.ChangedClientId({ value }),
                    required: true,
                    type: "text",
                    value: model.clientId,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "partner-oauth-client-secret")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.partner.oauthAppClientSecret")),
                  uiInput(h, {
                    id: "partner-oauth-client-secret",
                    onUpdate: (value) =>
                      PartnerOAuthAppsMsg.ChangedClientSecret({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.clientSecret),
                  }),
                ),
              ),
              h.div.class("flex justify-end").children(
                uiButton(h, {
                  disabled:
                    model.submitting ||
                    model.name.trim() === "" ||
                    model.clientId.trim() === "" ||
                    Redacted.value(model.clientSecret).trim() === "",
                  type: "submit",
                  variant: "outline",
                }).children(
                  model.submitting
                    ? tr.t("WorkspaceSettings.partner.oauthAppAdding")
                    : tr.t("WorkspaceSettings.partner.oauthAppAdd"),
                ),
              ),
            ),
        ),
      ),
      !model.loaded
        ? uiSkeleton(h, "h-12 w-full")
        : model.items.length === 0
          ? uiSettingsCard(
              h,
              uiSettingsCardBody(
                h,
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("WorkspaceSettings.partner.oauthAppsEmpty")),
              ),
            )
          : uiSettingsCard(
              h,
              ...model.items.map((item) =>
                h.div
                  .key(item.id)
                  .class(
                    "flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3 text-ui-xs",
                  )
                  .children(
                    h.div
                      .class("flex min-w-0 flex-1 flex-col gap-0.5")
                      .children(
                        h.div
                          .class("flex flex-wrap items-center gap-2")
                          .children(
                            h.span.class("font-medium text-foreground").children(item.name),
                            uiBadge(h, item.platform, "outline"),
                          ),
                        h.span.class("font-mono text-ink-tertiary").children(item.clientId),
                      ),
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: PartnerOAuthAppsMsg.ClickedRemove({ id: item.id }),
                      size: "xs",
                      variant: "destructive",
                    }).children(tr.t("WorkspaceSettings.partner.oauthAppRemove")),
                  ),
              ),
            ),
    );
  },
});

export const PartnerSettingsPage = Html.component({
  message: PartnerSettingsMsg,
  model: Schema.Struct({
    confirmingClose: Schema.Boolean,
    failure: Schema.NullOr(PartnerError),
    lastAction: Schema.NullOr(Schema.Literals(["close", "open", "revoke"])),
    lastKeyId: Schema.NullOr(KeyId),
    lastKeyName: Schema.NullOr(Schema.String),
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
    selfService: {
      args: () => ({ input: {} }),
      query: AccessUI.SelfService,
    },
  },
}).make({
  init: () => ({
    confirmingClose: false,
    failure: null,
    lastAction: null,
    lastKeyId: null,
    lastKeyName: null,
    name: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ name: value, validationError: null }),
    ClickedCancelClose: ($) => $.evolve({ confirmingClose: false }),
    ClickedClose: ($) => $.evolve({ confirmingClose: true, failure: null }),
    ClickedConfirmClose: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            confirmingClose: false,
            failure: null,
            lastAction: "close",
            lastKeyId: null,
            lastKeyName: null,
            submitting: true,
          }).run(
            AccessUI.ClosePartner.make({
              input: { workspaceId: WorkspaceId.make($.props.workspaceId) },
            }).pipe(
              Command.match({
                onFailure: (error) => PartnerSettingsMsg.Failed({ error }),
                onSuccess: () => PartnerSettingsMsg.Succeeded(),
              }),
            ),
          ),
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

      if ($.model.lastAction === "close") {
        return $.evolve({ failure: null, submitting: true }).run(
          AccessUI.ClosePartner.make({
            commandId,
            input: { workspaceId: WorkspaceId.make($.props.workspaceId) },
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
    ClickedRevokeKey: ($, { keyId, name }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            lastAction: "revoke",
            lastKeyId: keyId,
            lastKeyName: name,
            submitting: true,
          }).run(
            AccessUI.RevokePartnerKey.make({ input: { keyId } }).pipe(
              Command.match({
                onFailure: (error) => PartnerSettingsMsg.Failed({ error }),
                onSuccess: () => PartnerSettingsMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    KeyCreated: ($) =>
      $.run(refreshPartnerKeysCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    SubmittedOpen: ($) => {
      const name = decodePartnerName($.model.name);

      if ($.model.submitting || Option.isNone(name)) {
        const tr = createTranslator($.props.locale);

        return $.evolve({ validationError: tr.t("WorkspaceSettings.partner.nameRequired") });
      }

      return $.evolve({
        failure: null,
        lastAction: "open",
        lastKeyId: null,
        lastKeyName: null,
        submitting: true,
      }).run(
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
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);
      const revokedName = $.model.lastAction === "revoke" ? $.model.lastKeyName : null;
      const next = $.evolve({
        confirmingClose: false,
        failure: null,
        lastAction: null,
        lastKeyId: null,
        lastKeyName: null,
        name: "",
        submitting: false,
      });

      return revokedName !== null
        ? next.run(
            ShowToastCommand.make({
              id: "partner-key-revoked",
              title: tr.t("WorkspaceSettings.partner.keyRevoked", { name: revokedName }),
              type: "success",
            }).pipe(Command.asNoop),
          )
        : next;
    },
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
      Option.match(AsyncResult.value(h.queries.partnership), {
        onNone: () =>
          uiSettingsGroup(
            h,
            {
              description: tr.t("WorkspaceSettings.partner.description"),
              heading: "page",
              title: tr.t("WorkspaceShell.pages.partner"),
            },
            AsyncResult.isFailure(h.queries.partnership)
              ? readFailureAlert(h, readFailureOf(h.queries.partnership), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: PartnerSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          ),
        onSome: (snap) => {
          const openState = Option.match(snap.state, {
            onNone: () => null,
            onSome: (state) => (state._tag === "Open" ? state : null),
          });

          if (openState === null) {
            const canOpen = Option.match(AsyncResult.value(h.queries.selfService), {
              onNone: () => null,
              onSome: ({ canOpen: allowed }) => allowed,
            });

            return uiSettingsGroup(
              h,
              {
                description: tr.t("WorkspaceSettings.partner.description"),
                heading: "page",
                title: tr.t("WorkspaceShell.pages.partner"),
              },
              canOpen === null
                ? uiSkeleton(h, "h-16 w-full")
                : canOpen
                  ? uiSettingsCard(
                      h,
                      uiSettingsCardBody(
                        h,
                        h.div.class("flex flex-col gap-3").children(
                          h.p
                            .class("text-ui-xs text-ink-tertiary")
                            .children(tr.t("WorkspaceSettings.partner.openIntro")),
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
                                  .children(tr.t("WorkspaceSettings.partner.name")),
                                uiInput(h, {
                                  id: "partner-name",
                                  maxLength: maxNameLength,
                                  onUpdate: (value) => PartnerSettingsMsg.ChangedName({ value }),
                                  required: true,
                                  type: "text",
                                  value: model.name,
                                }),
                              ),
                              uiButton(h, {
                                disabled: model.submitting,
                                type: "submit",
                                variant: "brand",
                              }).children(
                                model.submitting
                                  ? tr.t("WorkspaceSettings.partner.opening")
                                  : tr.t("WorkspaceSettings.partner.open"),
                              ),
                            ),
                        ),
                      ),
                    )
                  : uiAlert(h, {
                      description: tr.t("WorkspaceSettings.partner.askOperator"),
                    }),
            );
          }

          const customers = Object.entries(openState.customers);

          return h.div.class("flex flex-col gap-11 [&>[data-slot=settings-title]]:-mb-3").children(
            uiSettingsTitle(h, {
              description: tr.t("WorkspaceSettings.partner.description"),
              title: tr.t("WorkspaceShell.pages.partner"),
            }),
            uiSettingsGroup(
              h,
              {
                title: tr.t("WorkspaceSettings.partner.accountTitle"),
              },
              uiSettingsCard(
                h,
                uiSettingsRow(
                  h,
                  {
                    description: tr.t("WorkspaceSettings.partner.customerWorkspaces", {
                      count: customers.length,
                    }),
                    label: openState.name,
                  },
                  uiBadge(h, tr.t("WorkspaceSettings.partner.activeBadge"), "default"),
                ),
              ),
              PartnerDetailsForm(h, {
                key: `partner-details-${h.props.workspaceId}`,
                props: {
                  accentColor: openState.accentColor,
                  connectOrigin: openState.connectOrigin ?? null,
                  locale: h.props.locale,
                  logoUrl: openState.logoUrl,
                  name: openState.name,
                  returnOrigins: [...openState.returnOrigins],
                  workspaceId: h.props.workspaceId,
                },
              }),
            ),
            uiSettingsGroup(
              h,
              {
                description: tr.t("WorkspaceSettings.partner.keysHint"),
                title: tr.t("WorkspaceSettings.partner.keysTitle"),
              },
              PartnerKeyCreateForm(h, {
                key: `partner-key-create-${h.props.workspaceId}`,
                onEmit: (event) =>
                  event._tag === "Created" ? PartnerSettingsMsg.KeyCreated() : undefined,
                props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
              }),
              Option.match(AsyncResult.value(h.queries.partnerKeys), {
                onNone: () =>
                  AsyncResult.isFailure(h.queries.partnerKeys)
                    ? readFailureAlert(h, readFailureOf(h.queries.partnerKeys), {
                        fallbackKey: "Refusals.unknown",
                        locale: h.props.locale,
                        onRetry: PartnerSettingsMsg.ClickedRetryRead(),
                        tr,
                        workspaceId: h.props.workspaceId,
                      })
                    : uiSkeleton(h, "h-16 w-full"),
                onSome: (keysSnap) => {
                  const entries = Option.match(keysSnap.state, {
                    onNone: () => [],
                    onSome: (s) => Object.entries(s.keys),
                  });

                  return entries.length === 0
                    ? uiSettingsCard(
                        h,
                        uiSettingsCardBody(
                          h,
                          h.p
                            .class("text-ui-xs text-ink-tertiary")
                            .children(tr.t("WorkspaceSettings.partner.noKeys")),
                        ),
                      )
                    : uiSettingsCard(
                        h,
                        ...entries.map(([keyId, item]) =>
                          h.div
                            .key(keyId)
                            .class(
                              "flex min-h-15 flex-wrap items-center justify-between gap-2 px-4 py-3 text-ui-xs",
                            )
                            .children(
                              h.div.class("flex min-w-0 flex-1 flex-col gap-1").children(
                                h.div.class("flex flex-wrap items-center gap-2").children(
                                  h.span
                                    .class("font-medium text-foreground")
                                    .children(`${item.name} (${item.start}…)`),
                                  uiBadge(
                                    h,
                                    tr.t("WorkspaceSettings.partner.keyStatus", {
                                      status: item.revokedAt === null ? "active" : "revoked",
                                    }),
                                    item.revokedAt === null ? "default" : "outline",
                                  ),
                                ),
                                item.scopes.length > 0 &&
                                  h.div
                                    .class("flex flex-wrap gap-1")
                                    .children(
                                      ...item.scopes.map((scope) => uiBadge(h, scope, "outline")),
                                    ),
                              ),
                              item.revokedAt === null &&
                                uiButton(h, {
                                  ariaLabel: tr.t("WorkspaceSettings.partner.revokeKey", {
                                    name: item.name,
                                  }),
                                  disabled: model.submitting,
                                  onPress: PartnerSettingsMsg.ClickedRevokeKey({
                                    keyId: KeyId.make(keyId),
                                    name: item.name,
                                  }),
                                  size: "xs",
                                  variant: "destructive",
                                }).children(tr.t("WorkspaceSettings.partner.revoke")),
                            ),
                        ),
                      );
                },
              }),
            ),
            uiSettingsGroup(
              h,
              {
                description: tr.t("WorkspaceSettings.partner.oauthAppsHint"),
                title: tr.t("WorkspaceSettings.partner.oauthAppsTitle"),
              },
              PartnerOAuthAppsSection(h, {
                key: `partner-oauth-apps-${h.props.workspaceId}`,
                props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
              }),
            ),
            uiSettingsGroup(
              h,
              { title: tr.t("WorkspaceSettings.partner.workspacesTitle") },
              customers.length === 0
                ? uiSettingsCard(
                    h,
                    uiSettingsCardBody(
                      h,
                      h.p
                        .class("text-ui-xs text-ink-tertiary")
                        .children(tr.t("WorkspaceSettings.partner.noWorkspaces")),
                    ),
                  )
                : uiSettingsCard(
                    h,
                    ...customers.map(([customerId, customer]) =>
                      h.div
                        .key(customerId)
                        .class(
                          "flex min-h-15 flex-wrap items-center justify-between gap-2 px-4 py-3 text-ui-xs",
                        )
                        .children(
                          h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                            h.span.class("font-medium text-foreground").children(customer.name),
                            h.span.class("text-ink-tertiary").children(
                              tr.t("WorkspaceSettings.partner.customerLine", {
                                externalId: customer.externalId ?? "none",
                              }),
                            ),
                          ),
                          h.code
                            .class(
                              "hairline rounded-lg bg-surface-3/60 px-2 py-0.5 font-mono text-ui-xs text-ink-muted",
                            )
                            .children(customerId),
                        ),
                    ),
                  ),
            ),
            uiSettingsGroup(
              h,
              {
                danger: true,
                description: tr.t("WorkspaceSettings.partner.closeHint"),
                title: tr.t("WorkspaceSettings.partner.closeTitle"),
              },
              uiSettingsCard(
                h,
                uiSettingsRow(
                  h,
                  {
                    description:
                      customers.length > 0
                        ? tr.t("WorkspaceSettings.partner.refusals.PartnerOwnsWorkspaces")
                        : tr.t("WorkspaceSettings.partner.closeHint"),
                    label: tr.t("WorkspaceSettings.partner.closeTitle"),
                  },
                  model.confirmingClose
                    ? h.div.class("flex items-center gap-2").children(
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: PartnerSettingsMsg.ClickedCancelClose(),
                          variant: "outline",
                        }).children(tr.t("ConnectLink.back")),
                        uiButton(h, {
                          disabled: model.submitting || customers.length > 0,
                          onPress: PartnerSettingsMsg.ClickedConfirmClose(),
                          variant: "destructive",
                        }).children(
                          model.submitting
                            ? tr.t("WorkspaceSettings.partner.closing")
                            : tr.t("WorkspaceSettings.partner.close"),
                        ),
                      )
                    : uiButton(h, {
                        disabled: model.submitting || customers.length > 0,
                        onPress: PartnerSettingsMsg.ClickedClose(),
                        variant: "destructive",
                      }).children(tr.t("WorkspaceSettings.partner.close")),
                ),
              ),
            ),
          );
        },
      }),
    );
  },
});
