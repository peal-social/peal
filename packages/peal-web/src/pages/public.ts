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
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiSkeleton,
  uiTextarea,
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
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { createRefusalOf, suggestedSlugOf } from "#workspaces/new-workspace.ts";
import { isWorkspaceSlug } from "#workspaces/workspace-slug.ts";

// ---------------------------------------------------------------------------
// Create Workspace Form (used on `/` when no workspace & `/create`)
// ---------------------------------------------------------------------------

/** Maximum automatic spare-slug retries on `SlugTaken` before surfacing the error. */
export const MAX_SLUG_RETRIES = 3;

const decodeSlug = Schema.decodeUnknownOption(Slug);

const CreateWsMsg = UiSchema.TaggedEnum({
  AllocatedRetry: {
    failure: AccessUI.CreateWorkspace.error,
    spare: Schema.String,
    workspaceId: Schema.String,
  },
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
    slugRetries: Schema.Number,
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
      slugRetries: 0,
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
    AllocatedRetry: ($, { failure, spare, workspaceId }) => {
      const tried = $.model.pendingSlug ?? $.model.slug.trim();
      const refusal = createRefusalOf({
        code: "SlugTaken",
        name: $.model.name.trim(),
        spare: spare.slice(-6),
        tried,
        written: $.model.customSlug,
      });

      if (refusal.kind !== "retry") {
        return $.evolve({ failure, submitting: false });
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
        slugRetries: 0,
        validationError: null,
      }),
    ChangedSlug: ($, { value }) =>
      $.evolve({
        customSlug: true,
        failure: null,
        slug: value,
        slugRetries: 0,
        validationError: null,
      }),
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
        slugRetries: 0,
        submitting: false,
      }).run(
        Router.push(
          AppRoute,
          localizedRouteOf(AppRoute.SetupChannels({ params: { workspaceId } }), $.props.locale),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { failure, slug }) => {
      if (
        failure._tag === "Rejected" &&
        failure.rejection._tag === "SlugTaken" &&
        !$.model.customSlug &&
        $.model.slugRetries < MAX_SLUG_RETRIES
      ) {
        return $.evolve({
          pendingSlug: slug,
          slugRetries: $.model.slugRetries + 1,
        }).run(
          AllocateIdCommand.make({ prefix: "ws" }).pipe(
            Command.map((workspaceId) =>
              CreateWsMsg.AllocatedRetry({ failure, spare: workspaceId, workspaceId }),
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
            Router.replace(
              AppRoute,
              localizedRouteOf(AppRoute.WorkspaceHome({ params: { workspaceId } }), $.props.locale),
            ).pipe(Command.asNoop),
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

      return $.evolve({
        failure: null,
        slugRetries: 0,
        submitting: true,
        validationError: null,
      }).run(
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
      .class("hairline flex flex-col gap-4 rounded-card bg-surface-2/45 p-6 shadow-card")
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
          uiInput(h, {
            id: "ws-name",
            name: "name",
            onUpdate: (value) => CreateWsMsg.ChangedName({ value }),
            required: true,
            type: "text",
            value: model.name,
          }),
        ),
        h.div.class("flex flex-col gap-1.5").children(
          h.label
            .attr("for", "ws-slug")
            .class(labelClasses)
            .children(tr.t("AppPage.address.label")),
          uiInput(h, {
            id: "ws-slug",
            name: "slug",
            onUpdate: (value) => CreateWsMsg.ChangedSlug({ value }),
            required: true,
            type: "text",
            value: model.slug,
          }),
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
    h.div
      .class("hairline flex flex-col gap-5 rounded-card bg-surface-2/45 p-6 shadow-card")
      .children(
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
          .class("hairline rounded-card bg-surface-2/45 p-4 text-xs text-muted-foreground")
          .children(
            (() => {
              const raw = tr.t("SetupCard.otherWays");
              const match = /^(?<before>.*?)<link>(?<label>.*?)<\/link>(?<after>.*)$/u.exec(raw);

              return h.p.children(
                match?.groups?.["before"] ?? raw,
                h.a
                  .attr(
                    "href",
                    localizePath(`/${options.workspaceId}/channels/new`, options.locale),
                  )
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
            variant: "brand",
          }).children(tr.t("SetupCard.connect", { count: 0 })),
        ),
      ),
  );
};

// ---------------------------------------------------------------------------
// Contract Functions (/cancel, /withdraw, /contract-request)
// ---------------------------------------------------------------------------

const ContractFunctionsSchema = Schema.Struct({
  enabled: Schema.Boolean,
});

const ContractSentSchema = Schema.Struct({
  receivedAt: Schema.String,
});

const ContractItemSchema = Schema.Struct({
  plan: Schema.String,
  workspaceId: Schema.String,
  workspaceName: Schema.String,
});

const ContractPreviewSchema = Schema.Struct({
  contracts: Schema.Array(ContractItemSchema),
  desiredAt: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["cancellation", "withdrawal"]),
  receivedAt: Schema.String,
});

const ContractOutcomeSchema = Schema.Struct({
  effectiveAt: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["cancellation", "withdrawal"]),
  refusal: Schema.NullOr(Schema.String),
  status: Schema.String,
});

const ContractPageMsg = UiSchema.TaggedEnum({
  ChangedContract: { value: Schema.String },
  ChangedDesiredOn: { value: Schema.String },
  ChangedEmail: { value: Schema.String },
  ChangedName: { value: Schema.String },
  ClickedConfirmContract: { workspaceId: Schema.String },
  ClickedContinue: {},
  ClickedModify: {},
  Confirmed: {
    effectiveAt: Schema.NullOr(Schema.String),
    kind: Schema.Literals(["cancellation", "withdrawal"]),
    refusal: Schema.NullOr(Schema.String),
    status: Schema.String,
  },
  Failed: { errorKey: Schema.String },
  LoadedEnabled: { enabled: Schema.Boolean },
  LoadedPreview: {
    contracts: Schema.Array(ContractItemSchema),
    kind: Schema.Literals(["cancellation", "withdrawal"]),
    receivedAt: Schema.String,
  },
  Sent: { receivedAt: Schema.String },
  Submitted: {},
});

const checkContractEnabledCmd = Command.make("Contract/CheckEnabled", {}, () =>
  Effect.gen(function* checkEnabled() {
    const client = yield* HttpClient.HttpClient;
    const res = yield* client.execute(HttpClientRequest.get("/api/contract-functions"));

    if (res.status < 200 || res.status >= 300) {
      return ContractPageMsg.LoadedEnabled({ enabled: false });
    }

    const raw = yield* res.json;
    const decoded = yield* Schema.decodeUnknownEffect(ContractFunctionsSchema)(raw).pipe(
      Effect.option,
    );

    return ContractPageMsg.LoadedEnabled({
      enabled: Option.match(decoded, { onNone: () => false, onSome: (d) => d.enabled }),
    });
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.orElseSucceed(() => ContractPageMsg.LoadedEnabled({ enabled: false })),
  ),
);

const previewContractTokenCmd = Command.make(
  "Contract/PreviewToken",
  { args: Schema.Struct({ token: Schema.Redacted(Schema.String) }) },
  ({ token }) =>
    Effect.gen(function* preview() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/contract-requests/preview").pipe(
        HttpClientRequest.bodyJsonUnsafe({ token: Redacted.value(token) }),
      );
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return ContractPageMsg.Failed({ errorKey: "confirmation.notFound" });
      }

      const raw = yield* res.json;
      const decoded = yield* Schema.decodeUnknownEffect(ContractPreviewSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => ContractPageMsg.Failed({ errorKey: "confirmation.notFound" }),
        onSome: (d) =>
          ContractPageMsg.LoadedPreview({
            contracts: d.contracts,
            kind: d.kind,
            receivedAt: d.receivedAt,
          }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ContractPageMsg.Failed({ errorKey: "confirmation.notFound" })),
    ),
);

const confirmContractTokenCmd = Command.make(
  "Contract/ConfirmToken",
  {
    args: Schema.Struct({
      token: Schema.Redacted(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ token, workspaceId }) =>
    Effect.gen(function* confirm() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/contract-requests/confirm").pipe(
        HttpClientRequest.bodyJsonUnsafe({ token: Redacted.value(token), workspaceId }),
      );
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return ContractPageMsg.Failed({ errorKey: "confirmation.notFound" });
      }

      const raw = yield* res.json;
      const decoded = yield* Schema.decodeUnknownEffect(ContractOutcomeSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => ContractPageMsg.Failed({ errorKey: "errors.generic" }),
        onSome: (d) =>
          ContractPageMsg.Confirmed({
            effectiveAt: d.effectiveAt,
            kind: d.kind,
            refusal: d.refusal,
            status: d.status,
          }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ContractPageMsg.Failed({ errorKey: "errors.generic" })),
    ),
);

const submitContractRequestCmd = Command.make(
  "Contract/SubmitRequest",
  {
    args: Schema.Struct({
      contract: Schema.String,
      desiredOn: Schema.String,
      email: Schema.String,
      kind: Schema.Literals(["cancellation", "withdrawal"]),
      locale: Schema.Literals(["en", "fr"]),
      name: Schema.String,
    }),
  },
  ({ contract, desiredOn, email, kind, locale, name }) =>
    Effect.gen(function* submitReq() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/contract-requests").pipe(
        HttpClientRequest.bodyJsonUnsafe({
          ...(contract.trim() === "" ? {} : { contract: contract.trim() }),
          ...(desiredOn.trim() === "" ? {} : { desiredOn: desiredOn.trim() }),
          email: email.trim(),
          kind,
          locale,
          name: name.trim(),
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const tag = Option.match(decodeTagBody(raw), {
          onNone: () => undefined,
          onSome: (b) => b._tag,
        });
        const errorKey =
          tag === "BillingOff"
            ? "errors.notEnabled"
            : tag === "TooManyRequests"
              ? "errors.tooMany"
              : tag === "CaptchaRefused"
                ? "errors.captcha"
                : tag === "DesiredDayTooFar"
                  ? "errors.desiredDayTooFar"
                  : "errors.generic";

        return ContractPageMsg.Failed({ errorKey });
      }

      const decoded = yield* Schema.decodeUnknownEffect(ContractSentSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => ContractPageMsg.Failed({ errorKey: "errors.generic" }),
        onSome: ({ receivedAt }) => ContractPageMsg.Sent({ receivedAt }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ContractPageMsg.Failed({ errorKey: "errors.generic" })),
    ),
);

const ContractPage = Html.component({
  message: ContractPageMsg,
  model: Schema.Struct({
    confirmedOutcome: Schema.NullOr(ContractOutcomeSchema),
    contract: Schema.String,
    desiredOn: Schema.String,
    email: Schema.String,
    enabled: Schema.NullOr(Schema.Boolean),
    errorKey: Schema.NullOr(Schema.String),
    name: Schema.String,
    preview: Schema.NullOr(
      Schema.Struct({
        contracts: Schema.Array(ContractItemSchema),
        kind: Schema.Literals(["cancellation", "withdrawal"]),
        receivedAt: Schema.String,
      }),
    ),
    receivedAt: Schema.NullOr(Schema.String),
    step: Schema.Literals(["form", "summary", "done"]),
    submitting: Schema.Boolean,
  }),
  name: "ContractPage",
  props: Schema.Struct({
    kind: Schema.Literals(["cancel", "request", "withdraw"]),
    locale: Schema.Literals(["en", "fr"]),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
}).make({
  init: ($) => {
    const base = {
      confirmedOutcome: null,
      contract: "",
      desiredOn: "",
      email: "",
      enabled: null,
      errorKey: null,
      name: "",
      preview: null,
      receivedAt: null,
      step: "form" as const,
      submitting: false,
    };

    if ($.props.kind === "request") {
      return $.props.token === null
        ? $.set({ ...base, enabled: true })
        : $.set({ ...base, enabled: true }).run(
            previewContractTokenCmd.make({ token: $.props.token }),
          );
    }

    return $.set(base).run(checkContractEnabledCmd.make());
  },
  update: {
    ChangedContract: ($, { value }) => $.evolve({ contract: value, errorKey: null }),
    ChangedDesiredOn: ($, { value }) => $.evolve({ desiredOn: value, errorKey: null }),
    ChangedEmail: ($, { value }) => $.evolve({ email: value, errorKey: null }),
    ChangedName: ($, { value }) => $.evolve({ errorKey: null, name: value }),
    ClickedConfirmContract: ($, { workspaceId }) =>
      $.model.submitting || $.props.token === null
        ? $.model
        : $.evolve({ errorKey: null, submitting: true }).run(
            confirmContractTokenCmd.make({ token: $.props.token, workspaceId }),
          ),
    ClickedContinue: ($) => {
      if ($.model.name.trim() === "") {
        return $.evolve({ errorKey: "invalid.name" });
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test($.model.email.trim())) {
        return $.evolve({ errorKey: "invalid.email" });
      }

      return $.evolve({ errorKey: null, step: "summary" as const });
    },
    ClickedModify: ($) => $.evolve({ errorKey: null, step: "form" as const }),
    Confirmed: ($, outcome) =>
      $.evolve({
        confirmedOutcome: outcome,
        errorKey: null,
        step: "done" as const,
        submitting: false,
      }),
    Failed: ($, { errorKey }) => $.evolve({ errorKey, submitting: false }),
    LoadedEnabled: ($, { enabled }) => $.evolve({ enabled }),
    LoadedPreview: ($, preview) => $.evolve({ errorKey: null, preview }),
    Sent: ($, { receivedAt }) =>
      $.evolve({ errorKey: null, receivedAt, step: "done" as const, submitting: false }),
    Submitted: ($) => {
      if ($.model.submitting || $.props.kind === "request") {
        return $.model;
      }

      return $.evolve({ errorKey: null, submitting: true }).run(
        submitContractRequestCmd.make({
          contract: $.model.contract,
          desiredOn: $.props.kind === "cancel" ? $.model.desiredOn : "",
          email: $.model.email,
          kind: $.props.kind === "cancel" ? "cancellation" : "withdrawal",
          locale: $.props.locale,
          name: $.model.name,
        }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (h.props.kind === "request") {
      return plainFrame(
        h,
        {
          locale: h.props.locale,
          subtitle: tr.t("Contract.confirmation.description"),
          title: tr.t("Contract.confirmation.title"),
        },
        h.div.class("flex flex-col gap-4").children(
          h.props.token === null
            ? uiAlert(h, { description: tr.t("Contract.confirmation.missing") })
            : model.errorKey !== null
              ? uiAlert(h, {
                  description: tr.t(`Contract.${model.errorKey}`),
                  variant: "destructive",
                })
              : model.confirmedOutcome !== null
                ? uiAlert(h, {
                    description:
                      model.confirmedOutcome.refusal !== null
                        ? tr.t("Contract.confirmation.refused", {
                            refusal: model.confirmedOutcome.refusal,
                          })
                        : tr.t("Contract.confirmation.pending"),
                    variant: model.confirmedOutcome.refusal !== null ? "destructive" : "default",
                  })
                : model.preview === null
                  ? uiSkeleton(h, "h-20 w-full")
                  : model.preview.contracts.length === 0
                    ? uiAlert(h, { description: tr.t("Contract.confirmation.none") })
                    : uiListFrame(
                        h,
                        ...model.preview.contracts.map((c) =>
                          h.div
                            .key(c.workspaceId)
                            .class("flex min-h-15 items-center justify-between gap-3 px-4 py-3")
                            .children(
                              h.span.class("text-ui font-medium text-foreground").children(
                                tr.t("Contract.confirmation.contract", {
                                  plan: tr.t("Billing.plan", { plan: c.plan }),
                                  trial: "false",
                                  workspace: c.workspaceName,
                                }),
                              ),
                              uiButton(h, {
                                disabled: model.submitting,
                                onPress: ContractPageMsg.ClickedConfirmContract({
                                  workspaceId: c.workspaceId,
                                }),
                                size: "sm",
                                variant: "brand",
                              }).children(
                                model.submitting
                                  ? tr.t("Contract.confirmation.applying")
                                  : tr.t("Contract.confirmation.apply", {
                                      kind: model.preview?.kind ?? "cancellation",
                                    }),
                              ),
                            ),
                        ),
                      ),
        ),
      );
    }

    const titleKey =
      h.props.kind === "cancel" ? "Contract.cancel.title" : "Contract.withdraw.title";
    const descriptionKey =
      h.props.kind === "withdraw" ? "Contract.withdraw.description" : "Contract.cancel.description";

    return plainFrame(
      h,
      { locale: h.props.locale, title: tr.t(titleKey) },
      h.div.class("flex flex-col gap-4").children(
        h.p.class("text-sm text-muted-foreground").children(tr.t(descriptionKey)),
        model.enabled === null
          ? uiSkeleton(h, "h-24 w-full")
          : !model.enabled
            ? uiAlert(h, { description: tr.t("Contract.errors.notEnabled") })
            : model.step === "done"
              ? uiAlert(h, {
                  description: tr.t("Contract.done.received", {
                    email: model.email.trim(),
                    receivedAt:
                      model.receivedAt === null
                        ? DateTime.toDateUtc(DateTime.makeUnsafe("2026-01-01T00:00:00Z"))
                        : Option.match(DateTime.make(model.receivedAt), {
                            onNone: () =>
                              DateTime.toDateUtc(DateTime.makeUnsafe("2026-01-01T00:00:00Z")),
                            onSome: DateTime.toDateUtc,
                          }),
                  }),
                  title: tr.t(
                    h.props.kind === "cancel"
                      ? "Contract.cancel.doneTitle"
                      : "Contract.withdraw.doneTitle",
                  ),
                })
              : model.step === "summary"
                ? h.div.class("flex flex-col gap-4").children(
                    model.errorKey !== null &&
                      uiAlert(h, {
                        description: tr.t(`Contract.${model.errorKey}`),
                        variant: "destructive",
                      }),
                    uiCard(h).children(
                      h.p
                        .class("text-ui font-medium text-foreground")
                        .children(
                          tr.t(
                            h.props.kind === "cancel"
                              ? "Contract.cancel.summaryTitle"
                              : "Contract.withdraw.summaryTitle",
                          ),
                        ),
                      h.dl
                        .class("mt-3 flex flex-col gap-2 text-ui-xs")
                        .children(
                          h.div
                            .class("flex justify-between gap-2")
                            .children(
                              h.dt
                                .class("text-ink-tertiary")
                                .children(tr.t("Contract.summary.name")),
                              h.dd.class("text-foreground").children(model.name),
                            ),
                          h.div
                            .class("flex justify-between gap-2")
                            .children(
                              h.dt
                                .class("text-ink-tertiary")
                                .children(tr.t("Contract.summary.email")),
                              h.dd.class("text-foreground").children(model.email),
                            ),
                          h.div
                            .class("flex justify-between gap-2")
                            .children(
                              h.dt
                                .class("text-ink-tertiary")
                                .children(tr.t("Contract.summary.contract")),
                              h.dd
                                .class("text-foreground")
                                .children(
                                  model.contract.trim() === ""
                                    ? tr.t("Contract.summary.contractNotGiven")
                                    : model.contract,
                                ),
                            ),
                        ),
                    ),
                    h.div.class("flex items-center justify-between gap-2").children(
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: ContractPageMsg.ClickedModify(),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Contract.modify")),
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: ContractPageMsg.Submitted(),
                        size: "sm",
                        variant: "brand",
                      }).children(
                        model.submitting
                          ? tr.t(
                              h.props.kind === "cancel"
                                ? "Contract.cancel.notifying"
                                : "Contract.withdraw.notifying",
                            )
                          : tr.t(
                              h.props.kind === "cancel"
                                ? "Contract.cancel.notify"
                                : "Contract.withdraw.notify",
                            ),
                      ),
                    ),
                  )
                : h.form
                    .on("submit", () => ContractPageMsg.ClickedContinue(), { preventDefault: true })
                    .class("flex flex-col gap-3")
                    .children(
                      model.errorKey !== null &&
                        uiAlert(h, {
                          description: tr.t(`Contract.${model.errorKey}`),
                          variant: "destructive",
                        }),
                      h.div.class("flex flex-col gap-1").children(
                        h.label
                          .attr("for", "contract-name")
                          .class(labelClasses)
                          .children(tr.t("Contract.fields.name")),
                        uiInput(h, {
                          id: "contract-name",
                          onUpdate: (value) => ContractPageMsg.ChangedName({ value }),
                          required: true,
                          type: "text",
                          value: model.name,
                        }),
                      ),
                      h.div.class("flex flex-col gap-1").children(
                        h.label
                          .attr("for", "contract-email")
                          .class(labelClasses)
                          .children(tr.t("Contract.fields.email")),
                        uiInput(h, {
                          id: "contract-email",
                          onUpdate: (value) => ContractPageMsg.ChangedEmail({ value }),
                          required: true,
                          type: "email",
                          value: model.email,
                        }),
                      ),
                      h.div.class("flex flex-col gap-1").children(
                        h.label
                          .attr("for", "contract-workspace")
                          .class(labelClasses)
                          .children(tr.t("Contract.fields.contract")),
                        uiInput(h, {
                          id: "contract-workspace",
                          onUpdate: (value) => ContractPageMsg.ChangedContract({ value }),
                          type: "text",
                          value: model.contract,
                        }),
                      ),
                      h.props.kind === "cancel" &&
                        h.div.class("flex flex-col gap-1").children(
                          h.label
                            .attr("for", "contract-desired-on")
                            .class(labelClasses)
                            .children(tr.t("Contract.fields.desiredOn")),
                          uiInput(h, {
                            id: "contract-desired-on",
                            onUpdate: (value) => ContractPageMsg.ChangedDesiredOn({ value }),
                            type: "date",
                            value: model.desiredOn,
                          }),
                        ),
                      uiButton(h, {
                        className: "w-full",
                        size: "sm",
                        type: "submit",
                        variant: "brand",
                      }).children(tr.t("Contract.continue")),
                    ),
      ),
    );
  },
});

export const renderContractPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly kind: "cancel" | "request" | "withdraw";
    readonly locale: "en" | "fr";
    readonly token: string | null;
  },
) =>
  ContractPage(h, {
    key: `contract-${options.kind}-${options.token === null ? "none" : "token"}`,
    props: {
      kind: options.kind,
      locale: options.locale,
      token: options.token === null ? null : Redacted.make(options.token),
    },
  });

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
                uiInput(h, {
                  id: "device-code",
                  name: "userCode",
                  onUpdate: (value) => DeviceMsg.ChangedCode({ value: Redacted.make(value) }),
                  required: true,
                  type: "text",
                  value: Redacted.value(model.code),
                }),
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
  Redirecting: {},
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

      return OAuthWorkspaceMsg.Redirecting();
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
    Redirecting: ($) => $.evolve({ error: null }),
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
  Succeeded: {},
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
        ? OAuthConsentMsg.Succeeded()
        : OAuthConsentMsg.Failed({ message: "Could not complete authorization." });
    }),
);

export const OAuthConsentPage = Html.component({
  message: OAuthConsentMsg,
  model: Schema.Struct({
    allowAds: Schema.Boolean,
    allowPublishing: Schema.Boolean,
    clientId: Schema.String,
    completed: Schema.Boolean,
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
      completed: false,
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
    Succeeded: ($) => $.evolve({ completed: true, error: null, submitting: false }),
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
        model.completed && uiAlert(h, { description: tr.t("OAuth.device.approved") }),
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

const StartResponseSchema = Schema.Struct({
  url: Schema.String,
});

const decodeTagBody = Schema.decodeUnknownOption(TagBodySchema);
const decodeHostedConnect = Schema.decodeUnknownOption(HostedConnectSchema);
const decodeSecretResponse = Schema.decodeUnknownOption(SecretResponseSchema);

const ConnectLinkMsg = UiSchema.TaggedEnum({
  ChangedHandle: { value: Schema.String },
  ChangedSecret: { value: Schema.Redacted(Schema.String) },
  ChangedServer: { value: Schema.String },
  Connected: { handles: Schema.Array(Schema.String) },
  Failed: { errorKey: Schema.String },
  HashChanged: {},
  Loaded: {
    input: Schema.Literals(["instance", "none", "secret"]),
    platform: Schema.String,
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    workspaceName: Schema.String,
  },
  Redirecting: { url: Schema.String },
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

const startConnectOAuthCmd = Command.make(
  "ConnectLink/StartOAuth",
  {
    args: Schema.Struct({
      platform: Schema.String,
      server: Schema.String,
      token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    }),
  },
  ({ platform, server, token }) =>
    Effect.gen(function* startOAuth() {
      const effective = resolveLinkToken(token);

      if (effective === null) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.post("/api/connect-links/start").pipe(
          HttpClientRequest.setHeader("x-connect-link-token", effective),
          HttpClientRequest.bodyJsonUnsafe({
            platform,
            ...(server.trim() === "" ? {} : { server: server.trim() }),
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
          errorKey: tag === "LinkUnusable" ? "linkCompleted" : "unknown",
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(StartResponseSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => ConnectLinkMsg.Failed({ errorKey: "unknown" }),
        onSome: ({ url }) => ConnectLinkMsg.Redirecting({ url }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => ConnectLinkMsg.Failed({ errorKey: "unknown" })),
    ),
);

const redirectConnectLinkCmd = Command.make(
  "ConnectLink/Redirect",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      loadAnew(url);
    }),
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
    server: Schema.String,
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
      server: "",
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
    ChangedServer: ($, { value }) => $.evolve({ errorKey: null, server: value }),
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
        server: "",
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
    Redirecting: ($, { url }) => $.run(redirectConnectLinkCmd.make({ url }).pipe(Command.asNoop)),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      if ($.model.input === "secret") {
        if ($.model.handle.trim() === "" || Redacted.value($.model.secret).trim() === "") {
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
      }

      if ($.model.input === "instance" && $.model.server.trim() === "") {
        return $.evolve({ errorKey: "invalidHandle" });
      }

      return $.evolve({ errorKey: null, submitting: true }).run(
        startConnectOAuthCmd.make({
          platform: $.model.platform,
          server: $.model.server,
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
          model.input === "instance" &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-server")
                .class(labelClasses)
                .children(tr.t("ConnectLink.input.handle.label")),
              uiInput(h, {
                id: "connect-server",
                name: "server",
                onUpdate: (value) => ConnectLinkMsg.ChangedServer({ value }),
                placeholder: "https://mastodon.social",
                required: true,
                type: "url",
                value: model.server,
              }),
            ),
          model.input === "secret" &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-handle")
                .class(labelClasses)
                .children(tr.t("ConnectLink.input.handle.label")),
              uiInput(h, {
                id: "connect-handle",
                name: "handle",
                onUpdate: (value) => ConnectLinkMsg.ChangedHandle({ value }),
                placeholder: "name.bsky.social",
                required: true,
                type: "text",
                value: model.handle,
              }),
            ),
          model.input === "instance" &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-server")
                .class(labelClasses)
                .children(tr.t("ConnectLink.input.handle.label")),
              uiInput(h, {
                id: "connect-server",
                name: "server",
                onUpdate: (value) => ConnectLinkMsg.ChangedServer({ value }),
                placeholder: "https://mastodon.social",
                required: true,
                type: "url",
                value: model.server,
              }),
            ),
          model.input === "secret" &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "connect-secret")
                .class(labelClasses)
                .children(tr.t("ConnectLink.input.secret.label")),
              uiInput(h, {
                id: "connect-secret",
                name: "secret",
                onUpdate: (value) => ConnectLinkMsg.ChangedSecret({ value: Redacted.make(value) }),
                required: true,
                type: "password",
                value: Redacted.value(model.secret),
              }),
            ),
          uiButton(h, {
            className: "w-full",
            disabled:
              model.submitting ||
              (model.input === "secret" &&
                (model.handle.trim() === "" || Redacted.value(model.secret).trim() === "")) ||
              (model.input === "instance" && model.server.trim() === ""),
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
        AllocateIdCommand.make({ prefix: "thr" }).pipe(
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
        AllocateIdCommand.make({ prefix: "thr" }).pipe(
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
                      uiInput(h, {
                        id: "review-visitor-name",
                        onUpdate: (value) => ReviewVisitMsg.ChangedVisitorName({ value }),
                        required: true,
                        type: "text",
                        value: model.visitorName,
                      }),
                    ),
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "review-comment-text")
                        .class(labelClasses)
                        .children("Comment"),
                      uiTextarea(h, {
                        id: "review-comment-text",
                        onUpdate: (value) => ReviewVisitMsg.ChangedComment({ value }),
                        rows: 3,
                        value: model.commentText,
                      }),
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
