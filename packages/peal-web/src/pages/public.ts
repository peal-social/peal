import { DateTime, Effect, Option, Queue, Redacted, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  inputClasses,
  labelClasses,
  textareaClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AccessUI, CheckExistingWorkspaceCommand, ReviewVisitorUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { loadAnew } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { setActiveWorkspaceEffect } from "#auth/active-workspace.ts";
import { makeAnswerConsent } from "#auth/answer-consent.ts";
import { authClient } from "#auth/client.ts";
import { consentAnswer, mayLeaveAdsOut, withoutPublishing } from "#auth/consent-scopes.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame, setupFrame } from "#pages/shell.ts";
import { linkOfToken, tokenOfFragment } from "#review/link-token.ts";
import { AppRoute, localizePath } from "#routes.ts";
import { createRefusalOf, suggestedSlugOf } from "#workspaces/new-workspace.ts";
import { isWorkspaceSlug } from "#workspaces/workspace-slug.ts";

// ---------------------------------------------------------------------------
// Create Workspace Form (used on `/` when no workspace & `/create`)
// ---------------------------------------------------------------------------

const decodeSlug = Schema.decodeUnknownOption(Slug);

const CreateWsMsg = UiSchema.TaggedEnum({
  AllocatedRetry: { spare: Schema.String, workspaceId: Schema.String },
  AllocatedWorkspaceId: { workspaceId: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedSlug: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  Created: { workspaceId: Schema.String },
  Failed: { failure: AccessUI.CreateWorkspace.error, slug: Schema.String },
  FoundExisting: { workspaceId: Schema.NullOr(Schema.String) },
  Hydrated: {},
  Submitted: {},
});

const markCreateWsHydratedCmd = Command.make(
  "CreateWorkspace/Hydrated",
  { args: Schema.Struct({}) },
  () => Effect.succeed(CreateWsMsg.Hydrated()),
);

export const CreateWorkspaceComponent = Html.component({
  message: CreateWsMsg,
  model: Schema.Struct({
    checkingExisting: Schema.Boolean,
    customSlug: Schema.Boolean,
    failure: Schema.NullOr(AccessUI.CreateWorkspace.error),
    hydrated: Schema.Boolean,
    name: Schema.String,
    pendingSlug: Schema.NullOr(Schema.String),
    pendingWorkspaceId: Schema.NullOr(Schema.String),
    slug: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "CreateWorkspaceComponent",
  props: Schema.Struct({
    autoOpen: Schema.Boolean,
    defaultName: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
  }),
}).make({
  init: ($) => {
    const base = $.set({
      checkingExisting: $.props.autoOpen,
      customSlug: false,
      failure: null,
      hydrated: false,
      name: $.props.defaultName,
      pendingSlug: null,
      pendingWorkspaceId: null,
      slug: suggestedSlugOf($.props.defaultName, "ws"),
      submitting: false,
      validationError: null,
    });

    return $.props.autoOpen
      ? base.run(
          markCreateWsHydratedCmd.make({}),
          CheckExistingWorkspaceCommand.make({}).pipe(
            Command.map((workspaceId) => CreateWsMsg.FoundExisting({ workspaceId })),
          ),
        )
      : base.run(markCreateWsHydratedCmd.make({}));
  },
  update: {
    AllocatedRetry: ($, { spare, workspaceId }) => {
      const tried = $.model.pendingSlug ?? $.model.slug.trim();
      const refusal = createRefusalOf({
        code: "SlugTaken",
        name: $.model.name.trim(),
        spare: spare.slice(-6),
        tried,
        written: $.model.customSlug,
      });

      if (refusal.kind !== "retry") {
        return $.evolve({ submitting: false });
      }

      const parsedSlug = decodeSlug(refusal.slug);

      if (Option.isNone(parsedSlug)) {
        return $.evolve({ submitting: false, validationError: "INVALID_SLUG" });
      }

      const wsId = WorkspaceId.make(workspaceId);

      return $.evolve({
        failure: null,
        pendingSlug: refusal.slug,
        pendingWorkspaceId: workspaceId,
        slug: refusal.slug,
        submitting: true,
        validationError: null,
      }).run(
        AccessUI.CreateWorkspace.make({
          input: { name: $.model.name.trim(), slug: parsedSlug.value, workspaceId: wsId },
        }).pipe(
          Command.match({
            onFailure: (failure) => CreateWsMsg.Failed({ failure, slug: refusal.slug }),
            onSuccess: () => CreateWsMsg.Created({ workspaceId }),
          }),
        ),
      );
    },
    AllocatedWorkspaceId: ($, { workspaceId }) => {
      const name = $.model.name.trim();
      const slug = $.model.slug.trim();
      const parsedSlug = decodeSlug(slug);

      if (name === "" || Option.isNone(parsedSlug)) {
        return $.evolve({ submitting: false, validationError: "INVALID_SLUG" });
      }

      const wsId = WorkspaceId.make(workspaceId);

      return $.evolve({
        failure: null,
        pendingSlug: slug,
        pendingWorkspaceId: workspaceId,
        submitting: true,
        validationError: null,
      }).run(
        AccessUI.CreateWorkspace.make({
          input: { name, slug: parsedSlug.value, workspaceId: wsId },
        }).pipe(
          Command.match({
            onFailure: (failure) => CreateWsMsg.Failed({ failure, slug }),
            onSuccess: () => CreateWsMsg.Created({ workspaceId }),
          }),
        ),
      );
    },
    ChangedName: ($, { value }) =>
      $.evolve({
        failure: null,
        name: value,
        slug: $.model.customSlug ? $.model.slug : suggestedSlugOf(value, "ws"),
        validationError: null,
      }),
    ChangedSlug: ($, { value }) =>
      $.evolve({ customSlug: true, failure: null, slug: value, validationError: null }),
    ClickedRetryCommand: ($, { commandId }) => {
      if (
        $.model.submitting ||
        $.model.pendingWorkspaceId === null ||
        $.model.pendingSlug === null
      ) {
        return $.model;
      }

      const parsedSlug = decodeSlug($.model.pendingSlug);

      if (Option.isNone(parsedSlug)) {
        return $.evolve({ validationError: "INVALID_SLUG" });
      }

      const workspaceId = $.model.pendingWorkspaceId;
      const slug = $.model.pendingSlug;

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AccessUI.CreateWorkspace.make({
          commandId,
          input: {
            name: $.model.name.trim(),
            slug: parsedSlug.value,
            workspaceId: WorkspaceId.make(workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => CreateWsMsg.Failed({ failure, slug }),
            onSuccess: () => CreateWsMsg.Created({ workspaceId }),
          }),
        ),
      );
    },
    Created: ($, { workspaceId }) =>
      $.evolve({
        failure: null,
        pendingSlug: null,
        pendingWorkspaceId: null,
        submitting: false,
      }).run(
        Router.push(AppRoute, AppRoute.SetupChannels({ params: { workspaceId } })).pipe(
          Command.asNoop,
        ),
      ),
    Failed: ($, { failure, slug }) => {
      if (
        failure._tag === "Rejected" &&
        failure.rejection._tag === "SlugTaken" &&
        !$.model.customSlug
      ) {
        return $.evolve({ pendingSlug: slug }).run(
          AllocateIdCommand.make({ prefix: "ws" }).pipe(
            Command.map((workspaceId) =>
              CreateWsMsg.AllocatedRetry({ spare: workspaceId, workspaceId }),
            ),
          ),
        );
      }

      return $.evolve({ failure, submitting: false });
    },
    FoundExisting: ($, { workspaceId }) =>
      workspaceId === null
        ? $.evolve({ checkingExisting: false })
        : $.evolve({ checkingExisting: true }).run(
            Router.replace(AppRoute, AppRoute.WorkspaceHome({ params: { workspaceId } })).pipe(
              Command.asNoop,
            ),
          ),
    Hydrated: ($) => $.evolve({ hydrated: true }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const name = $.model.name.trim();
      const slug = $.model.slug.trim();

      if (name === "" || !isWorkspaceSlug(slug)) {
        return $.evolve({ validationError: "INVALID_SLUG" });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "ws" }).pipe(
          Command.map((workspaceId) => CreateWsMsg.AllocatedWorkspaceId({ workspaceId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (model.checkingExisting) {
      return h.div.class("py-6 text-center text-sm text-muted-foreground").children("…");
    }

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
        model.validationError !== null &&
          uiAlert(h, { description: model.validationError, variant: "destructive" }),
        model.failure !== null &&
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => CreateWsMsg.ClickedRetryCommand({ commandId }),
            tr,
          }),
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
          disabled: !model.hydrated || model.submitting,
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
      h.div
        .attrs({
          "aria-label": tr.t("SetupCard.listLabel"),
          role: "group",
        })
        .class("rounded-lg border border-border bg-muted/30 p-4 text-xs text-muted-foreground")
        .children(
          (() => {
            const raw = tr.t("SetupCard.otherWays");
            const match = /^(?<before>.*?)<link>(?<label>.*?)<\/link>(?<after>.*)$/u.exec(raw);

            return h.p.children(
              match?.groups?.["before"] ?? raw,
              h.a
                .attr("href", localizePath(`/${options.workspaceId}/channels/new`, options.locale))
                .class("font-medium text-brand underline underline-offset-4")
                .children(match?.groups?.["label"] ?? tr.t("WorkspaceShell.pages.newChannel")),
              match?.groups?.["after"] ?? "",
            );
          })(),
        ),
      h.div.class("flex items-center justify-between gap-2 pt-2").children(
        h.a
          .attr("href", localizePath(`/${options.workspaceId}`, options.locale))
          .attrs({ "data-setup-skip": "true", role: "button" })
          .class(
            "text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline",
          )
          .children(tr.t("SetupCard.notNow")),
        uiButton(h, {
          disabled: true,
        }).children(tr.t("SetupCard.connect", { count: 0 })),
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

  if (options.kind === "request") {
    return plainFrame(
      h,
      { locale: options.locale, title: tr.t("Contract.confirmation.title") },
      h.div
        .class("flex flex-col gap-4")
        .children(
          options.token === null
            ? uiAlert(h, { description: tr.t("Contract.confirmation.missing") })
            : h.p.class("font-mono text-xs text-muted-foreground").children(options.token),
        ),
    );
  }

  const titleKey = options.kind === "cancel" ? "Contract.cancel.title" : "Contract.withdraw.title";

  const descriptionKey =
    options.kind === "withdraw" ? "Contract.withdraw.description" : "Contract.cancel.description";

  return plainFrame(
    h,
    { locale: options.locale, title: tr.t(titleKey) },
    h.div
      .class("flex flex-col gap-4")
      .children(
        h.p.class("text-sm text-muted-foreground").children(tr.t(descriptionKey)),
        uiAlert(h, { description: tr.t("Contract.errors.notEnabled") }),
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
  ChangedCode: { value: Schema.Redacted(Schema.String) },
  Failed: { message: Schema.String },
  Submitted: {},
  Succeeded: {},
});

const approveDeviceCmd = Command.make(
  "Device/Approve",
  { args: Schema.Struct({ userCode: Schema.Redacted(Schema.String) }) },
  ({ userCode }) =>
    Effect.gen(function* approve() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/auth/device/approve").pipe(
        HttpClientRequest.bodyJsonUnsafe({ userCode: Redacted.value(userCode).trim() }),
      );
      const res = yield* client.execute(req);

      return res.status >= 200 && res.status < 300;
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.match({
        onFailure: () => DeviceMsg.Failed({ message: "DEVICE_FAILED" }),
        onSuccess: (ok) =>
          ok ? DeviceMsg.Succeeded() : DeviceMsg.Failed({ message: "DEVICE_FAILED" }),
      }),
    ),
);

export const DevicePage = Html.component({
  message: DeviceMsg,
  model: Schema.Struct({
    approved: Schema.Boolean,
    code: Schema.Redacted(Schema.String),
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
    code: Redacted.make($.props.initialCode ?? ""),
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
            approveDeviceCmd.make({ userCode: $.model.code }),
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
                    name: "userCode",
                    required: "",
                    type: "text",
                  })
                  .class(inputClasses)
                  .value(Redacted.value(model.code))
                  .on("input", ({ value }) =>
                    DeviceMsg.ChangedCode({ value: Redacted.make(value) }),
                  ),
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

const OAuthWorkspaceMsg = UiSchema.TaggedEnum({
  ClickedChoose: { workspaceId: Schema.String },
  ClickedRetryLoad: {},
  Failed: { message: Schema.String },
});

const retryOAuthWorkspacesCmd = Command.make("OAuthWorkspace/Retry", {}, () =>
  AccessUI.Workspaces.invalidate({ input: {} }),
);

const selectOAuthWorkspaceCmd = Command.make(
  "OAuthWorkspace/Select",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.gen(function* pickWorkspace() {
      const answer = yield* setActiveWorkspaceEffect(workspaceId).pipe(
        Effect.provide(FetchHttpClient.layer),
      );

      if (answer.error !== null) {
        return OAuthWorkspaceMsg.Failed({
          message: `Could not select workspace (${String(answer.error.status)}).`,
        });
      }

      const continued = yield* Effect.tryPromise({
        catch: () => "failed" as const,
        try: () => authClient.oauth2.continue({ selected: true }),
      }).pipe(Effect.orElseSucceed(() => ({ data: null, error: true })));

      if (continued.error !== null && continued.error !== undefined) {
        return OAuthWorkspaceMsg.Failed({ message: "Could not continue authorization." });
      }

      const redirect =
        typeof continued.data === "object" &&
        continued.data !== null &&
        "redirect_uri" in continued.data &&
        typeof continued.data.redirect_uri === "string"
          ? continued.data.redirect_uri
          : null;

      if (redirect !== null) {
        loadAnew(redirect);
      }

      return OAuthWorkspaceMsg.Failed({ message: "Redirecting to consent…" });
    }),
);

export const OAuthWorkspacePage = Html.component({
  message: OAuthWorkspaceMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    submittingId: Schema.NullOr(Schema.String),
  }),
  name: "OAuthWorkspacePage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    signedIn: Schema.Boolean,
  }),
  queries: {
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: () => ({ error: null, submittingId: null }),
  update: {
    ClickedChoose: ($, { workspaceId }) =>
      $.model.submittingId !== null
        ? $.model
        : $.evolve({ error: null, submittingId: workspaceId }).run(
            selectOAuthWorkspaceCmd.make({ workspaceId }),
          ),
    ClickedRetryLoad: ($) => $.run(retryOAuthWorkspacesCmd.make().pipe(Command.asNoop)),
    Failed: ($, { message }) => $.evolve({ error: message, submittingId: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (!h.props.signedIn) {
      return plainFrame(
        h,
        { locale: h.props.locale, title: tr.t("OAuth.workspace.title") },
        uiAlert(h, { description: tr.t("OAuth.signedOut"), variant: "destructive" }),
      );
    }

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        subtitle: tr.t("OAuth.workspace.description"),
        title: tr.t("OAuth.workspace.title"),
      },
      h.div.class("flex flex-col gap-4").children(
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        Option.match(AsyncResult.value(h.queries.workspaces), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.workspaces)
              ? readFailureAlert(h, readFailureOf(h.queries.workspaces), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: OAuthWorkspaceMsg.ClickedRetryLoad(),
                  tr,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: ({ workspaces }) =>
            workspaces.length === 0
              ? uiEmptyState(h, { title: "No workspaces available" })
              : uiListFrame(
                  h,
                  ...workspaces.map((ws) =>
                    h.div
                      .key(ws.workspaceId)
                      .class("flex items-center justify-between gap-2 px-4 py-3 text-sm")
                      .children(
                        h.div
                          .class("min-w-0")
                          .children(
                            h.p.class("truncate font-medium text-foreground").children(ws.name),
                            h.p.class("font-mono text-xs text-muted-foreground").children(ws.slug),
                          ),
                        uiButton(h, {
                          disabled: model.submittingId !== null,
                          onPress: OAuthWorkspaceMsg.ClickedChoose({ workspaceId: ws.workspaceId }),
                          size: "sm",
                        }).children(tr.t("OAuth.device.continue")),
                      ),
                  ),
                ),
        }),
      ),
    );
  },
});

const OAuthConsentMsg = UiSchema.TaggedEnum({
  ClickedAllow: {},
  ClickedDeny: {},
  Failed: { message: Schema.String },
  LoadedQuery: { clientId: Schema.String, scopes: Schema.Array(Schema.String) },
  ToggledAds: {},
  ToggledPublishing: {},
});

const readConsentSearchCmd = Command.make("OAuthConsent/ReadSearch", {}, () =>
  Effect.sync(() => {
    const search =
      typeof globalThis.window === "undefined" ? "" : globalThis.window.location.search;
    const params = new URLSearchParams(search);
    const rawScope = params.get("scope") ?? "";
    const scopes = rawScope
      .split(/\s+/u)
      .map((s) => s.trim())
      .filter((s) => s !== "");

    return OAuthConsentMsg.LoadedQuery({
      clientId: params.get("client_id") ?? "",
      scopes,
    });
  }),
);

const answerConsentCmd = Command.make(
  "OAuthConsent/Answer",
  {
    args: Schema.Struct({
      accept: Schema.Boolean,
      activeWorkspaceId: Schema.NullOr(Schema.String),
      allowAds: Schema.Boolean,
      allowPublishing: Schema.Boolean,
      scopes: Schema.Array(Schema.String),
    }),
  },
  ({ accept, activeWorkspaceId, allowAds, allowPublishing, scopes }) =>
    Effect.promise(async () => {
      const runner = makeAnswerConsent({
        consent: async (payload) => {
          const res = await authClient.oauth2.consent(payload);

          return { data: res.data, error: res.error };
        },
        setActive: (workspaceId) =>
          Effect.runPromise(
            setActiveWorkspaceEffect(workspaceId).pipe(Effect.provide(FetchHttpClient.layer)),
          ),
      });

      const ok = await runner(
        accept
          ? consentAnswer(scopes, { ads: allowAds, publishing: allowPublishing })
          : { accept: false },
        activeWorkspaceId ?? undefined,
      );

      return ok
        ? OAuthConsentMsg.Failed({ message: "Authorization completed." })
        : OAuthConsentMsg.Failed({ message: "Could not complete authorization." });
    }),
);

export const OAuthConsentPage = Html.component({
  message: OAuthConsentMsg,
  model: Schema.Struct({
    allowAds: Schema.Boolean,
    allowPublishing: Schema.Boolean,
    clientId: Schema.String,
    error: Schema.NullOr(Schema.String),
    scopes: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "OAuthConsentPage",
  props: Schema.Struct({
    activeWorkspaceId: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    signedIn: Schema.Boolean,
  }),
  queries: {
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: ($) =>
    $.set({
      allowAds: true,
      allowPublishing: true,
      clientId: "",
      error: null,
      scopes: [],
      submitting: false,
    }).run(readConsentSearchCmd.make()),
  update: {
    ClickedAllow: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            answerConsentCmd.make({
              accept: true,
              activeWorkspaceId: $.props.activeWorkspaceId,
              allowAds: $.model.allowAds,
              allowPublishing: $.model.allowPublishing,
              scopes: $.model.scopes,
            }),
          ),
    ClickedDeny: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            answerConsentCmd.make({
              accept: false,
              activeWorkspaceId: $.props.activeWorkspaceId,
              allowAds: false,
              allowPublishing: false,
              scopes: $.model.scopes,
            }),
          ),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    LoadedQuery: ($, { clientId, scopes }) => $.evolve({ clientId, scopes }),
    ToggledAds: ($) => $.evolve({ allowAds: !$.model.allowAds }),
    ToggledPublishing: ($) => $.evolve({ allowPublishing: !$.model.allowPublishing }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (!h.props.signedIn) {
      return plainFrame(
        h,
        { locale: h.props.locale, title: tr.t("OAuth.device.reviewDescription") },
        uiAlert(h, { description: tr.t("OAuth.signedOut"), variant: "destructive" }),
      );
    }

    const activeWsName = Option.match(AsyncResult.value(h.queries.workspaces), {
      onNone: () => h.props.activeWorkspaceId ?? "—",
      onSome: ({ workspaces }) =>
        workspaces.find((w) => w.workspaceId === h.props.activeWorkspaceId)?.name ??
        h.props.activeWorkspaceId ??
        "—",
    });

    const canLeaveOutPublishing = Option.isSome(withoutPublishing(model.scopes));
    const canLeaveOutAds = mayLeaveAdsOut(model.scopes);

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        subtitle: tr.t("OAuth.device.onlyYours"),
        title: tr.t("OAuth.device.reviewDescription"),
      },
      h.div.class("flex flex-col gap-4").children(
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        uiCard(h).children(
          h.p
            .class("text-xs text-muted-foreground")
            .children(
              `Workspace: ${activeWsName}${model.clientId === "" ? "" : ` · Client ${model.clientId}`}`,
            ),
          model.scopes.length > 0 &&
            h.div
              .class("mt-2 flex flex-wrap gap-1.5")
              .children(...model.scopes.map((scope) => uiBadge(h, scope, "secondary"))),
          canLeaveOutPublishing &&
            h.div.class("mt-3").children(
              uiButton(h, {
                onPress: OAuthConsentMsg.ToggledPublishing(),
                size: "xs",
                variant: model.allowPublishing ? "secondary" : "outline",
              }).children(model.allowPublishing ? "Allow publishing: ON" : "Allow publishing: OFF"),
            ),
          canLeaveOutAds &&
            h.div.class("mt-2").children(
              uiButton(h, {
                onPress: OAuthConsentMsg.ToggledAds(),
                size: "xs",
                variant: model.allowAds ? "secondary" : "outline",
              }).children(model.allowAds ? "Allow ads: ON" : "Allow ads: OFF"),
            ),
        ),
        h.div.class("flex gap-2").children(
          uiButton(h, {
            className: "flex-1",
            disabled: model.submitting,
            onPress: OAuthConsentMsg.ClickedDeny(),
            variant: "outline",
          }).children("Deny"),
          uiButton(h, {
            className: "flex-1",
            disabled: model.submitting,
            onPress: OAuthConsentMsg.ClickedAllow(),
          }).children(tr.t("OAuth.device.approve")),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Hosted Connect Link, Connect Callbacks & Public Review Page
// ---------------------------------------------------------------------------

const TagBodySchema = Schema.Struct({ _tag: Schema.optionalKey(Schema.String) });

const OptionalStringArray = Schema.String.pipe(Schema.Array, Schema.optionalKey);

const HostedConnectSchema = Schema.Struct({
  connect: Schema.Struct({
    platform: Schema.optionalKey(Schema.String),
    server: Schema.optionalKey(Schema.Boolean),
    signIn: Schema.optionalKey(Schema.String),
  }).pipe(Schema.Array, Schema.optionalKey),
  platforms: OptionalStringArray,
  status: Schema.optionalKey(Schema.String),
  waiting: OptionalStringArray,
  workspaceName: Schema.optionalKey(Schema.String),
});

const SecretResponseSchema = Schema.Struct({
  accounts: Schema.Struct({ handle: Schema.optionalKey(Schema.String) }).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
  handles: OptionalStringArray,
});

const decodeTagBody = Schema.decodeUnknownOption(TagBodySchema);
const decodeHostedConnect = Schema.decodeUnknownOption(HostedConnectSchema);
const decodeSecretResponse = Schema.decodeUnknownOption(SecretResponseSchema);

const ConnectLinkMsg = UiSchema.TaggedEnum({
  ChangedHandle: { value: Schema.String },
  ChangedSecret: { value: Schema.Redacted(Schema.String) },
  Connected: { handles: Schema.Array(Schema.String) },
  Failed: { errorKey: Schema.String },
  HashChanged: {},
  Loaded: {
    input: Schema.Literals(["instance", "none", "secret"]),
    platform: Schema.String,
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    workspaceName: Schema.String,
  },
  Submitted: {},
});

const resolveLinkToken = (token: Redacted.Redacted<string> | null): string | null => {
  if (token !== null) {
    return Redacted.value(token);
  }

  const hashToken =
    typeof globalThis.window === "undefined"
      ? ""
      : globalThis.window.location.hash.replace(/^#/u, "").trim();

  return hashToken === "" ? null : hashToken;
};

const readConnectLinkCmd = Command.make(
  "ConnectLink/Read",
  { args: Schema.Struct({ token: Schema.String.pipe(Schema.Redacted, Schema.NullOr) }) },
  ({ token }) =>
    Effect.gen(function* readHosted() {
      const effective = resolveLinkToken(token);

      if (effective === null) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.get("/api/connect-links/hosted").pipe(
          HttpClientRequest.setHeader("x-connect-link-token", effective),
        ),
      );

      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const tag = Option.match(decodeTagBody(raw), {
          onNone: () => undefined,
          onSome: (body) => body._tag,
        });

        return ConnectLinkMsg.Failed({
          errorKey: tag === "LinkUnusable" ? "linkCompleted" : "notFound",
        });
      }

      const decoded = decodeHostedConnect(raw);

      if (Option.isNone(decoded)) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const data = decoded.value;

      if (data.status === "revoked" || data.status === "expired" || data.status === "completed") {
        const closedStatus: "completed" | "expired" | "revoked" = data.status;

        return ConnectLinkMsg.Loaded({
          input: "none",
          platform: "bluesky",
          status: closedStatus,
          workspaceName: data.workspaceName ?? "",
        });
      }

      const firstPlatform = data.waiting?.[0] ?? data.platforms?.[0] ?? "bluesky";
      const listed = data.connect?.find((c) => c.platform === firstPlatform);
      const input: "instance" | "none" | "secret" =
        listed?.signIn === "secret" ? "secret" : listed?.server === true ? "instance" : "none";

      return ConnectLinkMsg.Loaded({
        input,
        platform: firstPlatform,
        status: "open",
        workspaceName: data.workspaceName ?? "",
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ConnectLinkMsg.Failed({ errorKey: "notFound" })),
    ),
);

const submitConnectSecretCmd = Command.make(
  "ConnectLink/SubmitSecret",
  {
    args: Schema.Struct({
      handle: Schema.String,
      platform: Schema.String,
      secret: Schema.Redacted(Schema.String),
      token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    }),
  },
  ({ handle, platform, secret, token }) =>
    Effect.gen(function* submitSecret() {
      const effective = resolveLinkToken(token);

      if (effective === null) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.post("/api/connect-links/secret").pipe(
          HttpClientRequest.setHeader("x-connect-link-token", effective),
          HttpClientRequest.bodyJsonUnsafe({
            identifier: handle.trim() === "" ? undefined : handle.trim(),
            platform,
            secret: Redacted.value(secret),
          }),
        ),
      );

      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const tag = Option.match(decodeTagBody(raw), {
          onNone: () => undefined,
          onSome: (body) => body._tag,
        });

        return ConnectLinkMsg.Failed({
          errorKey: tag === "LinkUnusable" ? "linkCompleted" : "invalidHandle",
        });
      }

      const decoded = Option.getOrUndefined(decodeSecretResponse(raw));
      const handles = decoded?.handles ??
        decoded?.accounts?.map((a) => a.handle ?? handle.trim()).filter((x) => x !== "") ?? [
          handle.trim(),
        ];

      return ConnectLinkMsg.Connected({ handles });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ConnectLinkMsg.Failed({ errorKey: "unknown" })),
    ),
);

const hashChangeStream = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.window === "undefined") {
        return () => {};
      }

      const onHashChange = () => {
        Queue.offerUnsafe(queue, undefined);
      };

      globalThis.window.addEventListener("hashchange", onHashChange);

      return () => {
        globalThis.window.removeEventListener("hashchange", onHashChange);
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

export const ConnectLinkPage = Html.component({
  message: ConnectLinkMsg,
  model: Schema.Struct({
    connectedHandles: Schema.String.pipe(Schema.Array, Schema.NullOr),
    errorKey: Schema.NullOr(Schema.String),
    handle: Schema.String,
    input: Schema.Literals(["instance", "none", "secret"]),
    loading: Schema.Boolean,
    platform: Schema.String,
    secret: Schema.Redacted(Schema.String),
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    submitting: Schema.Boolean,
    workspaceName: Schema.String,
  }),
  name: "ConnectLinkPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
}).make({
  init: ($) =>
    $.set({
      connectedHandles: null,
      errorKey: null,
      handle: "",
      input: "none",
      loading: true,
      platform: "bluesky",
      secret: Redacted.make(""),
      status: "open",
      submitting: false,
      workspaceName: "",
    }).run(readConnectLinkCmd.make({ token: $.props.token })),
  subscriptions: ({ props }) =>
    props.token === null
      ? [
          Subscription.make("connect-link-hash", "window-hash", () =>
            Stream.map(hashChangeStream, () => ConnectLinkMsg.HashChanged()),
          ),
        ]
      : [],
  update: {
    ChangedHandle: ($, { value }) => $.evolve({ errorKey: null, handle: value }),
    ChangedSecret: ($, { value }) => $.evolve({ errorKey: null, secret: value }),
    Connected: ($, { handles }) =>
      $.evolve({ connectedHandles: handles, errorKey: null, submitting: false }),
    Failed: ($, { errorKey }) => $.evolve({ errorKey, loading: false, submitting: false }),
    HashChanged: ($) =>
      $.evolve({
        connectedHandles: null,
        errorKey: null,
        handle: "",
        loading: true,
        secret: Redacted.make(""),
        status: "open",
        submitting: false,
      }).run(readConnectLinkCmd.make({ token: $.props.token })),
    Loaded: ($, { input, platform, status, workspaceName }) =>
      $.evolve({
        errorKey:
          status === "revoked"
            ? "linkRevoked"
            : status === "expired"
              ? "linkExpired"
              : status === "completed"
                ? "linkCompleted"
                : null,
        input,
        loading: false,
        platform,
        status,
        workspaceName,
      }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      if (
        $.model.input === "secret" &&
        ($.model.handle.trim() === "" || Redacted.value($.model.secret).trim() === "")
      ) {
        return $.evolve({ errorKey: "invalidHandle" });
      }

      return $.evolve({ errorKey: null, submitting: true }).run(
        submitConnectSecretCmd.make({
          handle: $.model.handle,
          platform: $.model.platform,
          secret: $.model.secret,
          token: $.props.token,
        }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (model.loading) {
      return plainFrame(
        h,
        { locale: h.props.locale, title: tr.t("ConnectLink.title") },
        h.p.class("text-sm text-muted-foreground").children(tr.t("ConnectLink.loading")),
      );
    }

    if (model.connectedHandles !== null) {
      const handles = model.connectedHandles.join(", ");

      return plainFrame(
        h,
        {
          locale: h.props.locale,
          title: tr.t("ConnectLink.heading", { platform: model.platform }),
        },
        h.div.class("flex flex-col gap-3").children(
          h.p.class("text-sm text-foreground").children(
            tr.t("ConnectLink.connected", {
              count: model.connectedHandles.length,
              handles,
            }),
          ),
          h.p.class("text-xs text-muted-foreground").children(tr.t("ConnectLink.mayClose")),
        ),
      );
    }

    if (model.status === "completed") {
      return plainFrame(
        h,
        { locale: h.props.locale, title: tr.t("ConnectLink.title") },
        uiAlert(h, {
          description: tr.t("ConnectLink.over.completed"),
        }),
      );
    }

    if (model.errorKey !== null && model.status !== "open") {
      return plainFrame(
        h,
        { locale: h.props.locale, title: tr.t("ConnectLink.title") },
        uiAlert(h, {
          description: tr.t(`ConnectLink.errors.${model.errorKey}`),
          variant: "destructive",
        }),
      );
    }

    if (model.errorKey === "notFound") {
      return plainFrame(
        h,
        { locale: h.props.locale, title: tr.t("ConnectLink.title") },
        uiAlert(h, {
          description: tr.t("ConnectLink.errors.notFound"),
          variant: "destructive",
        }),
      );
    }

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        ...(model.workspaceName !== ""
          ? {
              subtitle: tr.t("ConnectLink.asks", {
                host: model.workspaceName,
                platform: model.platform,
              }),
            }
          : {}),
        title: tr.t("ConnectLink.heading", { platform: model.platform }),
      },
      h.form
        .on("submit", () => ConnectLinkMsg.Submitted(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          model.errorKey !== null &&
            uiAlert(h, {
              description: tr.t(`ConnectLink.errors.${model.errorKey}`),
              variant: "destructive",
            }),
          model.input === "secret" &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-handle")
                .class(labelClasses)
                .children(tr.t("ConnectLink.input.handle.label")),
              h.input
                .attrs({
                  id: "connect-handle",
                  name: "handle",
                  placeholder: "name.bsky.social",
                  required: "",
                  type: "text",
                })
                .class(inputClasses)
                .value(model.handle)
                .on("input", ({ value }) => ConnectLinkMsg.ChangedHandle({ value })),
            ),
          model.input === "secret" &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-secret")
                .class(labelClasses)
                .children(tr.t("ConnectLink.input.secret.label")),
              h.input
                .attrs({
                  id: "connect-secret",
                  name: "secret",
                  required: "",
                  type: "password",
                })
                .class(inputClasses)
                .value(Redacted.value(model.secret))
                .on("input", ({ value }) =>
                  ConnectLinkMsg.ChangedSecret({ value: Redacted.make(value) }),
                ),
            ),
          uiButton(h, {
            className: "w-full",
            disabled:
              model.submitting ||
              (model.input === "secret" &&
                (model.handle.trim() === "" || Redacted.value(model.secret).trim() === "")),
            type: "submit",
          }).children(
            model.submitting
              ? tr.t("ConnectLink.opening")
              : tr.t("ConnectLink.continue", { platform: model.platform }),
          ),
        ),
    );
  },
});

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

const ReviewActionError = Schema.Union([
  ReviewVisitorUI.AddVisitorComment.error,
  ReviewVisitorUI.DecideThroughLink.error,
]);

const ReviewVisitMsg = UiSchema.TaggedEnum({
  ActionFailed: { error: ReviewActionError },
  ActionSucceeded: {},
  AllocatedThreadForComment: { threadId: Schema.String },
  AllocatedThreadForChanges: { threadId: Schema.String },
  ChangedComment: { value: Schema.String },
  ChangedVisitorName: { value: Schema.String },
  ClickedApprove: {},
  ClickedRequestChanges: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryVisit: {},
  SubmittedComment: {},
});

const retryReviewVisitCmd = Command.make(
  "Review/RetryVisit",
  { args: Schema.Struct({ linkId: LinkId }) },
  ({ linkId }) => ReviewVisitorUI.Visit.invalidate({ input: { linkId } }),
);

const ReviewVisitView = Html.component({
  message: ReviewVisitMsg,
  model: Schema.Struct({
    commentText: Schema.String,
    failure: Schema.NullOr(ReviewActionError),
    lastAction: Schema.NullOr(Schema.Literals(["comment", "approve", "changes"])),
    pendingThreadId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
    visitorName: Schema.String,
  }),
  name: "ReviewVisitView",
  props: Schema.Struct({
    linkId: LinkId,
    locale: Schema.Literals(["en", "fr"]),
  }),
  queries: {
    visit: {
      args: ({ props }) => ({ input: { linkId: props.linkId } }),
      query: ReviewVisitorUI.Visit,
    },
  },
}).make({
  init: () => ({
    commentText: "",
    failure: null,
    lastAction: null,
    pendingThreadId: null,
    submitting: false,
    validationError: null,
    visitorName: "",
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({
        commentText: "",
        failure: null,
        lastAction: null,
        pendingThreadId: null,
        submitting: false,
        validationError: null,
      }).run(retryReviewVisitCmd.make({ linkId: $.props.linkId }).pipe(Command.asNoop)),
    AllocatedThreadForChanges: ($, { threadId }) => {
      const visited = $.queries.visit.pipe(AsyncResult.value, Option.getOrUndefined);

      if (visited === undefined || visited.approval === null) {
        return $.evolve({ submitting: false });
      }

      return $.evolve({
        lastAction: "changes",
        pendingThreadId: threadId,
        submitting: true,
      }).run(
        ReviewVisitorUI.DecideThroughLink.make({
          input: {
            addressDigest: visited.addressDigest,
            decision: {
              _tag: "RequestChanges",
              text: $.model.commentText.trim(),
              threadId: ThreadId.make(threadId),
            },
            linkId: $.props.linkId,
            name: $.model.visitorName.trim(),
            postId: visited.postId,
            requestId: visited.approval.requestId,
            subjectHash: visited.approval.subjectHash,
            window: visited.window,
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ReviewVisitMsg.ActionFailed({ error }),
            onSuccess: () => ReviewVisitMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    AllocatedThreadForComment: ($, { threadId }) => {
      const visited = $.queries.visit.pipe(AsyncResult.value, Option.getOrUndefined);

      if (visited === undefined) {
        return $.evolve({ submitting: false });
      }

      return $.evolve({
        lastAction: "comment",
        pendingThreadId: threadId,
        submitting: true,
      }).run(
        ReviewVisitorUI.AddVisitorComment.make({
          input: {
            addressDigest: visited.addressDigest,
            anchor: null,
            linkId: $.props.linkId,
            name: $.model.visitorName.trim(),
            postId: visited.postId,
            text: $.model.commentText.trim(),
            threadId: ThreadId.make(threadId),
            window: visited.window,
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ReviewVisitMsg.ActionFailed({ error }),
            onSuccess: () => ReviewVisitMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ChangedComment: ($, { value }) => $.evolve({ commentText: value, validationError: null }),
    ChangedVisitorName: ($, { value }) => $.evolve({ validationError: null, visitorName: value }),
    ClickedApprove: ($) => {
      const visited = $.queries.visit.pipe(AsyncResult.value, Option.getOrUndefined);

      if ($.model.submitting || visited === undefined || visited.approval === null) {
        return $.model;
      }

      if ($.model.visitorName.trim() === "") {
        return $.evolve({ validationError: "Enter your name before approving." });
      }

      return $.evolve({ failure: null, lastAction: "approve", submitting: true }).run(
        ReviewVisitorUI.DecideThroughLink.make({
          input: {
            addressDigest: visited.addressDigest,
            decision: { _tag: "Approve" },
            linkId: $.props.linkId,
            name: $.model.visitorName.trim(),
            postId: visited.postId,
            requestId: visited.approval.requestId,
            subjectHash: visited.approval.subjectHash,
            window: visited.window,
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ReviewVisitMsg.ActionFailed({ error }),
            onSuccess: () => ReviewVisitMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRequestChanges: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      if ($.model.visitorName.trim() === "" || $.model.commentText.trim() === "") {
        return $.evolve({ validationError: "Enter your name and requested changes." });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "thr_" }).pipe(
          Command.map((threadId) => ReviewVisitMsg.AllocatedThreadForChanges({ threadId })),
        ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const visited = $.queries.visit.pipe(AsyncResult.value, Option.getOrUndefined);

      if (visited === undefined || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "comment" && $.model.pendingThreadId !== null) {
        return $.evolve({ failure: null, submitting: true }).run(
          ReviewVisitorUI.AddVisitorComment.make({
            commandId,
            input: {
              addressDigest: visited.addressDigest,
              anchor: null,
              linkId: $.props.linkId,
              name: $.model.visitorName.trim(),
              postId: visited.postId,
              text: $.model.commentText.trim(),
              threadId: ThreadId.make($.model.pendingThreadId),
              window: visited.window,
            },
          }).pipe(
            Command.match({
              onFailure: (error) => ReviewVisitMsg.ActionFailed({ error }),
              onSuccess: () => ReviewVisitMsg.ActionSucceeded(),
            }),
          ),
        );
      }

      if (visited.approval === null) {
        return $.model;
      }

      const decision =
        $.model.lastAction === "changes" && $.model.pendingThreadId !== null
          ? {
              _tag: "RequestChanges" as const,
              text: $.model.commentText.trim(),
              threadId: ThreadId.make($.model.pendingThreadId),
            }
          : { _tag: "Approve" as const };

      return $.evolve({ failure: null, submitting: true }).run(
        ReviewVisitorUI.DecideThroughLink.make({
          commandId,
          input: {
            addressDigest: visited.addressDigest,
            decision,
            linkId: $.props.linkId,
            name: $.model.visitorName.trim(),
            postId: visited.postId,
            requestId: visited.approval.requestId,
            subjectHash: visited.approval.subjectHash,
            window: visited.window,
          },
        }).pipe(
          Command.match({
            onFailure: (error) => ReviewVisitMsg.ActionFailed({ error }),
            onSuccess: () => ReviewVisitMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryVisit: ($) =>
      $.run(retryReviewVisitCmd.make({ linkId: $.props.linkId }).pipe(Command.asNoop)),
    SubmittedComment: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      if ($.model.visitorName.trim() === "" || $.model.commentText.trim() === "") {
        return $.evolve({ validationError: "Enter your name and a comment." });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "thr_" }).pipe(
          Command.map((threadId) => ReviewVisitMsg.AllocatedThreadForComment({ threadId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => ReviewVisitMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      AsyncResult.isFailure(h.queries.visit) &&
        readFailureAlert(h, readFailureOf(h.queries.visit), {
          fallbackKey: "Refusals.unknown",
          locale: h.props.locale,
          onRetry: ReviewVisitMsg.ClickedRetryVisit(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.visit), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.visit) ? null : uiSkeleton(h, "h-32 w-full"),
        onSome: (visited) => {
          const canComment = visited.access === "comment" || visited.access === "approve";
          const canApprove = visited.access === "approve" && visited.approval !== null;

          return h.div.class("flex flex-col gap-4").children(
            uiCard(h).children(
              h.div
                .class("flex flex-wrap items-center justify-between gap-2")
                .children(
                  uiBadge(h, visited.status, "secondary"),
                  visited.schedule !== null &&
                    h.span
                      .class("font-mono text-xs text-muted-foreground")
                      .children(DateTime.formatIso(visited.schedule.at)),
                ),
              h.div.class("mt-3 flex flex-col gap-2").children(
                ...visited.content.parts.map((part, idx) =>
                  h.p
                    .key(`part-${String(idx)}`)
                    .class("whitespace-pre-wrap text-sm text-foreground")
                    .children(part.text),
                ),
              ),
              visited.accounts.length > 0 &&
                h.div
                  .class("mt-3 flex flex-wrap gap-1.5")
                  .children(
                    ...visited.accounts.map((acc) =>
                      uiBadge(h, acc.name ?? acc.platform ?? acc.socialAccountId, "secondary"),
                    ),
                  ),
            ),
            visited.threads.length > 0 &&
              uiListFrame(
                h,
                ...visited.threads.map((thread) =>
                  h.div
                    .key(thread.threadId)
                    .class("flex flex-col gap-1 px-4 py-3 text-xs")
                    .children(
                      ...thread.comments.map((c, idx) =>
                        h.p
                          .key(`c-${String(idx)}`)
                          .class("text-foreground")
                          .children(
                            `${c.author._tag === "Visitor" ? c.author.name : "Team"}: ${c.text}`,
                          ),
                      ),
                    ),
                ),
              ),
            canComment &&
              uiCard(h).children(
                h.form
                  .on("submit", () => ReviewVisitMsg.SubmittedComment(), { preventDefault: true })
                  .class("flex flex-col gap-3")
                  .children(
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "review-visitor-name")
                        .class(labelClasses)
                        .children("Your name"),
                      h.input
                        .attrs({ id: "review-visitor-name", required: "", type: "text" })
                        .class(inputClasses)
                        .value(model.visitorName)
                        .on("input", ({ value }) => ReviewVisitMsg.ChangedVisitorName({ value })),
                    ),
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "review-comment-text")
                        .class(labelClasses)
                        .children("Comment"),
                      h.textarea
                        .attrs({ id: "review-comment-text", rows: "3" })
                        .class(textareaClasses)
                        .value(model.commentText)
                        .on("input", ({ value }) => ReviewVisitMsg.ChangedComment({ value })),
                    ),
                    h.div.class("flex flex-wrap gap-2").children(
                      uiButton(h, {
                        disabled: model.submitting,
                        size: "sm",
                        type: "submit",
                      }).children("Add comment"),
                      canApprove &&
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: ReviewVisitMsg.ClickedApprove(),
                          size: "sm",
                          variant: "outline",
                        }).children("Approve"),
                      canApprove &&
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: ReviewVisitMsg.ClickedRequestChanges(),
                          size: "sm",
                          variant: "destructive",
                        }).children("Request changes"),
                    ),
                  ),
              ),
          );
        },
      }),
    );
  },
});

const ReviewShellMsg = UiSchema.TaggedEnum({
  ResolvedFragment: {
    linkId: Schema.NullOr(LinkId),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  },
});

const readReviewFragmentCmd = Command.make("Review/ReadFragment", {}, () =>
  Effect.sync(() => {
    const hash = typeof globalThis.window === "undefined" ? "" : globalThis.window.location.hash;
    const token = tokenOfFragment(hash).trim();

    return token === ""
      ? ReviewShellMsg.ResolvedFragment({ linkId: null, token: null })
      : ReviewShellMsg.ResolvedFragment({
          linkId: linkOfToken(token),
          token: Redacted.make(token),
        });
  }),
);

export const ReviewPage = Html.component({
  message: ReviewShellMsg,
  model: Schema.Struct({
    linkId: Schema.NullOr(LinkId),
    ready: Schema.Boolean,
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
  name: "ReviewPage",
  props: Schema.Struct({
    initialLinkId: Schema.NullOr(LinkId),
    locale: Schema.Literals(["en", "fr"]),
  }),
}).make({
  init: ($) =>
    $.props.initialLinkId !== null
      ? $.set({ linkId: $.props.initialLinkId, ready: true, token: null })
      : $.set({ linkId: null, ready: false, token: null }).run(readReviewFragmentCmd.make()),
  update: {
    ResolvedFragment: ($, { linkId, token }) => $.evolve({ linkId, ready: true, token }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      { locale: h.props.locale, title: tr.t("Review.preview.title"), wide: true },
      !model.ready
        ? uiSkeleton(h, "h-24 w-full")
        : model.linkId === null
          ? uiAlert(h, { description: tr.t("Review.preview.hint"), variant: "destructive" })
          : ReviewVisitView(h, {
              key: `review-${model.linkId}`,
              props: { linkId: model.linkId, locale: h.props.locale },
            }),
    );
  },
});

export { loadAnew };
