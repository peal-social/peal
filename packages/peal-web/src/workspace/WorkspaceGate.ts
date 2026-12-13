import type * as Cause from "effect/Cause";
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
import { PurgeWorkspaceCacheCommand } from "#auth/commands";
import { t } from "#lib/i18n";
import { icon, PealMark } from "#lib/icons";
import { AppRoute, sectionRoute, WorkspaceSectionSchema } from "#routes";
import { CalendarScreen } from "#screens/CalendarScreen";
import { ChannelsScreen } from "#screens/ChannelsScreen";
import { InboxScreen } from "#screens/InboxScreen";
import { PostsScreen } from "#screens/PostsScreen";
import { AppShell } from "#shell/AppShell";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import {
  ComposeUiMessage,
  ComposeUiProvider,
  ShellUiMessage,
  ShellUiProvider,
  WorkspaceSummarySchema,
} from "#shell/providers";
import { sectionSpecById } from "#shell/sections";
import {
  AccessUI,
  ChannelPreviewProvider,
  InboxUnreadProvider,
  PostPreviewProvider,
} from "#sync/domain";
import { extractQueryDenialTag, isRejectionQueryCause } from "#sync/refusals";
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

const isUnauthorizedQueryCause = <E>(cause: Cause.Cause<E>): boolean =>
  extractQueryDenialTag(cause) === "Unauthorized" || isRejectionQueryCause(cause, "NotSignedIn");

const renderLoadingView = <Msg>(h: Html.H<Msg>) =>
  h.main
    .id("main-content")
    .attrs({ tabindex: "-1" })
    .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
    .children(
      h.p
        .attrs({ role: "status", "aria-live": "polite" })
        .class("m-0 text-xs text-ink-tertiary")
        .children(t("workspace.loading")),
    );

const renderOfflineCard = <Msg>(
  h: Html.H<Msg>,
  options: { readonly onRetry: Msg; readonly onSignOut?: Msg | undefined },
) =>
  h.main
    .id("main-content")
    .attrs({ tabindex: "-1" })
    .class("flex h-dvh w-full overflow-y-auto bg-chrome p-6 outline-none")
    .children(
      h.div
        .class(
          "m-auto w-full max-w-sm rounded-canvas border-[0.5px] border-hairline bg-canvas p-6 shadow-canvas",
        )
        .children(
          h.h1
            .class("m-0 text-base font-medium text-ink-primary")
            .children(t("workspace.offlineTitle")),
          h.p
            .class("mt-1.5 text-[13px] text-ink-tertiary")
            .children(t("workspace.offlineDescription")),
          h.div.class("mt-4 flex flex-wrap items-center gap-2").children(
            Button(h, {
              variant: "default",
              size: "sm",
              onPress: options.onRetry,
            }).children(t("workspace.retry")),
            options.onSignOut === undefined
              ? undefined
              : Button(h, {
                  variant: "ghost",
                  size: "sm",
                  onPress: options.onSignOut,
                }).children(t("auth.signOut")),
          ),
        ),
    );

const CreateWorkspaceErrorFieldSchema = Schema.Literals(["name", "slug", "general"]);

const CreateWorkspaceCardModel = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  slugEdited: Schema.Boolean,
  submitting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  errorField: Schema.NullOr(CreateWorkspaceErrorFieldSchema),
});

const CreateWorkspaceCardMsg = UiSchema.TaggedEnum({
  NameChanged: { value: Schema.String },
  SlugChanged: { value: Schema.String },
  Submitted: {},
  PreparedId: { workspaceId: WorkspaceId, name: Schema.String, slug: Slug },
  Succeeded: { slug: Slug },
  Failed: {
    message: Schema.String,
    field: CreateWorkspaceErrorFieldSchema,
    unauthorized: Schema.Boolean,
  },
  SignedOut: {},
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
    errorField: null,
  }),
  update: {
    NameChanged: ($, { value }) =>
      $.evolve({
        name: value,
        slug: $.model.slugEdited ? $.model.slug : slugifyWorkspaceName(value),
        error: null,
        errorField: null,
      }),
    SlugChanged: ($, { value }) =>
      $.evolve({
        slug: value.toLowerCase(),
        slugEdited: true,
        error: null,
        errorField: null,
      }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }
      const nameDecoded = Schema.decodeOption(WorkspaceName)($.model.name);
      const slugDecoded = Schema.decodeOption(Slug)($.model.slug.trim());
      if (Option.isNone(nameDecoded)) {
        return $.evolve({ error: t("workspace.invalidInput"), errorField: "name" });
      }
      if (Option.isNone(slugDecoded)) {
        return $.evolve({ error: t("workspace.invalidInput"), errorField: "slug" });
      }
      const name = nameDecoded.value;
      const slug = slugDecoded.value;
      return $.evolve({ submitting: true, error: null, errorField: null }).run(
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
                  field: "general",
                  unauthorized: true,
                });
              }
              if (failure._tag === "Rejected" && failure.rejection._tag === "SlugTaken") {
                return CreateWorkspaceCardMsg.Failed({
                  message: t("workspace.slugTaken"),
                  field: "slug",
                  unauthorized: false,
                });
              }
              if (failure._tag === "Rejected" && failure.rejection._tag === "NotSignedIn") {
                return CreateWorkspaceCardMsg.Failed({
                  message: t("workspace.createFailed"),
                  field: "general",
                  unauthorized: true,
                });
              }
              return CreateWorkspaceCardMsg.Failed({
                message: t("workspace.createFailed"),
                field: "general",
                unauthorized: false,
              });
            },
          }),
        ),
      ),
    // Keep `submitting: true` while `AccessUI.Workspaces` refetches and unmounts this card.
    Succeeded: ($, { slug }) =>
      $.evolve({ error: null, errorField: null })
        .send(AuthProvider, AuthMessage.RememberWorkspaceSlug({ workspaceSlug: slug }))
        .run(Router.replace(AppRoute, sectionRoute(slug, "posts")).pipe(Command.asNoop)),
    Failed: ($, { message, field, unauthorized }) => {
      const base = $.evolve({ submitting: false, error: message, errorField: field });
      return unauthorized ? base.send(AuthProvider, AuthMessage.SignOutRequested()) : base;
    },
    SignedOut: ($) => $.send(AuthProvider, AuthMessage.SignOutRequested()),
  },
  view: (h, model) => {
    const nameInvalid =
      model.error !== null && (model.errorField === "name" || model.errorField === "general");
    const slugInvalid =
      model.error !== null && (model.errorField === "slug" || model.errorField === "general");
    return h.main
      .id("main-content")
      .attrs({ tabindex: "-1" })
      .class("flex h-dvh w-full overflow-y-auto bg-chrome px-4 py-8 text-ink-primary outline-none")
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
                        required: "",
                        autofocus: "",
                        "aria-required": "true",
                        placeholder: t("workspace.namePlaceholder"),
                        "aria-invalid": nameInvalid ? "true" : undefined,
                        "aria-describedby": nameInvalid ? "workspace-form-error" : undefined,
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
                        required: "",
                        "aria-required": "true",
                        placeholder: t("workspace.slugPlaceholder"),
                        "aria-invalid": slugInvalid ? "true" : undefined,
                        "aria-describedby": slugInvalid ? "workspace-form-error" : undefined,
                      }),
                      props: {
                        value: model.slug,
                        disabled: model.submitting,
                      },
                      onUpdate: ({ value }) => CreateWorkspaceCardMsg.SlugChanged({ value }),
                    }),
                  ),
                h.div
                  .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
                  .class(model.error === null ? "sr-only" : undefined)
                  .children(
                    model.error === null
                      ? undefined
                      : h.div
                          .id("workspace-form-error")
                          .attrs({ role: "alert" })
                          .class(
                            "rounded-control bg-danger-soft px-3 py-2 text-xs break-words text-danger-text",
                          )
                          .children(model.error),
                  ),
                Button(h, {
                  variant: "default",
                  size: "lg",
                  class: "mt-1 w-full",
                  loading: model.submitting,
                  props: { type: "submit" },
                }).children(t("workspace.createButton")),
              ),
            h.div.class("mt-4 flex justify-center").children(
              Button(h, {
                variant: "ghost",
                size: "sm",
                props: { disabled: model.submitting },
                onPress: CreateWorkspaceCardMsg.SignedOut(),
              }).children(t("auth.signOut")),
            ),
          ),
      );
  },
});

const PlaceholderProps = Schema.Struct({
  section: WorkspaceSectionSchema,
  workspace: Schema.String,
});

const PlaceholderMessage = UiSchema.TaggedEnum({
  OpenedPalette: {},
  RequestedCompose: {},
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
  reads: {
    compose: { owner: ComposeUiProvider, optional: true },
  },
}).make({
  init: () => null,
  update: {
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    RequestedCompose: ($) =>
      $.send(ComposeUiProvider, ComposeUiMessage.RequestCompose()).run(
        Router.push(AppRoute, sectionRoute($.props.workspace, "posts")).pipe(Command.asNoop),
      ),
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
                onPress: PlaceholderMessage.RequestedCompose(),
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
      h.div
        .class(
          "flex flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-8",
        )
        .children(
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
            title: t("workspace.placeholderTitle", { section: title }),
            description: `/${h.props.workspace}/${h.props.section}`,
          }),
        ),
    );
  },
});

const WorkspaceShellViewProps = Schema.Struct({
  userId: Schema.String,
  workspaceId: WorkspaceId,
  impersonated: Schema.Boolean,
  workspaceSlug: Schema.String,
  workspaces: Schema.Array(WorkspaceSummarySchema),
  activeSection: WorkspaceSectionSchema,
  sectionView: Schema.optionalKey(Schema.String),
  sectionDate: Schema.optionalKey(Schema.String),
  sectionFilter: Schema.optionalKey(Schema.String),
});

const WorkspaceShellViewMsg = UiSchema.TaggedEnum({
  ScreenWorkspaceRevoked: { workspaceId: WorkspaceId },
});

const WorkspaceShellViewEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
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
    ScreenWorkspaceRevoked: ($, { workspaceId }) =>
      $.emit(WorkspaceShellViewEvents.WorkspaceRevoked({ workspaceId })),
  },
  view: (h) =>
    ShellUiProvider(h, {
      key: "shell-ui-provider",
      view: () =>
        ComposeUiProvider(h, {
          key: "compose-ui-provider",
          view: () =>
            PostPreviewProvider(h, {
              key: `post-preview-provider-${h.props.workspaceId}`,
              view: () =>
                ChannelPreviewProvider(h, {
                  key: `channel-preview-provider-${h.props.workspaceId}`,
                  view: () =>
                    InboxUnreadProvider(h, {
                      key: `inbox-unread-provider-${h.props.workspaceId}`,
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
                                      ...(h.props.sectionView === undefined
                                        ? {}
                                        : { initialView: h.props.sectionView }),
                                      ...(h.props.sectionFilter === undefined
                                        ? {}
                                        : { initialFilter: h.props.sectionFilter }),
                                    },
                                    onEmit: {
                                      WorkspaceRevoked: ({ workspaceId }) =>
                                        WorkspaceShellViewMsg.ScreenWorkspaceRevoked({
                                          workspaceId,
                                        }),
                                    },
                                  })
                                : h.props.activeSection === "channels"
                                  ? ChannelsScreen(h, {
                                      key: `screen-${h.props.workspaceId}-channels`,
                                      props: {
                                        workspace: h.props.workspaceSlug,
                                        workspaceId: h.props.workspaceId,
                                        ...(h.props.sectionView === undefined
                                          ? {}
                                          : { initialView: h.props.sectionView }),
                                        ...(h.props.sectionFilter === undefined
                                          ? {}
                                          : { initialFilter: h.props.sectionFilter }),
                                      },
                                      onEmit: {
                                        WorkspaceRevoked: ({ workspaceId }) =>
                                          WorkspaceShellViewMsg.ScreenWorkspaceRevoked({
                                            workspaceId,
                                          }),
                                      },
                                    })
                                  : h.props.activeSection === "inbox"
                                    ? InboxScreen(h, {
                                        key: `screen-${h.props.workspaceId}-inbox`,
                                        props: {
                                          workspace: h.props.workspaceSlug,
                                          workspaceId: h.props.workspaceId,
                                          ...(h.props.sectionView === undefined
                                            ? {}
                                            : { initialView: h.props.sectionView }),
                                          ...(h.props.sectionFilter === undefined
                                            ? {}
                                            : { initialFilter: h.props.sectionFilter }),
                                        },
                                        onEmit: {
                                          WorkspaceRevoked: ({ workspaceId }) =>
                                            WorkspaceShellViewMsg.ScreenWorkspaceRevoked({
                                              workspaceId,
                                            }),
                                        },
                                      })
                                    : h.props.activeSection === "calendar"
                                      ? CalendarScreen(h, {
                                          key: `screen-${h.props.workspaceId}-calendar`,
                                          props: {
                                            workspace: h.props.workspaceSlug,
                                            workspaceId: h.props.workspaceId,
                                            ...(h.props.sectionView === undefined
                                              ? {}
                                              : { initialView: h.props.sectionView }),
                                            ...(h.props.sectionDate === undefined
                                              ? {}
                                              : { initialDate: h.props.sectionDate }),
                                            ...(h.props.sectionFilter === undefined
                                              ? {}
                                              : { initialFilter: h.props.sectionFilter }),
                                          },
                                          onEmit: {
                                            WorkspaceRevoked: ({ workspaceId }) =>
                                              WorkspaceShellViewMsg.ScreenWorkspaceRevoked({
                                                workspaceId,
                                              }),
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

const WorkspaceRouteSyncProps = Schema.Struct({
  matchedSlug: Schema.NullOr(Schema.String),
  fallbackSlug: Schema.NullOr(Schema.String),
  routeSlug: Schema.String,
  activeSection: WorkspaceSectionSchema,
  waiting: Schema.Boolean,
});

const WorkspaceRouteSyncEvents = UiSchema.TaggedEnum({
  Remembered: { workspaceSlug: Schema.String },
});

/**
 * Keyed side-effect component reconciling `RememberWorkspaceSlug` and fallback
 * `Router.replace` on every `(routeSlug, matchedSlug, fallbackSlug, waiting)`
 * change—even when `AccessUI.Workspaces` is served fresh from cache without
 * triggering query `onChange`.
 */
const WorkspaceRouteSync = Html.component({
  name: "WorkspaceRouteSync",
  restore: false,
  props: WorkspaceRouteSyncProps,
  model: Schema.Null,
  message: Schema.Never,
  events: WorkspaceRouteSyncEvents,
}).make({
  init: ($) => {
    const { matchedSlug, fallbackSlug, routeSlug, activeSection, waiting } = $.props;
    if (matchedSlug !== null) {
      return $.set(null).emit(WorkspaceRouteSyncEvents.Remembered({ workspaceSlug: matchedSlug }));
    }
    if (!waiting && fallbackSlug !== null && fallbackSlug !== routeSlug) {
      return $.set(null).run(
        Router.replace(AppRoute, sectionRoute(fallbackSlug, activeSection)).pipe(Command.asNoop),
      );
    }
    return null;
  },
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const WorkspaceResolverProps = Schema.Struct({
  userId: Schema.String,
  impersonated: Schema.Boolean,
  routeSlug: Schema.String,
  activeSection: WorkspaceSectionSchema,
  sectionView: Schema.optionalKey(Schema.String),
  sectionDate: Schema.optionalKey(Schema.String),
  sectionFilter: Schema.optionalKey(Schema.String),
});

const WorkspaceResolverModel = Schema.Struct({
  unauthorizedHandled: Schema.Boolean,
});

const WorkspaceResolverMsg = UiSchema.TaggedEnum({
  WorkspacesUnauthorized: {},
  RememberedSlug: { workspaceSlug: Schema.String },
  RetryRequested: {},
  SignOutRequested: {},
  WorkspaceRevoked: { workspaceId: WorkspaceId },
  WorkspaceCachePurged: {},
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
      onChange: (result) =>
        AsyncResult.isFailure(result) && isUnauthorizedQueryCause(result.cause)
          ? WorkspaceResolverMsg.WorkspacesUnauthorized()
          : undefined,
    },
  },
}).make({
  init: () => ({
    unauthorizedHandled: false,
  }),
  update: {
    WorkspacesUnauthorized: ($) =>
      $.model.unauthorizedHandled
        ? $.model
        : $.evolve({ unauthorizedHandled: true }).send(
            AuthProvider,
            AuthMessage.SignOutRequested(),
          ),
    RememberedSlug: ($, { workspaceSlug }) =>
      $.send(AuthProvider, AuthMessage.RememberWorkspaceSlug({ workspaceSlug })),
    RetryRequested: ($) => $.run(InvalidateWorkspacesCommand.make({}).pipe(Command.asNoop)),
    SignOutRequested: ($) => $.send(AuthProvider, AuthMessage.SignOutRequested()),
    // Run the workspace IDB purge above `WorkspaceBoundary` so unmounting the
    // revoked workspace cannot interrupt async IndexedDB deletion, then refetch.
    WorkspaceRevoked: ($, { workspaceId }) =>
      $.run(
        PurgeWorkspaceCacheCommand.make({
          userId: $.props.userId,
          workspaceId,
        }).pipe(Command.map(() => WorkspaceResolverMsg.WorkspaceCachePurged())),
      ),
    WorkspaceCachePurged: ($) => $.run(InvalidateWorkspacesCommand.make({}).pipe(Command.asNoop)),
  },
  view: (h) => {
    const workspacesRes = h.queries.workspaces;
    const data = Option.getOrUndefined(AsyncResult.value(workspacesRes));

    if (data === undefined) {
      return AsyncResult.isFailure(workspacesRes)
        ? renderOfflineCard(h, {
            onRetry: WorkspaceResolverMsg.RetryRequested(),
            onSignOut: WorkspaceResolverMsg.SignOutRequested(),
          })
        : renderLoadingView(h);
    }

    const list = data.workspaces;
    if (list.length === 0) {
      return AsyncResult.isFailure(workspacesRes)
        ? renderOfflineCard(h, {
            onRetry: WorkspaceResolverMsg.RetryRequested(),
            onSignOut: WorkspaceResolverMsg.SignOutRequested(),
          })
        : CreateWorkspaceCard(h, { key: "create-workspace-card" });
    }

    const matched = list.find((ws) => ws.slug === h.props.routeSlug);
    const fallback = list[0];
    const syncKey = `${h.props.routeSlug}|${h.props.activeSection}|${matched?.slug ?? ""}|${fallback?.slug ?? ""}|${workspacesRes.waiting ? "1" : "0"}`;

    const routeSync = WorkspaceRouteSync(h, {
      key: `ws-sync-${syncKey}`,
      props: {
        matchedSlug: matched?.slug ?? null,
        fallbackSlug: fallback?.slug ?? null,
        routeSlug: h.props.routeSlug,
        activeSection: h.props.activeSection,
        waiting: workspacesRes.waiting,
      },
      onEmit: {
        Remembered: ({ workspaceSlug }) => WorkspaceResolverMsg.RememberedSlug({ workspaceSlug }),
      },
    });

    if (matched === undefined) {
      return h.div.class("h-dvh w-full").children(routeSync, renderLoadingView(h));
    }

    const summaries = list.map((ws) => ({ slug: ws.slug, name: ws.name }));

    return h.div.class("h-dvh w-full").children(
      routeSync,
      WorkspaceBoundary(h, {
        key: "workspace-boundary",
        props: {
          userId: h.props.userId,
          workspaceId: matched.workspaceId,
          impersonated: h.props.impersonated,
          workspaceSlug: matched.slug,
          workspaces: summaries,
          activeSection: h.props.activeSection,
          ...(h.props.sectionView === undefined ? {} : { sectionView: h.props.sectionView }),
          ...(h.props.sectionDate === undefined ? {} : { sectionDate: h.props.sectionDate }),
          ...(h.props.sectionFilter === undefined ? {} : { sectionFilter: h.props.sectionFilter }),
        },
        onEmit: {
          WorkspaceRevoked: ({ workspaceId }) =>
            WorkspaceResolverMsg.WorkspaceRevoked({ workspaceId }),
        },
      }),
    );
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
  sectionView: Schema.optionalKey(Schema.String),
  sectionDate: Schema.optionalKey(Schema.String),
  sectionFilter: Schema.optionalKey(Schema.String),
});

const WorkspaceGateMsg = UiSchema.TaggedEnum({
  RetryAuth: {},
});

/**
 * Auth-gated workspace entry:
 * - While `signingOut` is in flight, unmounts `PersonBoundary` immediately and
 *   waits for `AuthProvider.SignedOutCompleted` to navigate after IDB purge and
 *   `/api/auth/sign-out` complete.
 * - Redirects settled signed-out visitors to `/login` via `Router.replace`.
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

    if (auth.signingOut) {
      return h.main
        .id("main-content")
        .attrs({ tabindex: "-1" })
        .class("flex h-dvh w-full bg-chrome outline-none");
    }

    if (auth.status === "signed-out") {
      return SignedOutRedirect(h, { key: "signed-out-redirect" });
    }

    if (auth.status === "checking" || auth.user === null) {
      return auth.offline
        ? renderOfflineCard(h, { onRetry: WorkspaceGateMsg.RetryAuth() })
        : renderLoadingView(h);
    }

    return PersonBoundary(h, {
      key: "person-boundary",
      props: {
        userId: auth.user.id,
        impersonated: auth.user.impersonatedBy !== null,
        routeSlug: h.props.routeSlug,
        activeSection: h.props.activeSection,
        ...(h.props.sectionView === undefined ? {} : { sectionView: h.props.sectionView }),
        ...(h.props.sectionDate === undefined ? {} : { sectionDate: h.props.sectionDate }),
        ...(h.props.sectionFilter === undefined ? {} : { sectionFilter: h.props.sectionFilter }),
      },
    });
  },
});
