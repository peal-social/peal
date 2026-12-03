import { Effect, Schema } from "effect";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  inputClasses,
  labelClasses,
  uiAlert,
  uiButton,
  uiLinkButton,
} from "peal-ui/effect/primitives";
import { AccessUI } from "#api/domain-ui.ts";
import { loadAnew } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame, setupFrame } from "#pages/shell.ts";
import { AppRoute, localizePath } from "#routes.ts";
import { suggestedSlugOf } from "#workspaces/new-workspace.ts";
import { isWorkspaceSlug } from "#workspaces/workspace-slug.ts";

// ---------------------------------------------------------------------------
// Create Workspace Form (used on `/` when no workspace & `/create`)
// ---------------------------------------------------------------------------

const CreateWsMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ChangedSlug: { value: Schema.String },
  Created: { workspaceId: Schema.String },
  Failed: { message: Schema.String },
  Submitted: {},
});

const newWorkspaceId = (): WorkspaceId =>
  WorkspaceId.make(`ws_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`);

export const CreateWorkspaceComponent = Html.component({
  message: CreateWsMsg,
  model: Schema.Struct({
    customSlug: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    name: Schema.String,
    slug: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "CreateWorkspaceComponent",
  props: Schema.Struct({
    defaultName: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
  }),
}).make({
  init: ($) => ({
    customSlug: false,
    error: null,
    name: $.props.defaultName,
    slug: suggestedSlugOf($.props.defaultName, "ws"),
    submitting: false,
  }),
  update: {
    ChangedName: ($, { value }) =>
      $.evolve({
        error: null,
        name: value,
        slug: $.model.customSlug ? $.model.slug : suggestedSlugOf(value, "ws"),
      }),
    ChangedSlug: ($, { value }) => $.evolve({ customSlug: true, error: null, slug: value }),
    Created: ($, { workspaceId }) =>
      $.evolve({ submitting: false }).run(
        Router.push(AppRoute, AppRoute.SetupChannels({ params: { workspaceId } })).pipe(
          Command.asNoop,
        ),
      ),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const name = $.model.name.trim();
      const slug = $.model.slug.trim();

      if (name === "" || !isWorkspaceSlug(slug)) {
        return $.evolve({ error: "INVALID_SLUG" });
      }

      const workspaceId = newWorkspaceId();

      return $.evolve({ error: null, submitting: true }).run(
        AccessUI.CreateWorkspace.make({
          input: { name, slug: slug as never, workspaceId },
        }).pipe(
          Command.match({
            onFailure: (failure) => CreateWsMsg.Failed({ message: failure._tag }),
            onSuccess: () => CreateWsMsg.Created({ workspaceId }),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.form
      .attr("data-create-workspace", "")
      .on("submit", () => CreateWsMsg.Submitted(), { preventDefault: true })
      .class("flex flex-col gap-4 rounded-xl border border-border bg-card p-6")
      .children(
        h.div
          .class("flex flex-col gap-1")
          .children(
            h.h1
              .class("text-lg font-semibold text-foreground")
              .children(tr.t("AppPage.createTitle")),
            h.p.class("text-xs text-muted-foreground").children(tr.t("AppPage.firstDescription")),
          ),
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        h.div.class("flex flex-col gap-1.5").children(
          h.label
            .attr("for", "ws-name")
            .class(labelClasses)
            .children(tr.t("AppPage.workspaceName")),
          h.input
            .attrs({
              id: "ws-name",
              name: "name",
              required: "",
              type: "text",
            })
            .class(inputClasses)
            .value(model.name)
            .on("input", ({ value }) => CreateWsMsg.ChangedName({ value })),
        ),
        h.div.class("flex flex-col gap-1.5").children(
          h.label
            .attr("for", "ws-slug")
            .class(labelClasses)
            .children(tr.t("AppPage.address.label")),
          h.input
            .attrs({
              id: "ws-slug",
              name: "slug",
              required: "",
              type: "text",
            })
            .class(inputClasses)
            .value(model.slug)
            .on("input", ({ value }) => CreateWsMsg.ChangedSlug({ value })),
        ),
        uiButton(h, {
          className: "w-full",
          disabled: model.submitting,
          type: "submit",
        }).children(model.submitting ? tr.t("AppPage.creating") : tr.t("AppPage.create")),
      );
  },
});

// ---------------------------------------------------------------------------
// Setup Channels Step (/create/:workspaceId/channels)
// ---------------------------------------------------------------------------

export const renderSetupChannelsPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly user: SessionUser;
    readonly workspaceId: string;
    readonly onSignOut: Msg;
  },
) => {
  const tr = createTranslator(options.locale);

  return setupFrame(
    h,
    {
      backHref: `/${options.workspaceId}`,
      locale: options.locale,
      onSignOut: options.onSignOut,
      tr,
      user: options.user,
    },
    h.div.class("flex flex-col gap-5 rounded-xl border border-border bg-card p-6").children(
      h.div
        .class("flex flex-col gap-1")
        .children(
          h.h1.class("text-lg font-semibold text-foreground").children(tr.t("SetupCard.title")),
          h.p.class("text-xs text-muted-foreground").children(tr.t("SetupCard.description")),
        ),
      h.div.class("flex items-center justify-between gap-2 pt-2").children(
        h.a
          .attr("href", localizePath(`/${options.workspaceId}`, options.locale))
          .attr("data-setup-skip", "true")
          .class(
            "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline",
          )
          .children(tr.t("SetupCard.notNow")),
        uiLinkButton(h, {
          href: localizePath(`/${options.workspaceId}/channels/new`, options.locale),
        }).children(tr.t("WorkspaceHome.channels.connect")),
      ),
    ),
  );
};

// ---------------------------------------------------------------------------
// Contract Functions (/cancel, /withdraw, /contract-request)
// ---------------------------------------------------------------------------

export const renderContractPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly kind: "cancel" | "request" | "withdraw";
    readonly locale: "en" | "fr";
    readonly token: string | null;
  },
) => {
  const tr = createTranslator(options.locale);

  const titleKey =
    options.kind === "cancel"
      ? "Contract.cancel.title"
      : options.kind === "withdraw"
        ? "Contract.withdraw.title"
        : "Contract.linksLabel";

  const descriptionKey =
    options.kind === "withdraw" ? "Contract.withdraw.description" : "Contract.cancel.description";

  return plainFrame(
    h,
    { locale: options.locale, title: tr.t(titleKey) },
    h.div
      .class("flex flex-col gap-4")
      .children(
        h.p.class("text-sm text-muted-foreground").children(tr.t(descriptionKey)),
        options.token !== null &&
          h.p.class("font-mono text-xs text-muted-foreground").children(options.token),
      ),
  );
};

// ---------------------------------------------------------------------------
// Data Deletion Status (/data-deletion/:code)
// ---------------------------------------------------------------------------

export const renderDataDeletionPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly code: string;
    readonly locale: "en" | "fr";
  },
) => {
  const tr = createTranslator(options.locale);

  return plainFrame(
    h,
    { locale: options.locale, title: tr.t("DataDeletionPage.title") },
    h.div
      .class("flex flex-col gap-3")
      .children(
        h.p.class("text-sm text-muted-foreground").children(tr.t("DataDeletionPage.description")),
        h.p.class("font-mono text-xs text-foreground").children(options.code),
      ),
  );
};

// ---------------------------------------------------------------------------
// OAuth & Device Pages (/device, /oauth/workspace, /oauth/consent)
// ---------------------------------------------------------------------------

const DeviceMsg = UiSchema.TaggedEnum({
  ChangedCode: { value: Schema.String },
  Failed: { message: Schema.String },
  Submitted: {},
  Succeeded: {},
});

const postApproveDevice = async (userCode: string): Promise<boolean> => {
  const res = await fetch("/api/auth/device/approve", {
    body: JSON.stringify({ userCode }),
    credentials: "include",
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  return res.ok;
};

const approveDeviceCmd = Command.make(
  "Device/Approve",
  { args: Schema.Struct({ userCode: Schema.String }) },
  ({ userCode }) =>
    Effect.tryPromise({
      catch: () => "DEVICE_FAILED",
      try: () => postApproveDevice(userCode),
    }).pipe(
      Effect.match({
        onFailure: (message) => DeviceMsg.Failed({ message }),
        onSuccess: (ok) =>
          ok ? DeviceMsg.Succeeded() : DeviceMsg.Failed({ message: "DEVICE_FAILED" }),
      }),
    ),
);

export const DevicePage = Html.component({
  message: DeviceMsg,
  model: Schema.Struct({
    approved: Schema.Boolean,
    code: Schema.String,
    error: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "DevicePage",
  props: Schema.Struct({
    initialCode: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
  }),
}).make({
  init: ($) => ({
    approved: false,
    code: $.props.initialCode ?? "",
    error: null,
    submitting: false,
  }),
  update: {
    ChangedCode: ($, { value }) => $.evolve({ code: value, error: null }),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            approveDeviceCmd.make({ userCode: $.model.code.trim() }),
          ),
    Succeeded: ($) => $.evolve({ approved: true, submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      { locale: h.props.locale, title: tr.t("OAuth.device.title") },
      model.approved
        ? uiAlert(h, { description: tr.t("OAuth.device.approved") })
        : h.form
            .on("submit", () => DeviceMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              model.error !== null &&
                uiAlert(h, {
                  description: model.error,
                  variant: "destructive",
                }),
              h.div.class("flex flex-col gap-1.5").children(
                h.label
                  .attr("for", "device-code")
                  .class(labelClasses)
                  .children(tr.t("OAuth.device.code")),
                h.input
                  .attrs({
                    id: "device-code",
                    required: "",
                    type: "text",
                  })
                  .class(inputClasses)
                  .value(model.code)
                  .on("input", ({ value }) => DeviceMsg.ChangedCode({ value })),
              ),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(tr.t("OAuth.device.approve")),
            ),
    );
  },
});

export const renderOAuthPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly kind: "consent" | "workspace";
    readonly locale: "en" | "fr";
  },
) => {
  const tr = createTranslator(options.locale);

  return plainFrame(
    h,
    {
      locale: options.locale,
      title: tr.t(
        options.kind === "consent" ? "OAuth.device.reviewDescription" : "OAuth.workspace.title",
      ),
    },
    h.div.class("flex flex-col gap-4").children(
      h.p
        .class("text-sm text-muted-foreground")
        .children(
          tr.t(
            options.kind === "consent" ? "OAuth.device.onlyYours" : "OAuth.workspace.description",
          ),
        ),
      uiButton(h, {
        className: "w-full",
      }).children(
        tr.t(options.kind === "consent" ? "OAuth.device.approve" : "OAuth.device.continue"),
      ),
    ),
  );
};

// ---------------------------------------------------------------------------
// Hosted Connect Link, Connect Callbacks & Public Review Page
// ---------------------------------------------------------------------------

export const renderConnectLinkPage = <Msg>(
  h: Html.H<Msg>,
  options: { readonly locale: "en" | "fr"; readonly token: string | null },
) => {
  const tr = createTranslator(options.locale);

  return plainFrame(
    h,
    { locale: options.locale, title: tr.t("ConnectLink.title") },
    options.token === null
      ? uiAlert(h, {
          description: tr.t("ConnectLink.failedTitle"),
          variant: "destructive",
        })
      : h.p.class("text-sm text-muted-foreground").children(tr.t("ConnectLink.loading")),
  );
};

export const renderConnectCallbackPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly error: string | null;
    readonly locale: "en" | "fr";
    readonly platform: string;
  },
) => {
  const tr = createTranslator(options.locale);

  return plainFrame(
    h,
    { locale: options.locale, title: tr.t("ConnectCallbackPage.title") },
    options.error === null
      ? h.p.class("text-sm text-muted-foreground").children(tr.t("ConnectCallbackPage.connecting"))
      : uiAlert(h, { description: options.error, variant: "destructive" }),
  );
};

export const renderReviewPage = <Msg>(
  h: Html.H<Msg>,
  options: { readonly locale: "en" | "fr" },
) => {
  const tr = createTranslator(options.locale);

  return plainFrame(
    h,
    { locale: options.locale, title: tr.t("Review.preview.title"), wide: true },
    h.p.class("text-sm text-muted-foreground").children(tr.t("Review.preview.hint")),
  );
};

export { loadAnew };
