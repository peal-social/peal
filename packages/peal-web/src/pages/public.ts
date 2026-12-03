import { Effect, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { inputClasses, labelClasses, uiAlert, uiButton } from "peal-ui/effect/primitives";
import { AccessUI } from "#api/domain-ui.ts";
import { loadAnew } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame, setupFrame } from "#pages/shell.ts";
import { AppRoute, localizePath } from "#routes.ts";
import { createRefusalOf, suggestedSlugOf } from "#workspaces/new-workspace.ts";
import { isWorkspaceSlug } from "#workspaces/workspace-slug.ts";

// ---------------------------------------------------------------------------
// Create Workspace Form (used on `/` when no workspace & `/create`)
// ---------------------------------------------------------------------------

const CreateWsMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ChangedSlug: { value: Schema.String },
  Created: { workspaceId: Schema.String },
  Failed: { message: Schema.String, slug: Schema.String },
  Hydrated: {},
  Submitted: {},
});

const markCreateWsHydratedCmd = Command.make(
  "CreateWorkspace/Hydrated",
  { args: Schema.Struct({}) },
  () => Effect.succeed(CreateWsMsg.Hydrated()),
);

const newWorkspaceId = (): WorkspaceId =>
  WorkspaceId.make(`ws_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`);

const randomSlugTail = (): string => globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 6);

const failureCode = (
  failure:
    | { readonly _tag: "Rejected"; readonly rejection: { readonly _tag: string } }
    | { readonly _tag: "Denied"; readonly error: { readonly _tag: string } }
    | { readonly _tag: "Unknown" },
): string => {
  switch (failure._tag) {
    case "Rejected": {
      return failure.rejection._tag;
    }

    case "Denied": {
      return failure.error._tag;
    }

    case "Unknown": {
      return failure._tag;
    }
  }
};

export const CreateWorkspaceComponent = Html.component({
  message: CreateWsMsg,
  model: Schema.Struct({
    customSlug: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    hydrated: Schema.Boolean,
    name: Schema.String,
    slug: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "CreateWorkspaceComponent",
  props: Schema.Struct({
    autoOpen: Schema.Boolean,
    defaultName: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
  }),
  queries: {
    workspaces: {
      args: ({ props }) => (props.autoOpen ? { input: {} } : undefined),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: ($) =>
    $.set({
      customSlug: false,
      error: null,
      hydrated: false,
      name: $.props.defaultName,
      slug: suggestedSlugOf($.props.defaultName, "ws"),
      submitting: false,
    }).run(markCreateWsHydratedCmd.make({})),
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
    Hydrated: ($) => $.evolve({ hydrated: true }),
    Failed: ($, { message, slug }) => {
      const refusal = createRefusalOf({
        code: message,
        name: $.model.name.trim(),
        spare: randomSlugTail(),
        tried: slug,
        written: $.model.customSlug,
      });

      if (refusal.kind === "retry") {
        const workspaceId = newWorkspaceId();

        return $.evolve({ error: null, slug: refusal.slug, submitting: true }).run(
          AccessUI.CreateWorkspace.make({
            input: { name: $.model.name.trim(), slug: refusal.slug as never, workspaceId },
          }).pipe(
            Command.match({
              onFailure: (failure) =>
                CreateWsMsg.Failed({ message: failureCode(failure), slug: refusal.slug }),
              onSuccess: () => CreateWsMsg.Created({ workspaceId }),
            }),
          ),
        );
      }

      return $.evolve({ error: message, submitting: false });
    },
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
            onFailure: (failure) => CreateWsMsg.Failed({ message: failureCode(failure), slug }),
            onSuccess: () => CreateWsMsg.Created({ workspaceId }),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (h.props.autoOpen) {
      const existing = AsyncResult.match(h.queries.workspaces, {
        onFailure: () => null,
        onInitial: () => "loading" as const,
        onSuccess: ({ value }) => value.workspaces[0]?.workspaceId ?? null,
      });

      if (existing === "loading") {
        return h.div.class("py-6 text-center text-sm text-muted-foreground").children("…");
      }

      if (existing !== null) {
        if (typeof globalThis.window !== "undefined") {
          const target = localizePath(`/${existing}`, h.props.locale);

          if (globalThis.window.location.pathname !== target) {
            globalThis.window.location.replace(target);
          }
        }

        return h.div.class("py-6 text-center text-sm text-muted-foreground").children("…");
      }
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
          h.p.children(
            tr.t("SetupCard.otherWays").replace(/<link>.*<\/link>/u, ""),
            h.a
              .attr("href", localizePath(`/${options.workspaceId}/channels/new`, options.locale))
              .class("font-medium text-brand underline underline-offset-4")
              .children(tr.t("WorkspaceShell.pages.newChannel")),
          ),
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

const ConnectLinkMsg = UiSchema.TaggedEnum({
  ChangedHandle: { value: Schema.String },
  ChangedSecret: { value: Schema.String },
  Connected: { handles: Schema.Array(Schema.String) },
  Failed: { errorKey: Schema.String },
  Loaded: {
    input: Schema.Literals(["instance", "none", "secret"]),
    platform: Schema.String,
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    workspaceName: Schema.String,
  },
  Submitted: {},
});

const fetchConnectLinkHosted = async (effective: string) => {
  const res = await fetch("/api/connect-links/hosted", {
    headers: { "x-connect-link-token": effective },
    method: "GET",
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { readonly _tag?: string } | null;

    if (data?._tag === "LinkUnusable") {
      return { errorKey: "linkCompleted", ok: false as const };
    }

    return { errorKey: "notFound", ok: false as const };
  }

  const data = (await res.json()) as {
    readonly status?: string;
    readonly workspaceName?: string;
    readonly platforms?: readonly string[];
    readonly waiting?: readonly string[];
    readonly connect?: readonly {
      readonly platform?: string;
      readonly signIn?: string;
      readonly server?: boolean;
    }[];
  };

  if (data.status === "revoked" || data.status === "expired" || data.status === "completed") {
    const closedStatus: "completed" | "expired" | "revoked" = data.status;

    return {
      input: "none" as const,
      ok: true as const,
      platform: "bluesky",
      status: closedStatus,
      workspaceName: data.workspaceName ?? "",
    };
  }

  const firstPlatform = data.waiting?.[0] ?? data.platforms?.[0] ?? "bluesky";
  const listed = data.connect?.find((c) => c.platform === firstPlatform);
  const input =
    listed?.signIn === "secret"
      ? ("secret" as const)
      : listed?.server === true
        ? ("instance" as const)
        : ("none" as const);

  return {
    input,
    ok: true as const,
    platform: firstPlatform,
    status: "open" as const,
    workspaceName: data.workspaceName ?? "",
  };
};

const readConnectLinkCmd = Command.make(
  "ConnectLink/Read",
  { args: Schema.Struct({ token: Schema.NullOr(Schema.String) }) },
  ({ token }) =>
    Effect.tryPromise({
      catch: () => "notFound",
      try: async () => {
        const hashToken =
          typeof globalThis.window === "undefined"
            ? ""
            : globalThis.window.location.hash.replace(/^#/u, "").trim();

        const effective = token ?? (hashToken === "" ? null : hashToken);

        if (effective === null) {
          return { errorKey: "notFound", ok: false as const };
        }

        return fetchConnectLinkHosted(effective);
      },
    }).pipe(
      Effect.match({
        onFailure: (errorKey) => ConnectLinkMsg.Failed({ errorKey }),
        onSuccess: (r) =>
          r.ok
            ? ConnectLinkMsg.Loaded({
                input: r.input,
                platform: r.platform,
                status: r.status,
                workspaceName: r.workspaceName,
              })
            : ConnectLinkMsg.Failed({ errorKey: r.errorKey }),
      }),
    ),
);

const postConnectLinkSecret = async (
  effective: string,
  handle: string,
  platform: string,
  secret: string,
) => {
  const res = await fetch("/api/connect-links/secret", {
    body: JSON.stringify({
      identifier: handle.trim() === "" ? undefined : handle.trim(),
      platform,
      secret,
    }),
    headers: {
      "content-type": "application/json",
      "x-connect-link-token": effective,
    },
    method: "POST",
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { readonly _tag?: string } | null;

    if (data?._tag === "LinkUnusable") {
      return { errorKey: "linkCompleted", ok: false as const };
    }

    return { errorKey: "invalidHandle", ok: false as const };
  }

  const data = (await res.json().catch(() => null)) as {
    readonly handles?: readonly string[];
    readonly accounts?: readonly { readonly handle?: string }[];
  } | null;

  const handles = data?.handles ??
    data?.accounts?.map((a) => a.handle ?? handle.trim()).filter((x) => x !== "") ?? [
      handle.trim(),
    ];

  return { handles, ok: true as const };
};

const submitConnectSecretCmd = Command.make(
  "ConnectLink/SubmitSecret",
  {
    args: Schema.Struct({
      handle: Schema.String,
      platform: Schema.String,
      secret: Schema.String,
      token: Schema.NullOr(Schema.String),
    }),
  },
  ({ handle, platform, secret, token }) =>
    Effect.tryPromise({
      catch: () => "unknown",
      try: async () => {
        const hashToken =
          typeof globalThis.window === "undefined"
            ? ""
            : globalThis.window.location.hash.replace(/^#/u, "").trim();

        const effective = token ?? (hashToken === "" ? null : hashToken);

        if (effective === null) {
          return { errorKey: "notFound", ok: false as const };
        }

        return postConnectLinkSecret(effective, handle, platform, secret);
      },
    }).pipe(
      Effect.match({
        onFailure: (errorKey) => ConnectLinkMsg.Failed({ errorKey }),
        onSuccess: (r) =>
          r.ok
            ? ConnectLinkMsg.Connected({ handles: r.handles })
            : ConnectLinkMsg.Failed({ errorKey: r.errorKey }),
      }),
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
    secret: Schema.String,
    status: Schema.Literals(["completed", "expired", "open", "revoked"]),
    submitting: Schema.Boolean,
    workspaceName: Schema.String,
  }),
  name: "ConnectLinkPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    token: Schema.NullOr(Schema.String),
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
      secret: "",
      status: "open",
      submitting: false,
      workspaceName: "",
    }).run(readConnectLinkCmd.make({ token: $.props.token })),
  update: {
    ChangedHandle: ($, { value }) => $.evolve({ errorKey: null, handle: value }),
    ChangedSecret: ($, { value }) => $.evolve({ errorKey: null, secret: value }),
    Connected: ($, { handles }) =>
      $.evolve({ connectedHandles: handles, errorKey: null, submitting: false }),
    Failed: ($, { errorKey }) => $.evolve({ errorKey, loading: false, submitting: false }),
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
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ errorKey: null, submitting: true }).run(
            submitConnectSecretCmd.make({
              handle: $.model.handle,
              platform: $.model.platform,
              secret: $.model.secret,
              token: $.props.token,
            }),
          ),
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
                .value(model.secret)
                .on("input", ({ value }) => ConnectLinkMsg.ChangedSecret({ value })),
            ),
          uiButton(h, {
            className: "w-full",
            disabled:
              model.submitting ||
              (model.input === "secret" &&
                (model.handle.trim() === "" || model.secret.trim() === "")),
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
