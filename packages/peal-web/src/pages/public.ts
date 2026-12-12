import { DateTime, Effect, Option, Queue, Redacted, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import { ThreadId } from "peal-domain-publishing/Review/Thread.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emptyMembersIllustration } from "peal-ui/effect/empty-illustrations";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { AccessUI, CheckExistingWorkspaceCommand, ReviewVisitorUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { loadAnew } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import {
  AuthApproveDeviceCommand,
  AuthOAuthConsentCommand,
  AuthOAuthContinueCommand,
} from "#auth/commands.ts";
import { mayLeaveAdsOut, withoutPublishing } from "#auth/consent-scopes.ts";
import { nextPathOf } from "#auth/next-path.ts";
import { deviceRefusalOf, deviceRefusals } from "#auth/refusals.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { RememberConnectLinkCommand } from "#browser/storage-commands.ts";
import { frameOf } from "#connect-link/frame.ts";
import { PendingBrandSchema } from "#connect-link/pending-link.ts";
import { returnAddressOf } from "#connect-link/return-address.ts";
import { createTranslator } from "#i18n/translator.ts";
import { setupFrame } from "#pages/shell.ts";
import {
  notFoundPage,
  pathWithSearch,
  SignedOutHeading,
  signedOutField,
  signedOutFrame,
  signedOutSignIn,
  signedOutText,
} from "#pages/signed-out.ts";
import { formatPostTime } from "#posts/post-time.ts";
import { linkOfToken, tokenOfFragment } from "#review/link-token.ts";
import { visitedPreviewOf } from "#review/previewed.ts";
import { stillSays } from "#review/threads.ts";
import type { ShownThread } from "#review/threads.ts";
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

const WorkspaceNameInput = Html.ref("WorkspaceNameInput", "input");
const WorkspaceSlugInput = Html.ref("WorkspaceSlugInput", "input");

const focusWorkspaceField = (error: "INVALID_NAME" | "INVALID_SLUG") =>
  HtmlCommand.focus(
    error === "INVALID_NAME" ? WorkspaceNameInput : WorkspaceSlugInput,
    (found) => found,
  ).pipe(Command.asNoop);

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
    slugRetries: Schema.Finite,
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
        return $.evolve({ submitting: false, validationError: "INVALID_SLUG" }).run(
          focusWorkspaceField("INVALID_SLUG"),
        );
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

      if (name === "") {
        return $.evolve({ submitting: false, validationError: "INVALID_NAME" }).run(
          focusWorkspaceField("INVALID_NAME"),
        );
      }

      if (Option.isNone(parsedSlug)) {
        return $.evolve({ submitting: false, validationError: "INVALID_SLUG" }).run(
          focusWorkspaceField("INVALID_SLUG"),
        );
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
        return $.evolve({ validationError: "INVALID_SLUG" }).run(
          focusWorkspaceField("INVALID_SLUG"),
        );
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

      if (name === "") {
        return $.evolve({ validationError: "INVALID_NAME" }).run(
          focusWorkspaceField("INVALID_NAME"),
        );
      }

      if (!isWorkspaceSlug(slug)) {
        return $.evolve({ validationError: "INVALID_SLUG" }).run(
          focusWorkspaceField("INVALID_SLUG"),
        );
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
      return h.div.class("py-6 text-center text-ui text-muted-foreground").children("…");
    }

    // A name empty once trimmed says a name is needed; any other refusal
    // before the call is the URL's.
    const nameError =
      model.validationError === "INVALID_NAME" ? tr.t("AppPage.nameRequired") : null;
    const slugError =
      model.validationError === "INVALID_SLUG" ? tr.t("AppPage.address.invalid") : null;

    // The signed-out pages' column (DESIGN.md, Signed-out pages), under the
    // setup frame's header, which holds Peal's mark.
    return h.form
      .attr("data-create-workspace", "")
      .on("submit", () => CreateWsMsg.Submitted(), { preventDefault: true })
      .class("mx-auto flex w-full max-w-72 flex-col gap-4")
      .children(
        h.div
          .class("mb-2 flex flex-col gap-2 text-center")
          .children(
            h.h1
              .class("text-large font-medium text-foreground")
              .children(tr.t("AppPage.createTitle")),
            h.p
              .class("text-ui leading-copy text-ink-muted")
              .children(tr.t("AppPage.firstDescription")),
          ),
        signedOutField(h, {
          error: nameError,
          id: "ws-name",
          input: {
            name: "name",
            onUpdate: (value) => CreateWsMsg.ChangedName({ value }),
            required: true,
            type: "text",
            value: model.name,
          },
          key: "ws-name",
          label: tr.t("AppPage.workspaceName"),
          ref: WorkspaceNameInput,
        }),
        signedOutField(h, {
          error: slugError,
          id: "ws-slug",
          input: {
            name: "slug",
            onUpdate: (value) => CreateWsMsg.ChangedSlug({ value }),
            required: true,
            type: "text",
            value: model.slug,
          },
          key: "ws-slug",
          label: tr.t("AppPage.address.label"),
          ref: WorkspaceSlugInput,
        }),
        model.failure !== null &&
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => CreateWsMsg.ClickedRetryCommand({ commandId }),
            tr,
          }),
        uiButton(h, {
          className: "w-full",
          disabled: !model.hydrated || model.submitting,
          size: "xl",
          type: "submit",
          variant: "brand",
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
    h.div.class("mx-auto flex w-full max-w-md flex-col gap-5").children(
      h.div
        .class("flex flex-col gap-2 text-center")
        .children(
          h.h1.class("text-large font-medium text-foreground").children(tr.t("SetupCard.title")),
          h.p.class("text-ui leading-copy text-ink-muted").children(tr.t("SetupCard.description")),
        ),
      h.div
        .attrs({
          "aria-label": tr.t("SetupCard.listLabel"),
          role: "group",
        })
        .class("hairline rounded-card bg-card p-4 text-ui leading-copy text-ink-muted")
        .children(
          (() => {
            const raw = tr.t("SetupCard.otherWays");
            const match = /^(?<before>.*?)<link>(?<label>.*?)<\/link>(?<after>.*)$/u.exec(raw);

            return h.p.children(
              match?.groups?.["before"] ?? raw,
              h.span
                .class("font-medium text-foreground")
                .children(match?.groups?.["label"] ?? tr.t("WorkspaceShell.pages.newChannel")),
              match?.groups?.["after"] ?? "",
            );
          })(),
        ),
      h.div.class("flex flex-wrap items-center justify-between gap-2 pt-2").children(
        uiLinkButton(h, {
          href: localizePath(`/${options.workspaceId}`, options.locale),
          variant: "ghost",
        })
          .attr("data-setup-skip", "true")
          .children(tr.t("SetupCard.notNow")),
        uiLinkButton(h, {
          href: localizePath(`/${options.workspaceId}/channels/new`, options.locale),
          variant: "brand",
        }).children(tr.t("WorkspaceShell.pages.newChannel")),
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

// The day the date field gave (`YYYY-MM-DD`), written out in the page's
// language; `null` when none was given or it is not a day.
export const desiredDayOf = (value: string, locale: "en" | "fr"): string | null => {
  const day = value.trim();

  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
    return null;
  }

  return Option.match(DateTime.make(`${day}T00:00:00Z`), {
    onNone: () => null,
    onSome: (at) =>
      new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(DateTime.toDateUtc(at)),
  });
};

const focusSignedOutHeading = HtmlCommand.focus(SignedOutHeading, (found) => found).pipe(
  Command.asNoop,
);

export const ContractPage = Html.component({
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
    submittingWorkspaceId: Schema.NullOr(Schema.String),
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
      submittingWorkspaceId: null,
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
        : $.evolve({ errorKey: null, submitting: true, submittingWorkspaceId: workspaceId }).run(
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
    // The page gives way to its status: focus goes to its heading.
    Confirmed: ($, outcome) =>
      $.evolve({
        confirmedOutcome: outcome,
        errorKey: null,
        step: "done" as const,
        submitting: false,
        submittingWorkspaceId: null,
      }).run(focusSignedOutHeading),
    Failed: ($, { errorKey }) =>
      $.evolve({ errorKey, submitting: false, submittingWorkspaceId: null }),
    LoadedEnabled: ($, { enabled }) => $.evolve({ enabled }),
    LoadedPreview: ($, preview) => $.evolve({ errorKey: null, preview }),
    Sent: ($, { receivedAt }) =>
      $.evolve({ errorKey: null, receivedAt, step: "done" as const, submitting: false }).run(
        focusSignedOutHeading,
      ),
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
      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: "/contract-request",
          subtitle: tr.t("Contract.confirmation.description"),
          // Once confirmed, the heading is the outcome, and focus goes there.
          title:
            model.confirmedOutcome === null
              ? tr.t("Contract.confirmation.title")
              : model.confirmedOutcome.refusal !== null
                ? tr.t("Contract.confirmation.refusedTitle")
                : tr.t(
                    model.confirmedOutcome.kind === "cancellation"
                      ? "Contract.cancel.doneTitle"
                      : "Contract.withdraw.doneTitle",
                  ),
          width: "document",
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
                  ? uiSkeleton(h, "h-15 w-full rounded-card")
                  : model.preview.contracts.length === 0
                    ? uiAlert(h, { description: tr.t("Contract.confirmation.none") })
                    : uiListFrame(
                        h,
                        ...model.preview.contracts.map((c) =>
                          h.div
                            .key(c.workspaceId)
                            .class(
                              "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-2",
                            )
                            .children(
                              h.span
                                .class("min-w-0 flex-1 text-ui font-medium text-foreground")
                                .children(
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
                                size: "xl",
                                // One brand action on the page: with several
                                // contracts, each row's is secondary.
                                variant:
                                  (model.preview?.contracts.length ?? 0) === 1
                                    ? "brand"
                                    : "secondary",
                              }).children(
                                model.submittingWorkspaceId === c.workspaceId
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

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: h.props.kind === "cancel" ? "/cancel" : "/withdraw",
        // Once sent, the heading is the status, and focus goes there.
        title: tr.t(
          model.step !== "done"
            ? titleKey
            : h.props.kind === "cancel"
              ? "Contract.cancel.doneTitle"
              : "Contract.withdraw.doneTitle",
        ),
      },
      h.div.class("flex flex-col gap-6").children(
        signedOutText(h, tr.t(descriptionKey)),
        model.enabled === null
          ? uiSkeleton(h, "h-11 w-full rounded-card")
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
                      h.dl.class("mt-3 flex flex-col gap-2 text-ui-xs").children(
                        h.div
                          .class("flex justify-between gap-2")
                          .children(
                            h.dt.class("text-ink-tertiary").children(tr.t("Contract.summary.name")),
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
                        // Only a cancellation asks for a day: a withdrawal
                        // ends at once.
                        h.props.kind === "cancel" &&
                          h.div
                            .class("flex justify-between gap-2")
                            .children(
                              h.dt
                                .class("text-ink-tertiary")
                                .children(tr.t("Contract.summary.desiredOn")),
                              h.dd
                                .class("text-foreground")
                                .children(
                                  desiredDayOf(model.desiredOn, h.props.locale) ??
                                    tr.t("Contract.summary.desiredOnNone"),
                                ),
                            ),
                      ),
                    ),
                    // The main action first, then the way back to the form:
                    // both 44px, full width, both always shown.
                    h.div.class("flex flex-col gap-4").children(
                      uiButton(h, {
                        className: "w-full",
                        disabled: model.submitting,
                        onPress: ContractPageMsg.Submitted(),
                        size: "xl",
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
                      uiButton(h, {
                        className: "w-full",
                        disabled: model.submitting,
                        onPress: ContractPageMsg.ClickedModify(),
                        size: "xl",
                        variant: "secondary",
                      }).children(tr.t("Contract.modify")),
                    ),
                  )
                : h.form
                    .on("submit", () => ContractPageMsg.ClickedContinue(), { preventDefault: true })
                    .class("flex flex-col gap-4")
                    .children(
                      model.errorKey !== null &&
                        uiAlert(h, {
                          description: tr.t(`Contract.${model.errorKey}`),
                          variant: "destructive",
                        }),
                      signedOutField(h, {
                        id: "contract-name",
                        input: {
                          autocomplete: "name",
                          onUpdate: (value) => ContractPageMsg.ChangedName({ value }),
                          required: true,
                          type: "text",
                          value: model.name,
                        },
                        key: "contract-name",
                        label: tr.t("Contract.fields.name"),
                      }),
                      signedOutField(h, {
                        id: "contract-email",
                        input: {
                          autocomplete: "email",
                          onUpdate: (value) => ContractPageMsg.ChangedEmail({ value }),
                          required: true,
                          type: "email",
                          value: model.email,
                        },
                        key: "contract-email",
                        label: tr.t("Contract.fields.email"),
                      }),
                      signedOutField(h, {
                        id: "contract-workspace",
                        input: {
                          onUpdate: (value) => ContractPageMsg.ChangedContract({ value }),
                          type: "text",
                          value: model.contract,
                        },
                        key: "contract-workspace",
                        label: tr.t("Contract.fields.contract"),
                      }),
                      h.props.kind === "cancel" &&
                        signedOutField(h, {
                          id: "contract-desired-on",
                          input: {
                            onUpdate: (value) => ContractPageMsg.ChangedDesiredOn({ value }),
                            type: "date",
                            value: model.desiredOn,
                          },
                          key: "contract-desired-on",
                          label: tr.t("Contract.fields.desiredOn"),
                        }),
                      uiButton(h, {
                        className: "w-full",
                        size: "xl",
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

// The server's confirmation codes are base64url (`randomBase64Url` in
// SocialAccounts/DataDeletionRoutes.ts); older ones stay in this shape too.
const dataDeletionCode = /^[A-Za-z0-9_-]{1,64}$/u;

export const renderDataDeletionPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly code: string;
    readonly locale: "en" | "fr";
  },
) => {
  const tr = createTranslator(options.locale);

  // Only a code the server could have made opens a status: anything else is
  // an address that holds nothing.
  if (!dataDeletionCode.test(options.code)) {
    return notFoundPage(h, { locale: options.locale, path: "/", tr });
  }

  return signedOutFrame(
    h,
    {
      locale: options.locale,
      path: `/data-deletion/${encodeURIComponent(options.code)}`,
      title: tr.t("DataDeletionPage.title"),
    },
    h.div
      .class("flex flex-col gap-4")
      .children(
        signedOutText(h, tr.t("DataDeletionPage.description")),
        h.p
          .class("text-center font-mono text-ui-xs break-all text-foreground")
          .children(options.code),
      ),
  );
};

// ---------------------------------------------------------------------------
// OAuth & Device Pages (/device, /oauth/workspace, /oauth/consent)
// ---------------------------------------------------------------------------

const DeviceMsg = UiSchema.TaggedEnum({
  ChangedCode: { value: Schema.Redacted(Schema.String) },
  Failed: { refusal: Schema.Literals(deviceRefusals) },
  Submitted: {},
  Succeeded: {},
});

const DeviceCodeInput = Html.ref("DeviceCodeInput", "input");
const DeviceSignInLink = Html.ref("DeviceSignInLink", "a");

// What each refusal the form shows in its alert says (a refused code is the
// field's error, under it).
const deviceAlertKeys = {
  impersonating: "Settings.errors.impersonating",
  rateLimited: "Auth.errors.TOO_MANY_REQUESTS",
  signedOut: "OAuth.device.signedOut",
  unknown: "Auth.errors.UNKNOWN",
} as const;

export const DevicePage = Html.component({
  message: DeviceMsg,
  model: Schema.Struct({
    approved: Schema.Boolean,
    code: Schema.Redacted(Schema.String),
    error: Schema.NullOr(Schema.Literals(deviceRefusals)),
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
    Failed: ($, { refusal }) => {
      const failed = $.evolve({ error: refusal, submitting: false });

      // Only a refused code is the field's: focus goes there, with its error.
      // A 401 swaps Allow for Sign in: focus follows to the link that took
      // the pressed button's place (INTERACTIONS.md §7).
      if (refusal === "code") {
        return failed.run(
          HtmlCommand.focus(DeviceCodeInput, (found) => found).pipe(Command.asNoop),
        );
      }

      return refusal === "signedOut"
        ? failed.run(HtmlCommand.focus(DeviceSignInLink, (found) => found).pipe(Command.asNoop))
        : failed;
    },
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthApproveDeviceCommand.make({ userCode: $.model.code }).pipe(
              Command.match({
                onFailure: (error) => DeviceMsg.Failed({ refusal: deviceRefusalOf(error) }),
                onSuccess: () => DeviceMsg.Succeeded(),
              }),
            ),
          ),
    Succeeded: ($) =>
      $.evolve({ approved: true, submitting: false }).run(
        HtmlCommand.focus(SignedOutHeading, (found) => found).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const alertKey =
      model.error === null || model.error === "code" ? null : deviceAlertKeys[model.error];
    // Signing in comes back here with the code typed, through the same
    // same-origin rules as every `next`.
    const typedCode = Redacted.value(model.code).trim();
    const backHere = Option.getOrElse(
      nextPathOf(pathWithSearch("/device", { user_code: typedCode })),
      () => "/device",
    );
    const signInHref = localizePath(`/login?next=${encodeURIComponent(backHere)}`, h.props.locale);

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: pathWithSearch("/device", { user_code: h.props.initialCode }),
        title: tr.t("OAuth.device.title"),
      },
      model.approved
        ? signedOutText(h, tr.t("OAuth.device.approved"))
        : h.form
            .on("submit", () => DeviceMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              signedOutText(h, tr.t("OAuth.device.description")),
              signedOutField(h, {
                description: tr.t("OAuth.device.codeHint"),
                error: model.error === "code" ? tr.t("OAuth.device.invalid") : null,
                id: "device-code",
                input: {
                  // A code from the terminal, not one the browser keeps.
                  autocomplete: "off",
                  // The code alone may be monospaced (DESIGN.md, Signed-out pages).
                  className: "font-mono",
                  name: "userCode",
                  onUpdate: (value) => DeviceMsg.ChangedCode({ value: Redacted.make(value) }),
                  required: true,
                  type: "text",
                  value: Redacted.value(model.code),
                },
                inputAttrs: { autocapitalize: "characters", spellcheck: "false" },
                key: "device-code",
                label: tr.t("OAuth.device.code"),
                ref: DeviceCodeInput,
              }),
              alertKey !== null &&
                uiAlert(h, { description: tr.t(alertKey), variant: "destructive" }),
              model.error === "signedOut"
                ? uiLinkButton(h, {
                    className: "w-full",
                    href: signInHref,
                    size: "xl",
                    variant: "brand",
                  })
                    .ref(DeviceSignInLink)
                    .children(tr.t("SignInPage.submit"))
                : uiButton(h, {
                    className: "w-full",
                    disabled: model.submitting,
                    size: "xl",
                    type: "submit",
                    variant: "brand",
                  }).children(
                    model.submitting
                      ? tr.t("OAuth.device.approving")
                      : tr.t("OAuth.device.approve"),
                  ),
            ),
    );
  },
});

const OAuthWorkspaceMsg = UiSchema.TaggedEnum({
  ClickedChoose: { workspaceId: Schema.String },
  ClickedRetryLoad: {},
  Failed: { message: Schema.String },
  Redirecting: { url: Schema.NullOr(Schema.String) },
});

const retryOAuthWorkspacesCmd = Command.make("OAuthWorkspace/Retry", {}, () =>
  AccessUI.Workspaces.invalidate({ input: {} }),
);

const redirectOAuthCmd = Command.make(
  "OAuthWorkspace/Redirect",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      loadAnew(url);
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
            AuthOAuthContinueCommand.make({ workspaceId }).pipe(
              Command.match({
                onFailure: () =>
                  OAuthWorkspaceMsg.Failed({
                    message: createTranslator($.props.locale).t("OAuth.workspace.failed"),
                  }),
                onSuccess: ({ redirectUri }) => OAuthWorkspaceMsg.Redirecting({ url: redirectUri }),
              }),
            ),
          ),
    ClickedRetryLoad: ($) => $.run(retryOAuthWorkspacesCmd.make().pipe(Command.asNoop)),
    Failed: ($, { message }) => $.evolve({ error: message, submittingId: null }),
    Redirecting: ($, { url }) =>
      url === null
        ? $.evolve({ error: null })
        : $.evolve({ error: null }).run(redirectOAuthCmd.make({ url }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (!h.props.signedIn) {
      const loginHref = localizePath(
        `/login?next=${encodeURIComponent("/oauth/workspace")}`,
        h.props.locale,
      );

      return signedOutFrame(
        h,
        { locale: h.props.locale, path: "/oauth/workspace", title: tr.t("OAuth.workspace.title") },
        signedOutSignIn(h, { href: loginHref, text: tr.t("OAuth.signedOut"), tr }),
      );
    }

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: "/oauth/workspace",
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
              : uiSkeleton(h, "h-15 w-full rounded-card"),
          onSome: ({ workspaces }) =>
            workspaces.length === 0
              ? uiEmptyState(h, {
                  description: tr.t("OAuth.workspace.empty"),
                  illustration: emptyMembersIllustration(h),
                  title: tr.t("OAuth.workspace.emptyTitle"),
                })
              : uiListFrame(
                  h,
                  ...workspaces.map((ws) =>
                    h.div
                      .key(ws.workspaceId)
                      .class("flex items-center justify-between gap-3 px-4 py-2 text-ui")
                      .children(
                        h.div
                          .class("min-w-0")
                          .children(
                            h.p.class("truncate font-medium text-foreground").children(ws.name),
                            h.p
                              .class("truncate font-mono text-ui-xs text-ink-muted")
                              .children(ws.slug),
                          ),
                        uiButton(h, {
                          disabled: model.submittingId !== null,
                          onPress: OAuthWorkspaceMsg.ClickedChoose({ workspaceId: ws.workspaceId }),
                          size: "xl",
                          variant: "secondary",
                        })
                          // Named with its workspace, its visible word first.
                          .attr(
                            "aria-label",
                            tr.t("OAuth.workspace.continueWith", { workspace: ws.name }),
                          )
                          .children(tr.t("OAuth.device.continue")),
                      ),
                  ),
                ),
        }),
      ),
    );
  },
});

const parseConsentScopes = (rawScope: string): readonly string[] =>
  rawScope
    .split(/\s+/u)
    .map((s) => s.trim())
    .filter((s) => s !== "");

const OAuthConsentMsg = UiSchema.TaggedEnum({
  ClickedAllow: {},
  ClickedDeny: {},
  Failed: { message: Schema.String },
  Succeeded: { redirectUrl: Schema.optionalKey(Schema.String) },
  ToggledAds: {},
  ToggledPublishing: {},
});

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
    clientId: Schema.optionalKey(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    rawScope: Schema.optionalKey(Schema.String),
    signedIn: Schema.Boolean,
  }),
  queries: {
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: ($) => ({
    allowAds: true,
    allowPublishing: true,
    clientId: $.props.clientId ?? "",
    completed: false,
    error: null,
    scopes: parseConsentScopes($.props.rawScope ?? ""),
    submitting: false,
  }),
  update: {
    ClickedAllow: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthOAuthConsentCommand.make({
              accept: true,
              activeWorkspaceId: $.props.activeWorkspaceId,
              allowAds: $.model.allowAds,
              allowPublishing: $.model.allowPublishing,
              scopes: $.model.scopes,
            }).pipe(
              Command.match({
                onFailure: () =>
                  OAuthConsentMsg.Failed({
                    message: createTranslator($.props.locale).t("OAuth.consent.failed"),
                  }),
                onSuccess: ({ redirectUrl }) =>
                  OAuthConsentMsg.Succeeded(redirectUrl === undefined ? {} : { redirectUrl }),
              }),
            ),
          ),
    ClickedDeny: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthOAuthConsentCommand.make({
              accept: false,
              activeWorkspaceId: $.props.activeWorkspaceId,
              allowAds: false,
              allowPublishing: false,
              scopes: $.model.scopes,
            }).pipe(
              Command.match({
                onFailure: () =>
                  OAuthConsentMsg.Failed({
                    message: createTranslator($.props.locale).t("OAuth.consent.failed"),
                  }),
                onSuccess: ({ redirectUrl }) =>
                  OAuthConsentMsg.Succeeded(redirectUrl === undefined ? {} : { redirectUrl }),
              }),
            ),
          ),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Succeeded: ($, { redirectUrl }) => {
      const next = $.evolve({ completed: true, error: null, submitting: false });

      return redirectUrl === undefined
        ? next
        : next.run(redirectOAuthCmd.make({ url: redirectUrl }).pipe(Command.asNoop));
    },
    ToggledAds: ($) => $.evolve({ allowAds: !$.model.allowAds }),
    ToggledPublishing: ($) => $.evolve({ allowPublishing: !$.model.allowPublishing }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (!h.props.signedIn) {
      const loginHref = localizePath(
        `/login?next=${encodeURIComponent("/oauth/consent")}`,
        h.props.locale,
      );

      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: "/oauth/consent",
          title: tr.t("OAuth.device.reviewDescription"),
        },
        signedOutSignIn(h, { href: loginHref, text: tr.t("OAuth.signedOut"), tr }),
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

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: "/oauth/consent",
        subtitle: tr.t("OAuth.device.onlyYours"),
        title: tr.t("OAuth.device.reviewDescription"),
        width: "document",
      },
      h.div.class("flex flex-col gap-4").children(
        model.completed && uiAlert(h, { description: tr.t("OAuth.device.approved") }),
        model.error !== null &&
          uiAlert(h, { description: tr.t("OAuth.consent.failed"), variant: "destructive" }),
        // Every scope asked for stays on the page: nothing folds away.
        h.p.class("text-center text-ui-xs text-ink-muted").children(
          tr.t("OAuth.consent.context", {
            client: model.clientId === "" ? "none" : model.clientId,
            workspace: activeWsName,
          }),
        ),
        model.scopes.length > 0 &&
          h.div
            .attr("data-slot", "consent-scopes")
            .class("flex flex-wrap justify-center gap-1.5")
            .children(...model.scopes.map((scope) => uiBadge(h, scope, "secondary"))),
        canLeaveOutPublishing &&
          uiButton(h, {
            className: "w-full",
            onPress: OAuthConsentMsg.ToggledPublishing(),
            pressed: model.allowPublishing,
            size: "xl",
            variant: "secondary",
          }).children(
            tr.t("OAuth.consent.publishToggle", { state: model.allowPublishing ? "on" : "off" }),
          ),
        canLeaveOutAds &&
          uiButton(h, {
            className: "w-full",
            onPress: OAuthConsentMsg.ToggledAds(),
            pressed: model.allowAds,
            size: "xl",
            variant: "secondary",
          }).children(tr.t("OAuth.consent.adsToggle", { state: model.allowAds ? "on" : "off" })),
        // Deny sits next to Allow, as tall and as wide: refusing is as easy
        // as allowing.
        h.div
          .attr("data-slot", "consent-actions")
          .class("grid grid-cols-2 gap-4")
          .children(
            uiButton(h, {
              className: "w-full",
              disabled: model.submitting || model.completed,
              onPress: OAuthConsentMsg.ClickedDeny(),
              size: "xl",
              variant: "secondary",
            }).children(tr.t("OAuth.device.deny")),
            uiButton(h, {
              className: "w-full",
              disabled: model.submitting || model.completed,
              onPress: OAuthConsentMsg.ClickedAllow(),
              size: "xl",
              variant: "brand",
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

const HostedPlatformConnectSchema = Schema.Struct({
  platform: Schema.String,
  server: Schema.optionalKey(Schema.Boolean),
  signIn: Schema.optionalKey(Schema.String),
});

type HostedPlatformConnect = typeof HostedPlatformConnectSchema.Type;

const HostedConnectSchema = Schema.Struct({
  connect: HostedPlatformConnectSchema.pipe(Schema.Array, Schema.optionalKey),
  partner: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
  platforms: OptionalStringArray,
  returnUrl: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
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

const inputKindFor = (
  connect: readonly HostedPlatformConnect[],
  platform: string,
): "instance" | "none" | "secret" => {
  const listed = connect.find((c) => c.platform === platform);

  return listed?.signIn === "secret" ? "secret" : listed?.server === true ? "instance" : "none";
};

const secretNeedsIdentifier = (platform: string): boolean => platform !== "discord";

const ConnectLinkMsg = UiSchema.TaggedEnum({
  ChangedHandle: { value: Schema.String },
  ChangedSecret: { value: Schema.Redacted(Schema.String) },
  ChangedServer: { value: Schema.String },
  Connected: { handles: Schema.Array(Schema.String) },
  Failed: { errorKey: Schema.String },
  HashChanged: {},
  Loaded: {
    brand: Schema.NullOr(PendingBrandSchema),
    connect: Schema.Array(HostedPlatformConnectSchema),
    input: Schema.Literals(["instance", "none", "secret"]),
    platform: Schema.String,
    platforms: Schema.Array(Schema.String),
    returnUrl: Schema.NullOr(Schema.String),
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    waiting: Schema.Array(Schema.String),
    workspaceName: Schema.String,
  },
  Redirecting: { url: Schema.String },
  ResolvedHash: { hash: Schema.Redacted(Schema.String) },
  SelectedPlatform: { platform: Schema.String },
  Submitted: {},
});

const extractHashToken = (hash: string): Redacted.Redacted<string> | null => {
  const trimmed = hash.replace(/^#/u, "").trim();

  return trimmed === "" ? null : Redacted.make(trimmed);
};

const connectRouteUrl = (path: string): URL | null =>
  typeof globalThis.location !== "undefined" && globalThis.location.origin !== ""
    ? new URL(path, globalThis.location.origin)
    : null;

const readConnectLinkCmd = Command.make(
  "ConnectLink/Read",
  { args: Schema.Struct({ token: Schema.String.pipe(Schema.Redacted, Schema.NullOr) }) },
  ({ token }) =>
    Effect.gen(function* readHosted() {
      const effective = token === null ? null : Redacted.value(token);
      const url = connectRouteUrl("/api/connect-links/hosted");

      if (effective === null || url === null) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.get(url).pipe(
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
      const safeReturnUrl = returnAddressOf(data.returnUrl ?? null);
      const brand = data.partner ?? null;

      if (data.status === "revoked" || data.status === "expired" || data.status === "completed") {
        const closedStatus: "completed" | "expired" | "revoked" = data.status;

        return ConnectLinkMsg.Loaded({
          brand,
          connect: [],
          input: "none",
          platform: "bluesky",
          platforms: [],
          returnUrl: safeReturnUrl,
          status: closedStatus,
          waiting: [],
          workspaceName: data.workspaceName ?? "",
        });
      }

      const connect = data.connect ?? [];
      const waiting = data.waiting ?? [];
      const platforms = data.platforms ?? waiting;
      const firstPlatform = waiting[0] ?? platforms[0] ?? "bluesky";

      return ConnectLinkMsg.Loaded({
        brand,
        connect,
        input: inputKindFor(connect, firstPlatform),
        platform: firstPlatform,
        platforms,
        returnUrl: safeReturnUrl,
        status: "open",
        waiting,
        workspaceName: data.workspaceName ?? "",
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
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
      const effective = token === null ? null : Redacted.value(token);
      const url = connectRouteUrl("/api/connect-links/start");

      if (effective === null || url === null) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.post(url).pipe(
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
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
      Effect.orElseSucceed(() => ConnectLinkMsg.Failed({ errorKey: "unknown" })),
    ),
);

const completedReturnAddressOf = (raw: string | null): string | null => {
  const safe = returnAddressOf(raw);

  if (safe === null) {
    return null;
  }

  const parsed = new URL(safe);
  parsed.searchParams.set("status", "connected");

  return parsed.href;
};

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
      const effective = token === null ? null : Redacted.value(token);
      const url = connectRouteUrl("/api/connect-links/secret");

      if (effective === null || url === null) {
        return ConnectLinkMsg.Failed({ errorKey: "notFound" });
      }

      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.post(url).pipe(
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
      Effect.scoped,
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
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
    brand: Schema.NullOr(PendingBrandSchema),
    connect: Schema.Array(HostedPlatformConnectSchema),
    connectedHandles: Schema.String.pipe(Schema.Array, Schema.NullOr),
    errorKey: Schema.NullOr(Schema.String),
    handle: Schema.String,
    hashToken: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    input: Schema.Literals(["instance", "none", "secret"]),
    loading: Schema.Boolean,
    platform: Schema.String,
    platforms: Schema.Array(Schema.String),
    returnUrl: Schema.NullOr(Schema.String),
    secret: Schema.Redacted(Schema.String),
    server: Schema.String,
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    submitting: Schema.Boolean,
    waiting: Schema.Array(Schema.String),
    workspaceName: Schema.String,
  }),
  name: "ConnectLinkPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
}).make({
  init: ($) => {
    const initial = {
      brand: null,
      connect: [],
      connectedHandles: null,
      errorKey: null,
      handle: "",
      hashToken: null,
      input: "none" as const,
      loading: true,
      platform: "bluesky",
      platforms: [],
      returnUrl: null,
      secret: Redacted.make(""),
      server: "",
      status: "open" as const,
      submitting: false,
      waiting: [],
      workspaceName: "",
    };

    return $.props.token !== null
      ? $.set(initial).run(readConnectLinkCmd.make({ token: $.props.token }))
      : $.set(initial).run(
          ReadRouterHashCommand.make({}).pipe(
            Command.map((hash) => ConnectLinkMsg.ResolvedHash({ hash: Redacted.make(hash) })),
          ),
        );
  },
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
    Connected: ($, { handles }) => {
      const remaining = $.model.waiting.filter((p) => p !== $.model.platform);
      const nextPlatform = remaining[0];

      if (nextPlatform !== undefined) {
        return $.evolve({
          connectedHandles: handles,
          errorKey: null,
          handle: "",
          input: inputKindFor($.model.connect, nextPlatform),
          platform: nextPlatform,
          secret: Redacted.make(""),
          server: "",
          submitting: false,
          waiting: remaining,
        });
      }

      // The form gives way to its status: focus goes to its heading.
      const nextState = $.evolve({
        connectedHandles: handles,
        errorKey: null,
        status: "completed" as const,
        submitting: false,
        waiting: [],
      }).run(focusSignedOutHeading);
      const doneUrl = completedReturnAddressOf($.model.returnUrl);

      return doneUrl === null
        ? nextState
        : nextState.run(redirectConnectLinkCmd.make({ url: doneUrl }).pipe(Command.asNoop));
    },
    Failed: ($, { errorKey }) => $.evolve({ errorKey, loading: false, submitting: false }),
    HashChanged: ($) =>
      $.evolve({
        brand: null,
        connect: [],
        connectedHandles: null,
        errorKey: null,
        handle: "",
        loading: true,
        platforms: [],
        returnUrl: null,
        secret: Redacted.make(""),
        server: "",
        status: "open",
        submitting: false,
        waiting: [],
      }).run(
        ReadRouterHashCommand.make({}).pipe(
          Command.map((hash) => ConnectLinkMsg.ResolvedHash({ hash: Redacted.make(hash) })),
        ),
      ),
    Loaded: (
      $,
      { brand, connect, input, platform, platforms, returnUrl, status, waiting, workspaceName },
    ) => {
      const nextState = $.evolve({
        brand: brand ?? $.model.brand,
        connect,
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
        platforms,
        returnUrl,
        status,
        waiting,
        workspaceName,
      });
      const doneUrl = status === "completed" ? completedReturnAddressOf(returnUrl) : null;

      return doneUrl === null
        ? nextState
        : nextState.run(redirectConnectLinkCmd.make({ url: doneUrl }).pipe(Command.asNoop));
    },
    Redirecting: ($, { url }) => {
      const effectiveToken = $.props.token ?? $.model.hashToken;

      return effectiveToken === null
        ? $.run(redirectConnectLinkCmd.make({ url }).pipe(Command.asNoop))
        : $.run(
            RememberConnectLinkCommand.make({
              brand: $.model.brand,
              platform: $.model.platform,
              token: effectiveToken,
            }).pipe(Command.asNoop),
            redirectConnectLinkCmd.make({ url }).pipe(Command.asNoop),
          );
    },
    ResolvedHash: ($, { hash }) => {
      const hashToken = hash.pipe(Redacted.value, extractHashToken);

      return $.evolve({ hashToken }).run(
        readConnectLinkCmd.make({ token: $.props.token ?? hashToken }),
      );
    },
    SelectedPlatform: ($, { platform }) =>
      $.model.submitting || !$.model.waiting.includes(platform)
        ? $.model
        : $.evolve({
            errorKey: null,
            handle: "",
            input: inputKindFor($.model.connect, platform),
            platform,
            secret: Redacted.make(""),
            server: "",
          }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const effectiveToken = $.props.token ?? $.model.hashToken;

      if ($.model.input === "secret") {
        const needsHandle = secretNeedsIdentifier($.model.platform);

        if (
          (needsHandle && $.model.handle.trim() === "") ||
          Redacted.value($.model.secret).trim() === ""
        ) {
          return $.evolve({ errorKey: "invalidHandle" });
        }

        return $.evolve({ errorKey: null, submitting: true }).run(
          submitConnectSecretCmd.make({
            handle: needsHandle ? $.model.handle : "",
            platform: $.model.platform,
            secret: $.model.secret,
            token: effectiveToken,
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
          token: effectiveToken,
        }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const safeReturnUrl =
      model.status === "completed"
        ? completedReturnAddressOf(model.returnUrl)
        : returnAddressOf(model.returnUrl);
    const isHosted = frameOf("/connect/link", true) === "hosted";
    const hostName = model.brand?.name ?? model.workspaceName;
    const frameBrand = model.brand !== null ? { brand: model.brand } : {};
    const returnButton =
      safeReturnUrl !== null
        ? uiLinkButton(h, {
            className: "w-full",
            href: safeReturnUrl,
            size: "xl",
            variant: "secondary",
          }).children(
            hostName !== ""
              ? tr.t("ConnectLink.backTo", { host: hostName })
              : tr.t("ConnectLink.continueBack"),
          )
        : null;

    if (model.loading) {
      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: "/connect/link",
          title: tr.t("ConnectLink.title"),
        },
        signedOutText(h, tr.t("ConnectLink.loading")),
      );
    }

    if (model.connectedHandles !== null && model.waiting.length === 0) {
      const handles = model.connectedHandles.join(", ");

      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: "/connect/link",
          // The status, which focus moves to once the last account connects.
          title: tr.t("ConnectLink.connectedTitle", { count: model.connectedHandles.length }),
        },
        h.div.class("flex flex-col gap-6").children(
          h.div.class("flex flex-col gap-2").children(
            signedOutText(
              h,
              tr.t("ConnectLink.connected", {
                count: model.connectedHandles.length,
                handles,
              }),
            ),
            safeReturnUrl !== null && signedOutText(h, tr.t("ConnectLink.returning")),
            returnButton === null && signedOutText(h, tr.t("ConnectLink.mayClose")),
          ),
          returnButton,
        ),
      );
    }

    if (model.status === "completed") {
      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: "/connect/link",
          title: tr.t("ConnectLink.title"),
        },
        h.div
          .class("flex flex-col gap-6")
          .children(
            h.div
              .class("flex flex-col gap-2")
              .children(
                signedOutText(h, tr.t("ConnectLink.over.completed")),
                safeReturnUrl !== null && signedOutText(h, tr.t("ConnectLink.returning")),
              ),
            returnButton,
          ),
      );
    }

    if (model.errorKey !== null && model.status !== "open") {
      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: "/connect/link",
          title: tr.t("ConnectLink.title"),
        },
        h.div.class("flex flex-col gap-6").children(
          uiAlert(h, {
            description: tr.t(`ConnectLink.errors.${model.errorKey}`),
            variant: "destructive",
          }),
          returnButton,
        ),
      );
    }

    if (model.errorKey === "notFound") {
      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: "/connect/link",
          title: tr.t("ConnectLink.title"),
        },
        uiAlert(h, {
          description: tr.t("ConnectLink.errors.notFound"),
          variant: "destructive",
        }),
      );
    }

    const multiPlatform = model.platforms.length > 1;
    const needsHandle = secretNeedsIdentifier(model.platform);
    const handleLabel =
      model.platform === "telegram"
        ? tr.t("ChannelsPage.chat.telegram.chat")
        : tr.t("ConnectLink.input.handle.label");
    const handleHint =
      model.platform === "telegram"
        ? tr.t("ChannelsPage.chat.telegram.chatHint")
        : tr.t("ConnectLink.input.handle.hint");
    const handlePlaceholder = model.platform === "telegram" ? "@channel" : "name.bsky.social";
    const secretLabel =
      model.platform === "discord"
        ? tr.t("ChannelsPage.chat.discord.secret")
        : model.platform === "telegram"
          ? tr.t("ChannelsPage.chat.telegram.secret")
          : tr.t("ConnectLink.input.secret.label");
    const secretHint =
      model.platform === "discord"
        ? tr.t("ChannelsPage.chat.discord.secretHint")
        : model.platform === "telegram"
          ? tr.t("ChannelsPage.chat.telegram.secretHint")
          : tr.t("ConnectLink.input.secret.hint");
    const remainingNames = model.waiting
      .map((p) => tr.t("ConnectLink.platformName", { platform: p }))
      .join(", ");

    return signedOutFrame(
      h,
      {
        ...frameBrand,
        locale: h.props.locale,
        path: "/connect/link",
        ...(hostName !== ""
          ? {
              subtitle: multiPlatform
                ? tr.t("ConnectLink.asksSeveral", { host: hostName })
                : tr.t("ConnectLink.asks", {
                    host: hostName,
                    platform: model.platform,
                  }),
            }
          : {}),
        title: multiPlatform
          ? tr.t("ConnectLink.headingSeveral")
          : tr.t("ConnectLink.heading", { platform: model.platform }),
      },
      h.form
        .attr("data-hosted-frame", isHosted ? "true" : "false")
        .on("submit", () => ConnectLinkMsg.Submitted(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          model.connectedHandles !== null &&
            model.waiting.length > 0 &&
            uiAlert(h, {
              description: `${tr.t("ConnectLink.connected", {
                count: model.connectedHandles.length,
                handles: model.connectedHandles.join(", "),
              })} ${tr.t("ConnectLink.left", {
                count: model.waiting.length,
                platforms: remainingNames,
              })}`,
            }),
          model.errorKey !== null &&
            uiAlert(h, {
              description: tr.t(`ConnectLink.errors.${model.errorKey}`),
              variant: "destructive",
            }),
          multiPlatform &&
            h.div.class("flex flex-col gap-2").children(
              ...model.platforms.map((platform) => {
                const isWaiting = model.waiting.includes(platform);
                const selected = isWaiting && model.platform === platform;
                const label = tr.t("ConnectLink.platformName", { platform });

                return isWaiting
                  ? uiButton(h, {
                      className: "w-full justify-between",
                      disabled: model.submitting,
                      onPress: ConnectLinkMsg.SelectedPlatform({ platform }),
                      pressed: selected,
                      size: "xl",
                      variant: "secondary",
                    })
                      .key(platform)
                      .children(
                        h.span(label),
                        selected &&
                          uiBadge(h, tr.t("ConnectLink.connectPlatform", { platform }), "default"),
                      )
                  : h.div
                      .key(platform)
                      .class(
                        "hairline flex min-h-11 items-center justify-between rounded-full ps-4.5 pe-3 text-ui text-ink-muted",
                      )
                      .children(
                        h.span(label),
                        uiBadge(h, tr.t("ConnectLink.platformConnected"), "success"),
                      );
              }),
            ),
          model.input === "instance" &&
            signedOutField(h, {
              description: tr.t("ConnectLink.input.instance.hint"),
              id: "connect-server",
              input: {
                name: "server",
                onUpdate: (value) => ConnectLinkMsg.ChangedServer({ value }),
                placeholder: "https://mastodon.social",
                required: true,
                type: "url",
                value: model.server,
              },
              key: "connect-server",
              label: tr.t("ConnectLink.input.instance.label"),
            }),
          model.input === "secret" &&
            needsHandle &&
            signedOutField(h, {
              description: handleHint,
              id: "connect-handle",
              input: {
                name: "handle",
                onUpdate: (value) => ConnectLinkMsg.ChangedHandle({ value }),
                placeholder: handlePlaceholder,
                required: true,
                type: "text",
                value: model.handle,
              },
              key: "connect-handle",
              label: handleLabel,
            }),
          model.input === "secret" &&
            signedOutField(h, {
              description: secretHint,
              id: "connect-secret",
              input: {
                name: "secret",
                onUpdate: (value) => ConnectLinkMsg.ChangedSecret({ value: Redacted.make(value) }),
                required: true,
                type: "password",
                value: Redacted.value(model.secret),
              },
              key: "connect-secret",
              label: secretLabel,
            }),
          uiButton(h, {
            className: "w-full",
            disabled:
              model.submitting ||
              (model.input === "secret" &&
                ((needsHandle && model.handle.trim() === "") ||
                  Redacted.value(model.secret).trim() === "")) ||
              (model.input === "instance" && model.server.trim() === ""),
            size: "xl",
            type: "submit",
            variant: "brand",
          }).children(
            model.submitting
              ? tr.t("ConnectLink.opening")
              : tr.t("ConnectLink.continue", { platform: model.platform }),
          ),
          hostName !== "" &&
            h.p.class("text-center text-ui-xs leading-copy text-ink-muted").children(
              tr.t("ConnectLink.explains", {
                host: hostName,
                platform: model.platform,
              }),
            ),
          returnButton,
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
  ClickedCancelReply: {},
  ClickedClearAnchor: {},
  ClickedCommentOnChannel: { channelId: Schema.String },
  ClickedReplyThread: { threadId: Schema.String },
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
    anchorChannelId: Schema.NullOr(Schema.String),
    commentText: Schema.String,
    failure: Schema.NullOr(ReviewActionError),
    lastAction: Schema.NullOr(Schema.Literals(["comment", "approve", "changes"])),
    pendingThreadId: Schema.NullOr(Schema.String),
    replyThreadId: Schema.NullOr(Schema.String),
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
    anchorChannelId: null,
    commentText: "",
    failure: null,
    lastAction: null,
    pendingThreadId: null,
    replyThreadId: null,
    submitting: false,
    validationError: null,
    visitorName: "",
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({
        anchorChannelId: null,
        commentText: "",
        failure: null,
        lastAction: null,
        pendingThreadId: null,
        replyThreadId: null,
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

      const anchor =
        $.model.anchorChannelId === null
          ? null
          : {
              selection: null,
              socialAccountId: SocialAccountId.make($.model.anchorChannelId),
            };

      return $.evolve({
        lastAction: "comment",
        pendingThreadId: threadId,
        submitting: true,
      }).run(
        ReviewVisitorUI.AddVisitorComment.make({
          input: {
            addressDigest: visited.addressDigest,
            anchor,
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
        return $.evolve({
          validationError: createTranslator($.props.locale).t("Review.page.nameRequiredToApprove"),
        });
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
    ClickedCancelReply: ($) => $.evolve({ replyThreadId: null }),
    ClickedClearAnchor: ($) => $.evolve({ anchorChannelId: null }),
    ClickedCommentOnChannel: ($, { channelId }) =>
      $.evolve({ anchorChannelId: channelId, replyThreadId: null, validationError: null }),
    ClickedReplyThread: ($, { threadId }) =>
      $.evolve({ anchorChannelId: null, replyThreadId: threadId, validationError: null }),
    ClickedRequestChanges: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      if ($.model.visitorName.trim() === "" || $.model.commentText.trim() === "") {
        return $.evolve({
          validationError: createTranslator($.props.locale).t("Review.page.changesRequired"),
        });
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
        const anchor =
          $.model.replyThreadId !== null || $.model.anchorChannelId === null
            ? null
            : {
                selection: null,
                socialAccountId: SocialAccountId.make($.model.anchorChannelId),
              };

        return $.evolve({ failure: null, submitting: true }).run(
          ReviewVisitorUI.AddVisitorComment.make({
            commandId,
            input: {
              addressDigest: visited.addressDigest,
              anchor,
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
        return $.evolve({
          validationError: createTranslator($.props.locale).t("Review.page.commentRequired"),
        });
      }

      if ($.model.replyThreadId !== null) {
        const visited = $.queries.visit.pipe(AsyncResult.value, Option.getOrUndefined);

        if (visited === undefined) {
          return $.model;
        }

        const threadId = $.model.replyThreadId;

        return $.evolve({
          failure: null,
          lastAction: "comment",
          pendingThreadId: threadId,
          submitting: true,
          validationError: null,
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
          const preview = visitedPreviewOf(visited.content, visited.accounts, (position) =>
            tr.t("Review.preview.channelNumber", { position }),
          );
          const channelById = new Map(
            preview.channels.map((channel) => [channel.channelId, channel] as const),
          );
          const channelNameOf = (channelId: string): string =>
            channelById.get(channelId)?.handle ?? tr.t("Review.thread.aChannel");
          const channelTextOf = (channelId: string): string | undefined =>
            channelById.get(channelId)?.text;
          const shownThreads: readonly ShownThread[] = visited.threads.map((thread) => ({
            anchor: thread.anchor,
            comments: thread.comments.map((comment) => ({
              at: comment.at,
              author:
                comment.author._tag === "Visitor"
                  ? { _tag: "Visitor" as const, name: comment.author.name }
                  : { _tag: "Member" as const },
              text: comment.text,
            })),
            id: thread.threadId,
            resolved: thread.resolved,
          }));
          const activeAnchorName =
            model.anchorChannelId === null ? null : channelNameOf(model.anchorChannelId);

          return h.div.class("flex flex-col gap-4").children(
            h.div.class("flex flex-wrap items-center justify-between gap-2").children(
              h.div.class("flex items-center gap-2").children(
                uiBadge(
                  h,
                  tr.t("Posts.status", {
                    status:
                      visited.status === "Draft"
                        ? "draft"
                        : visited.status === "PendingApproval"
                          ? "awaitingApproval"
                          : "scheduled",
                  }),
                  "secondary",
                ),
                h.span
                  .class("text-ui-xs text-muted-foreground")
                  .children(tr.t("Review.preview.hint")),
              ),
              visited.schedule !== null &&
                h.span
                  .class("text-ui-xs tabular-nums text-muted-foreground")
                  .children(formatPostTime(visited.schedule.at, h.props.locale)),
            ),
            preview.channels.length === 0
              ? uiCard(h).children(
                  h.div.class("flex flex-col gap-2").children(
                    ...visited.content.parts.map((part, idx) =>
                      h.p
                        .key(`part-${String(idx)}`)
                        .class("whitespace-pre-wrap text-ui leading-copy text-foreground")
                        .children(part.text || tr.t("Review.preview.noText")),
                    ),
                  ),
                )
              : h.div.class("flex flex-col gap-3").children(
                  ...preview.channels.map((channel) => {
                    const media = channel.media ?? preview.media;
                    const channelLabel = channel.handle ?? tr.t("Review.preview.disconnected");

                    return uiCard(h)
                      .key(channel.channelId)
                      .children(
                        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                          h.div
                            .class("flex items-center gap-2")
                            .children(
                              h.span
                                .class("text-ui font-medium text-foreground")
                                .children(channelLabel),
                              channel.platform !== null &&
                                uiBadge(
                                  h,
                                  tr.t("Review.preview.platform", { platform: channel.platform }),
                                  "secondary",
                                ),
                            ),
                          canComment &&
                            uiButton(h, {
                              onPress: ReviewVisitMsg.ClickedCommentOnChannel({
                                channelId: channel.channelId,
                              }),
                              size: "xs",
                              variant:
                                model.anchorChannelId === channel.channelId
                                  ? "secondary"
                                  : "outline",
                            }).children(tr.t("Review.form.comment")),
                        ),
                        h.p
                          .class(
                            channel.text === ""
                              ? "mt-2 text-ui-xs italic text-muted-foreground"
                              : "mt-2 whitespace-pre-wrap text-ui leading-copy text-foreground",
                          )
                          .children(
                            channel.text === "" ? tr.t("Review.preview.noText") : channel.text,
                          ),
                        media.length > 0 &&
                          h.div.class("mt-2 flex flex-col gap-1").children(
                            ...media.map((item) =>
                              h.div
                                .key(item.mediaId)
                                .class(
                                  "hairline rounded-md bg-surface-2/40 px-2.5 py-1.5 text-ui-xs text-muted-foreground",
                                )
                                .children(
                                  item.altText !== ""
                                    ? tr.t("Review.preview.altText", { text: item.altText })
                                    : tr.t("Review.preview.noAltText"),
                                ),
                            ),
                          ),
                        channel.followUps.length > 0 &&
                          h.div
                            .class("mt-3 flex flex-col gap-2 border-l-2 border-border pl-3")
                            .children(
                              h.span
                                .class("text-ui-xs font-medium text-muted-foreground")
                                .children(tr.t("Review.preview.partsLabel")),
                              ...channel.followUps.map((part, partIndex) =>
                                h.div
                                  .key(`followup-${String(partIndex)}`)
                                  .class("flex flex-col gap-1")
                                  .children(
                                    h.div
                                      .class(
                                        "flex items-center gap-2 text-ui-xs text-muted-foreground",
                                      )
                                      .children(
                                        h.span.children(
                                          tr.t("Review.preview.part", { position: partIndex + 2 }),
                                        ),
                                        part.delaySeconds > 0 &&
                                          h.span.children(
                                            tr.t("Review.preview.partDelay", {
                                              seconds: part.delaySeconds,
                                            }),
                                          ),
                                      ),
                                    h.p
                                      .class(
                                        "whitespace-pre-wrap text-ui leading-copy text-foreground",
                                      )
                                      .children(part.text || tr.t("Review.preview.noText")),
                                  ),
                              ),
                            ),
                      );
                  }),
                ),
            preview.poll !== undefined &&
              uiCard(h).children(
                h.div.class("flex flex-col gap-1.5").children(
                  ...preview.poll.choices.map((choice, idx) =>
                    h.div
                      .key(`poll-${String(idx)}`)
                      .class("hairline rounded-md px-3 py-1.5 text-ui-xs text-foreground")
                      .children(choice),
                  ),
                ),
              ),
            shownThreads.length > 0 &&
              h.div.class("flex flex-col gap-2").children(
                h.h2
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("Review.thread.title")),
                uiListFrame(
                  h,
                  ...shownThreads.map((thread) => {
                    const anchor = thread.anchor;
                    const quoteStillMatches = anchor !== null && stillSays(anchor, channelTextOf);

                    return h.div
                      .key(thread.id)
                      .class("flex flex-col gap-1.5 px-4 py-3 text-ui-xs")
                      .children(
                        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                          h.div.class("flex flex-wrap items-center gap-1.5").children(
                            anchor !== null &&
                              h.span.class("text-muted-foreground").children(
                                anchor.selection === null
                                  ? tr.t("Review.thread.aboutChannel", {
                                      channel: channelNameOf(anchor.socialAccountId),
                                    })
                                  : quoteStillMatches
                                    ? tr.t("Review.thread.aboutWords", {
                                        channel: channelNameOf(anchor.socialAccountId),
                                      })
                                    : tr.t("Review.thread.aboutWordsGone", {
                                        channel: channelNameOf(anchor.socialAccountId),
                                      }),
                              ),
                            thread.resolved &&
                              uiBadge(h, tr.t("Review.thread.resolved"), "outline"),
                          ),
                          canComment &&
                            uiButton(h, {
                              onPress: ReviewVisitMsg.ClickedReplyThread({ threadId: thread.id }),
                              pressed: model.replyThreadId === thread.id,
                              size: "xs",
                              variant: "ghost",
                            }).children(tr.t("Review.thread.answer")),
                        ),
                        anchor?.selection !== null &&
                          anchor?.selection !== undefined &&
                          h.blockquote
                            .class("border-l-2 border-border pl-2 italic text-muted-foreground")
                            .children(anchor.selection.quote),
                        ...thread.comments.map((c, idx) =>
                          h.div
                            .key(`c-${String(idx)}`)
                            .class("flex flex-wrap items-baseline gap-1.5 text-foreground")
                            .children(
                              h.span
                                .class("font-medium")
                                .children(
                                  c.author._tag === "Visitor"
                                    ? c.author.name
                                    : tr.t("Review.reviewer.visitor"),
                                ),
                              c.author._tag === "Visitor" &&
                                uiBadge(h, tr.t("Review.reviewer.visitorBadge"), "secondary"),
                              h.span.children(c.text),
                            ),
                        ),
                      );
                  }),
                ),
              ),
            canComment &&
              uiCard(h).children(
                h.form
                  .on("submit", () => ReviewVisitMsg.SubmittedComment(), { preventDefault: true })
                  .class("flex flex-col gap-3")
                  .children(
                    model.replyThreadId !== null &&
                      h.div
                        .class(
                          "flex items-center justify-between gap-2 text-ui-xs text-muted-foreground",
                        )
                        .children(
                          h.span.children(tr.t("Review.form.answerLabel")),
                          uiButton(h, {
                            onPress: ReviewVisitMsg.ClickedCancelReply(),
                            size: "xs",
                            variant: "ghost",
                          }).children(tr.t("Review.close")),
                        ),
                    activeAnchorName !== null &&
                      h.div
                        .class(
                          "flex items-center justify-between gap-2 text-ui-xs text-muted-foreground",
                        )
                        .children(
                          h.span.children(
                            tr.t("Review.thread.aboutChannel", { channel: activeAnchorName }),
                          ),
                          uiButton(h, {
                            onPress: ReviewVisitMsg.ClickedClearAnchor(),
                            size: "xs",
                            variant: "ghost",
                          }).children(tr.t("Review.form.wholePost")),
                        ),
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "review-visitor-name")
                        .class(labelClasses)
                        .children(tr.t("Review.page.nameLabel")),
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
                        .children(
                          model.replyThreadId !== null
                            ? tr.t("Review.form.answerLabel")
                            : tr.t("Review.form.commentLabel"),
                        ),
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
                      }).children(
                        model.submitting
                          ? tr.t("Review.form.sending")
                          : model.replyThreadId !== null
                            ? tr.t("Review.form.answer")
                            : tr.t("Review.form.comment"),
                      ),
                      canApprove &&
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: ReviewVisitMsg.ClickedApprove(),
                          size: "sm",
                          variant: "outline",
                        }).children(tr.t("Review.decide.approve")),
                      canApprove &&
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: ReviewVisitMsg.ClickedRequestChanges(),
                          size: "sm",
                          variant: "destructive",
                        }).children(tr.t("Review.decide.requestChanges")),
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
  },
});

export const ReviewPage = Html.component({
  message: ReviewShellMsg,
  model: Schema.Struct({
    linkId: Schema.NullOr(LinkId),
    ready: Schema.Boolean,
  }),
  name: "ReviewPage",
  props: Schema.Struct({
    initialLinkId: Schema.NullOr(LinkId),
    locale: Schema.Literals(["en", "fr"]),
  }),
}).make({
  init: ($) =>
    $.props.initialLinkId !== null
      ? $.set({ linkId: $.props.initialLinkId, ready: true })
      : $.set({ linkId: null, ready: false }).run(
          ReadRouterHashCommand.make({}).pipe(
            Command.map((hash) => {
              const token = tokenOfFragment(hash).trim();

              return ReviewShellMsg.ResolvedFragment({
                linkId: token === "" ? null : linkOfToken(token),
              });
            }),
          ),
        ),
  update: {
    ResolvedFragment: ($, { linkId }) => $.evolve({ linkId, ready: true }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: "/review",
        title: tr.t("Review.page.title"),
        width: "document",
      },
      !model.ready
        ? uiSkeleton(h, "h-24 w-full rounded-card")
        : model.linkId === null
          ? uiAlert(h, {
              description: tr.t("Review.page.noToken.description"),
              title: tr.t("Review.page.noToken.title"),
              variant: "destructive",
            })
          : ReviewVisitView(h, {
              key: `review-${model.linkId}`,
              props: { linkId: model.linkId, locale: h.props.locale },
            }),
    );
  },
});

export { loadAnew };
