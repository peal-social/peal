import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Component, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bell, ListFilter, PanelRight, Plus, SlidersHorizontal, Sparkles } from "lucide";
import { Slug, WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { t } from "#lib/i18n";
import { icon, PealMark } from "#lib/icons";
import { AppRoute, sectionRoute, WorkspaceSectionSchema } from "#routes";
import { PostsScreen } from "#screens/PostsScreen";
import { AppShell } from "#shell/AppShell";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { sectionSpecById } from "#shell/sections";
import { AccessUI, PostPreviewProvider } from "#sync/domain";
import { WorkspaceDomains } from "#sync/workspace-layers";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { Input } from "#ui/input";
import { Kbd } from "#ui/kbd";

const PersonKeyCodec = Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.Boolean]));
const WorkspaceKeyCodec = Schema.fromJsonString(
  Schema.Tuple([Schema.String, Schema.String, Schema.Boolean]),
);

const decodePersonKey = Schema.decodeSync(PersonKeyCodec);
const encodePersonKey = Schema.encodeSync(PersonKeyCodec);
const decodeWorkspaceKey = Schema.decodeSync(WorkspaceKeyCodec);
const encodeWorkspaceKey = Schema.encodeSync(WorkspaceKeyCodec);

const slugifyWorkspaceName = (name: string): string =>
  name
    .toLowerCase()
    .trim()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 48);

const NewWorkspaceIdCommand = Command.make("peal/workspace/NewId", {}, () =>
  Effect.sync(() => WorkspaceId.make(SecureRandom.uuidV4Unsafe())),
);

const InvalidateWorkspacesCommand = Command.make("peal/workspace/InvalidateList", {}, () =>
  AccessUI.Workspaces.invalidate(),
);

const isUnauthorizedQueryCause = <E>(cause: Cause.Cause<E>): boolean => {
  const err = Cause.findErrorOption(cause);
  if (Option.isNone(err)) {
    return false;
  }
  const value: unknown = err.value;
  if (typeof value !== "object" || value === null || !("_tag" in value)) {
    return false;
  }
  const tagged = value as { readonly _tag: unknown; readonly error?: { readonly _tag?: unknown } };
  return tagged._tag === "Denied" && tagged.error?._tag === "Unauthorized";
};

const CreateWorkspaceCardModel = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  slugEdited: Schema.Boolean,
  submitting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});

const CreateWorkspaceCardMsg = UiSchema.TaggedEnum({
  NameChanged: { value: Schema.String },
  SlugChanged: { value: Schema.String },
  Submitted: {},
  PreparedId: { workspaceId: WorkspaceId, name: Schema.String, slug: Slug },
  Succeeded: { slug: Slug },
  Failed: { message: Schema.String, unauthorized: Schema.Boolean },
});

const CreateWorkspaceCard = Html.component({
  name: "CreateWorkspaceCard",
  restore: false,
  model: CreateWorkspaceCardModel,
  message: CreateWorkspaceCardMsg,
}).make({
  init: () => ({
    name: "",
    slug: "",
    slugEdited: false,
    submitting: false,
    error: null,
  }),
  update: {
    NameChanged: ($, { value }) =>
      $.evolve({
        name: value,
        slug: $.model.slugEdited ? $.model.slug : slugifyWorkspaceName(value),
        error: null,
      }),
    SlugChanged: ($, { value }) =>
      $.evolve({
        slug: value.toLowerCase(),
        slugEdited: true,
        error: null,
      }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }
      const nameDecoded = Schema.decodeOption(WorkspaceName)($.model.name);
      const slugDecoded = Schema.decodeOption(Slug)($.model.slug.trim());
      if (Option.isNone(nameDecoded) || Option.isNone(slugDecoded)) {
        return $.evolve({ error: t("workspace.invalidInput") });
      }
      const name = nameDecoded.value;
      const slug = slugDecoded.value;
      return $.evolve({ submitting: true, error: null }).run(
        NewWorkspaceIdCommand.make({}).pipe(
          Command.map((workspaceId) =>
            CreateWorkspaceCardMsg.PreparedId({ workspaceId, name, slug }),
          ),
        ),
      );
    },
    PreparedId: ($, { workspaceId, name, slug }) =>
      $.run(
        AccessUI.CreateWorkspace.make({
          input: { workspaceId, name, slug },
        }).pipe(
          Command.match({
            onSuccess: () => CreateWorkspaceCardMsg.Succeeded({ slug }),
            onFailure: (failure) => {
              if (failure._tag === "Denied" && failure.error._tag === "Unauthorized") {
                return CreateWorkspaceCardMsg.Failed({
                  message: t("workspace.createFailed"),
                  unauthorized: true,
                });
              }
              if (failure._tag === "Rejected" && failure.rejection._tag === "SlugTaken") {
                return CreateWorkspaceCardMsg.Failed({
                  message: t("workspace.slugTaken"),
                  unauthorized: false,
                });
              }
              if (failure._tag === "Rejected" && failure.rejection._tag === "NotSignedIn") {
                return CreateWorkspaceCardMsg.Failed({
                  message: t("workspace.createFailed"),
                  unauthorized: true,
                });
              }
              return CreateWorkspaceCardMsg.Failed({
                message: t("workspace.createFailed"),
                unauthorized: false,
              });
            },
          }),
        ),
      ),
    Succeeded: ($, { slug }) =>
      $.evolve({ submitting: false, error: null })
        .send(AuthProvider, AuthMessage.RememberWorkspaceSlug({ workspaceSlug: slug }))
        .run(Router.replace(AppRoute, sectionRoute(slug, "posts")).pipe(Command.asNoop)),
    Failed: ($, { message, unauthorized }) => {
      const base = $.evolve({ submitting: false, error: message });
      return unauthorized ? base.send(AuthProvider, AuthMessage.SignOutRequested()) : base;
    },
  },
  view: (h, model) =>
    h.main
      .id("main-content")
      .attrs({ tabindex: "-1" })
      .class(
        "flex min-h-dvh w-full overflow-y-auto bg-chrome px-4 py-8 text-ink-primary outline-none",
      )
      .children(
        h.div
          .class(
            "m-auto w-full max-w-[380px] rounded-canvas border-[0.5px] border-hairline " +
              "bg-canvas p-6 shadow-canvas",
          )
          .children(
            h.div
              .class("mb-5 flex flex-col gap-1.5")
              .children(
                PealMark(h, { class: "mb-1 size-7" }),
                h.h1
                  .class("m-0 text-base font-medium tracking-[-0.01em] text-ink-primary")
                  .children(t("workspace.onboardingTitle")),
                h.p
                  .class("m-0 text-[13px] leading-normal text-ink-tertiary")
                  .children(t("workspace.onboardingDescription")),
              ),
            h.form
              .attrs({ novalidate: "" })
              .class("flex flex-col gap-3")
              .on("submit", CreateWorkspaceCardMsg.Submitted(), { preventDefault: true })
              .children(
                h.div
                  .key("workspace-name-field")
                  .class("flex flex-col gap-1")
                  .children(
                    h.label
                      .attrs({ for: "workspace-name" })
                      .class("text-xs font-medium text-ink-secondary")
                      .children(t("workspace.nameLabel")),
                    Input(h, {
                      element: h.input.attrs({
                        id: "workspace-name",
                        type: "text",
                        placeholder: t("workspace.namePlaceholder"),
                        "aria-invalid": model.error !== null ? "true" : undefined,
                        "aria-describedby":
                          model.error !== null ? "workspace-form-error" : undefined,
                      }),
                      props: {
                        value: model.name,
                        disabled: model.submitting,
                      },
                      onUpdate: ({ value }) => CreateWorkspaceCardMsg.NameChanged({ value }),
                    }),
                  ),
                h.div
                  .key("workspace-slug-field")
                  .class("flex flex-col gap-1")
                  .children(
                    h.label
                      .attrs({ for: "workspace-slug" })
                      .class("text-xs font-medium text-ink-secondary")
                      .children(t("workspace.slugLabel")),
                    Input(h, {
                      element: h.input.attrs({
                        id: "workspace-slug",
                        type: "text",
                        placeholder: t("workspace.slugPlaceholder"),
                        "aria-invalid": model.error !== null ? "true" : undefined,
                        "aria-describedby":
                          model.error !== null ? "workspace-form-error" : undefined,
                      }),
                      props: {
                        value: model.slug,
                        disabled: model.submitting,
                      },
                      onUpdate: ({ value }) => CreateWorkspaceCardMsg.SlugChanged({ value }),
                    }),
                  ),
                h.div
                  .id("workspace-form-error")
                  .attrs({ role: "alert", "aria-live": "assertive" })
                  .class(
                    model.error === null
                      ? "sr-only"
                      : "rounded-control bg-danger-soft px-3 py-2 text-xs text-danger-text",
                  )
                  .children(model.error ?? ""),
                Button(h, {
                  variant: "default",
                  size: "lg",
                  class: "mt-1 w-full",
                  loading: model.submitting,
                  props: { type: "submit" },
                }).children(t("workspace.createButton")),
              ),
          ),
      ),
});

const PlaceholderProps = Schema.Struct({
  section: WorkspaceSectionSchema,
  workspace: Schema.String,
});

const PlaceholderMessage = UiSchema.TaggedEnum({
  OpenedPalette: {},
});

/**
 * Clean inset workspace placeholder for secondary sections (Inbox, Channels,
 * Calendar, Media, Analytics, Agent, Settings) until Step 8 wires each live screen.
 */
const WorkspacePlaceholderScreen = Html.component({
  name: "WorkspacePlaceholderScreen",
  props: PlaceholderProps,
  model: Schema.Null,
  message: PlaceholderMessage,
}).make({
  init: () => null,
  update: {
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  view: (h) => {
    const title = t(sectionSpecById[h.props.section].labelKey);
    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      h.header.class("flex shrink-0 flex-col bg-canvas").children(
        h.div
          .class("flex h-[44px] items-center justify-between border-b-[0.5px] border-hairline px-2")
          .children(
            h.div
              .class("flex items-center gap-1.5")
              .children(
                SidebarDrawerTrigger(h, { key: "sidebar-trigger" }),
                h.h1.class("m-0 pl-1 text-[13px] font-medium text-ink-primary").children(title),
              ),
            h.div.class("flex items-center gap-1").children(
              Button(h, { variant: "pill-ghost", size: "icon-pill" })
                .attr("aria-label", t("nav.notifications"))
                .children(icon(h, Bell)),
              Button(h, {
                variant: "pill-ghost",
                size: "pill",
                onPress: PlaceholderMessage.OpenedPalette(),
              }).children(
                icon(h, Plus),
                h.span.class("sr-only desktop:not-sr-only").children(t("posts.new")),
              ),
            ),
          ),
        h.div.class("flex h-[43.5px] items-center justify-between gap-2 px-2").children(
          h.div
            .class("flex items-center gap-1")
            .children(
              Button(h, { variant: "pill-active", size: "pill" })
                .attr("aria-pressed", "true")
                .children(t("common.all")),
            ),
          h.div.class("flex items-center gap-1.5").children(
            Button(h, { variant: "pill", size: "icon-pill" })
              .attr("aria-label", t("common.filter"))
              .children(icon(h, ListFilter)),
            Button(h, { variant: "pill", size: "icon-pill" })
              .attr("aria-label", t("common.display"))
              .children(icon(h, SlidersHorizontal)),
            Button(h, { variant: "pill", size: "icon-pill" })
              .attr("aria-label", t("common.inspector"))
              .children(icon(h, PanelRight)),
            Button(h, {
              variant: "pill",
              size: "pill",
              onPress: PlaceholderMessage.OpenedPalette(),
            }).children(icon(h, Sparkles), t("nav.agent")),
          ),
        ),
      ),
      h.div.class("flex flex-1 flex-col overflow-y-auto pb-24 tablet:pb-8").children(
        h.div
          .class(
            "mx-2 flex h-9 items-center justify-between rounded-control bg-surface-subtle px-3",
          )
          .children(
            h.span.class("text-[13px] font-medium text-ink-primary").children(title),
            h.div
              .class("flex items-center gap-1")
              .children(Kbd(h).children("⌘"), Kbd(h).children("K")),
          ),
        Empty(h, {
          illustration: EmptyPostsIllustration(h),
          title: `${title} workspace ready`,
          description: `/${h.props.workspace}/${h.props.section}`,
        }),
      ),
    );
  },
});

const WorkspaceSummarySchema = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
});

const WorkspaceShellViewProps = Schema.Struct({
  userId: Schema.String,
  workspaceId: WorkspaceId,
  impersonated: Schema.Boolean,
  workspaceSlug: Schema.String,
  workspaces: Schema.Array(WorkspaceSummarySchema),
  activeSection: WorkspaceSectionSchema,
  postsView: Schema.optionalKey(Schema.String),
  postsFilter: Schema.optionalKey(Schema.String),
});

const WorkspaceShellViewMsg = UiSchema.TaggedEnum({
  PostsWorkspaceRevoked: {},
});

const WorkspaceShellViewEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: {},
});

const WorkspaceShellViewInner = Html.component({
  name: "WorkspaceShellView",
  restore: false,
  props: WorkspaceShellViewProps,
  model: Schema.Null,
  message: WorkspaceShellViewMsg,
  events: WorkspaceShellViewEvents,
}).make({
  init: () => null,
  update: {
    PostsWorkspaceRevoked: ($) => $.emit(WorkspaceShellViewEvents.WorkspaceRevoked()),
  },
  view: (h) =>
    ShellUiProvider(h, {
      key: "shell-ui-provider",
      view: () =>
        PostPreviewProvider(h, {
          key: "post-preview-provider",
          view: () =>
            AppShell(h, {
              key: "app-shell",
              props: {
                workspace: h.props.workspaceSlug,
                activeSection: h.props.activeSection,
                unreadInbox: false,
                workspaces: h.props.workspaces,
              },
              slots: {
                main:
                  h.props.activeSection === "posts"
                    ? PostsScreen(h, {
                        key: `screen-${h.props.workspaceId}-posts`,
                        props: {
                          workspace: h.props.workspaceSlug,
                          workspaceId: h.props.workspaceId,
                          userId: h.props.userId,
                          ...(h.props.postsView === undefined
                            ? {}
                            : { initialView: h.props.postsView }),
                          ...(h.props.postsFilter === undefined
                            ? {}
                            : { initialFilter: h.props.postsFilter }),
                        },
                        onEmit: {
                          WorkspaceRevoked: () => WorkspaceShellViewMsg.PostsWorkspaceRevoked(),
                        },
                      })
                    : WorkspacePlaceholderScreen(h, {
                        key: `screen-${h.props.workspaceId}-${h.props.activeSection}`,
                        props: {
                          workspace: h.props.workspaceSlug,
                          section: h.props.activeSection,
                        },
                      }),
              },
            }),
        }),
    }),
});

/**
 * Dynamically keyed workspace service boundary: switching `[userId, workspaceId, impersonated]`
 * disposes the old `Query.layer()` and mounts an isolated fresh domain + IDB persistence layer.
 */
const WorkspaceBoundary = Component.provide(WorkspaceShellViewInner, {
  key: (props) => encodeWorkspaceKey([props.userId, props.workspaceId, props.impersonated]),
  layer: (rawKey) => {
    const [userId, workspaceId, impersonated] = decodeWorkspaceKey(rawKey);
    return Layer.unwrap(
      WorkspaceDomains.useSync((domains) =>
        domains.makeWorkspaceLayer({ userId, workspaceId, impersonated }),
      ),
    );
  },
});

const WorkspaceResolverProps = Schema.Struct({
  userId: Schema.String,
  impersonated: Schema.Boolean,
  routeSlug: Schema.String,
  activeSection: WorkspaceSectionSchema,
  postsView: Schema.optionalKey(Schema.String),
  postsFilter: Schema.optionalKey(Schema.String),
});

const WorkspaceResolverModel = Schema.Struct({
  rememberedSlug: Schema.NullOr(Schema.String),
  redirectedFromSlug: Schema.NullOr(Schema.String),
  unauthorizedHandled: Schema.Boolean,
});

const WorkspaceResolverMsg = UiSchema.TaggedEnum({
  WorkspacesUpdated: {
    unauthorized: Schema.Boolean,
    waiting: Schema.Boolean,
    slugs: Schema.Array(Schema.String),
  },
  RetryRequested: {},
  WorkspaceRevoked: {},
});

const WorkspaceResolverInner = Html.component({
  name: "WorkspaceResolver",
  restore: false,
  props: WorkspaceResolverProps,
  model: WorkspaceResolverModel,
  message: WorkspaceResolverMsg,
  queries: {
    workspaces: {
      query: AccessUI.Workspaces,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result) && isUnauthorizedQueryCause(result.cause)) {
          return WorkspaceResolverMsg.WorkspacesUpdated({
            unauthorized: true,
            waiting: false,
            slugs: [],
          });
        }
        const value = Option.getOrUndefined(AsyncResult.value(result));
        if (value === undefined) {
          return undefined;
        }
        return WorkspaceResolverMsg.WorkspacesUpdated({
          unauthorized: false,
          waiting: result.waiting,
          slugs: value.workspaces.map((ws) => ws.slug),
        });
      },
    },
  },
}).make({
  init: () => ({
    rememberedSlug: null,
    redirectedFromSlug: null,
    unauthorizedHandled: false,
  }),
  update: {
    WorkspacesUpdated: ($, { unauthorized, waiting, slugs }) => {
      if (unauthorized) {
        if ($.model.unauthorizedHandled) {
          return $.model;
        }
        return $.evolve({ unauthorizedHandled: true }).send(
          AuthProvider,
          AuthMessage.SignOutRequested(),
        );
      }
      const matchedSlug = slugs.includes($.props.routeSlug) ? $.props.routeSlug : null;
      const fallbackSlug = slugs[0] ?? null;
      if (matchedSlug !== null) {
        if ($.model.rememberedSlug === matchedSlug) {
          return $.model;
        }
        return $.evolve({ rememberedSlug: matchedSlug, redirectedFromSlug: null }).send(
          AuthProvider,
          AuthMessage.RememberWorkspaceSlug({ workspaceSlug: matchedSlug }),
        );
      }
      if (
        !waiting &&
        fallbackSlug !== null &&
        fallbackSlug !== $.props.routeSlug &&
        $.model.redirectedFromSlug !== $.props.routeSlug
      ) {
        return $.evolve({ redirectedFromSlug: $.props.routeSlug }).run(
          Router.replace(AppRoute, sectionRoute(fallbackSlug, $.props.activeSection)).pipe(
            Command.asNoop,
          ),
        );
      }
      return $.model;
    },
    RetryRequested: ($) => $.run(InvalidateWorkspacesCommand.make({}).pipe(Command.asNoop)),
    WorkspaceRevoked: ($) =>
      $.evolve({ redirectedFromSlug: null }).run(
        InvalidateWorkspacesCommand.make({}).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const workspacesRes = h.queries.workspaces;
    const data = Option.getOrUndefined(AsyncResult.value(workspacesRes));

    if (data === undefined) {
      if (AsyncResult.isFailure(workspacesRes)) {
        return h.main
          .id("main-content")
          .attrs({ tabindex: "-1" })
          .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
          .children(
            h.div
              .class(
                "w-full max-w-sm rounded-canvas border-[0.5px] border-hairline bg-canvas p-6 shadow-canvas",
              )
              .children(
                h.h1
                  .class("m-0 text-base font-medium text-ink-primary")
                  .children(t("workspace.offlineTitle")),
                h.p
                  .class("mt-1.5 text-[13px] text-ink-tertiary")
                  .children(t("workspace.offlineDescription")),
                Button(h, {
                  variant: "default",
                  size: "sm",
                  class: "mt-4",
                  onPress: WorkspaceResolverMsg.RetryRequested(),
                }).children(t("workspace.retry")),
              ),
          );
      }
      return h.main
        .id("main-content")
        .attrs({ tabindex: "-1" })
        .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
        .children(
          h.p
            .attrs({ role: "status", "aria-live": "polite" })
            .class("m-0 text-xs text-ink-tertiary")
            .children(t("workspace.loading")),
        );
    }

    const list = data.workspaces;
    if (list.length === 0) {
      return CreateWorkspaceCard(h, { key: "create-workspace-card" });
    }

    const matched = list.find((ws) => ws.slug === h.props.routeSlug) ?? list[0]!;
    const summaries = list.map((ws) => ({ slug: ws.slug, name: ws.name }));

    return WorkspaceBoundary(h, {
      key: "workspace-boundary",
      props: {
        userId: h.props.userId,
        workspaceId: matched.workspaceId,
        impersonated: h.props.impersonated,
        workspaceSlug: matched.slug,
        workspaces: summaries,
        activeSection: h.props.activeSection,
        ...(h.props.postsView === undefined ? {} : { postsView: h.props.postsView }),
        ...(h.props.postsFilter === undefined ? {} : { postsFilter: h.props.postsFilter }),
      },
      onEmit: {
        WorkspaceRevoked: () => WorkspaceResolverMsg.WorkspaceRevoked(),
      },
    });
  },
});

const PersonBoundary = Component.provide(WorkspaceResolverInner, {
  key: (props) => encodePersonKey([props.userId, props.impersonated]),
  layer: (rawKey) => {
    const [userId, impersonated] = decodePersonKey(rawKey);
    return Layer.unwrap(
      WorkspaceDomains.useSync((domains) => domains.makeAccessLayer({ userId, impersonated })),
    );
  },
});

const SignedOutRedirect = Html.component({
  name: "SignedOutRedirect",
  restore: false,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: ($) => $.set(null).run(Router.replace(AppRoute, AppRoute.Login({})).pipe(Command.asNoop)),
  update: ($) => $.model,
  view: (h) =>
    h.main
      .id("main-content")
      .attrs({ tabindex: "-1" })
      .class("flex h-dvh w-full bg-chrome outline-none"),
});

const WorkspaceGateProps = Schema.Struct({
  routeSlug: Schema.String,
  activeSection: WorkspaceSectionSchema,
  postsView: Schema.optionalKey(Schema.String),
  postsFilter: Schema.optionalKey(Schema.String),
});

const WorkspaceGateMsg = UiSchema.TaggedEnum({
  RetryAuth: {},
});

/**
 * Auth-gated workspace entry:
 * - Redirects signed-out visitors to `/login` via `Router.replace`.
 * - Displays a calm retry card when initial session verification is offline
 *   with no cached hint.
 * - Mounts isolated `PersonBoundary` (`[userId, impersonated]`) and
 *   `WorkspaceBoundary` (`[userId, workspaceId, impersonated]`) service trees.
 */
export const WorkspaceGate = Html.component({
  name: "WorkspaceGate",
  restore: false,
  props: WorkspaceGateProps,
  model: Schema.Null,
  message: WorkspaceGateMsg,
  reads: {
    auth: AuthProvider,
  },
}).make({
  init: () => null,
  update: {
    RetryAuth: ($) => $.send(AuthProvider, AuthMessage.RefreshRequested()),
  },
  view: (h) => {
    const auth = h.reads.auth;

    if (auth.status === "signed-out") {
      return SignedOutRedirect(h, { key: "signed-out-redirect" });
    }

    if (auth.status === "checking" || auth.user === null) {
      if (auth.offline) {
        return h.main
          .id("main-content")
          .attrs({ tabindex: "-1" })
          .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
          .children(
            h.div
              .class(
                "w-full max-w-sm rounded-canvas border-[0.5px] border-hairline bg-canvas p-6 shadow-canvas",
              )
              .children(
                h.h1
                  .class("m-0 text-base font-medium text-ink-primary")
                  .children(t("workspace.offlineTitle")),
                h.p
                  .class("mt-1.5 text-[13px] text-ink-tertiary")
                  .children(t("workspace.offlineDescription")),
                Button(h, {
                  variant: "default",
                  size: "sm",
                  class: "mt-4",
                  onPress: WorkspaceGateMsg.RetryAuth(),
                }).children(t("workspace.retry")),
              ),
          );
      }
      return h.main
        .id("main-content")
        .attrs({ tabindex: "-1" })
        .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
        .children(
          h.p
            .attrs({ role: "status", "aria-live": "polite" })
            .class("m-0 text-xs text-ink-tertiary")
            .children(t("workspace.loading")),
        );
    }

    return PersonBoundary(h, {
      key: "person-boundary",
      props: {
        userId: auth.user.id,
        impersonated: auth.user.impersonatedBy !== null,
        routeSlug: h.props.routeSlug,
        activeSection: h.props.activeSection,
        ...(h.props.postsView === undefined ? {} : { postsView: h.props.postsView }),
        ...(h.props.postsFilter === undefined ? {} : { postsFilter: h.props.postsFilter }),
      },
    });
  },
});
