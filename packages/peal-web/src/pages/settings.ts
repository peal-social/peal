import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  inputClasses,
  selectClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
  uiSwitch,
} from "peal-ui/effect/primitives";
import {
  AccessUI,
  AuditLogsUI,
  NotificationsUI,
  PublishingUI,
  ShortLinksUI,
  WebhooksUI,
} from "#api/domain-ui.ts";
import { loadAnew } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { authClient } from "#auth/client.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Workspace General Settings (/settings)
// ---------------------------------------------------------------------------

const GeneralSettingsMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedSave: {},
  Done: {},
  Failed: { message: Schema.String },
});

export const GeneralSettingsPage = Html.component({
  message: GeneralSettingsMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    name: Schema.String,
    saving: Schema.Boolean,
  }),
  name: "GeneralSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
    workspaceName: Schema.String,
  }),
}).make({
  init: ($) => ({
    error: null,
    name: $.props.workspaceName,
    saving: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ error: null, name: value }),
    ClickedSave: ($) =>
      $.model.saving
        ? $.model
        : $.evolve({ error: null, saving: true }).run(
            AccessUI.RenameWorkspace.make({
              input: {
                name: $.model.name.trim(),
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (f) => GeneralSettingsMsg.Failed({ message: f._tag }),
                onSuccess: () => GeneralSettingsMsg.Done(),
              }),
            ),
          ),
    Done: ($) => $.evolve({ saving: false }),
    Failed: ($, { message }) => $.evolve({ error: message, saving: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceSettings.general.title") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { htmlFor: "ws-rename", label: tr.t("WorkspaceSettings.general.name") },
            h.div.class("flex items-center gap-2").children(
              h.input
                .attrs({ id: "ws-rename", type: "text" })
                .class(Html.classNames(inputClasses, "w-56"))
                .value(model.name)
                .on("input", ({ value }) => GeneralSettingsMsg.ChangedName({ value })),
              uiButton(h, {
                disabled: model.saving,
                onPress: GeneralSettingsMsg.ClickedSave(),
                size: "sm",
              }).children(tr.t("WorkspaceSettings.general.rename")),
            ),
          ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Workspace Members Settings (/settings/members)
// ---------------------------------------------------------------------------

export const MembersSettingsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "MembersSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    members: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.Members,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.members") },
        AsyncResult.match(h.queries.members, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Auth.errors.UNKNOWN"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-24 w-full"),
          onSuccess: ({ value }) => {
            const list = Option.match(value.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.members).map(([userId, role]) => ({
                  role: String(role),
                  userId,
                })),
            });

            return list.length === 0
              ? uiEmptyState(h, { title: tr.t("WorkspaceSettings.members.description") })
              : uiListFrame(
                  h,
                  ...list.map((m) =>
                    h.div
                      .key(m.userId)
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span.class("font-mono text-xs").children(m.userId),
                        uiBadge(h, m.role, "secondary"),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Audit Log Settings (/settings/audit-log)
// ---------------------------------------------------------------------------

export const AuditLogSettingsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "AuditLogSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    entries: {
      args: () => ({ input: {} as never }),
      query: AuditLogsUI.List,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.auditLog") },
        AsyncResult.match(h.queries.entries, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Auth.errors.UNKNOWN"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-24 w-full"),
          onSuccess: ({ value }) => {
            const items = value.items ?? [];

            return items.length === 0
              ? uiEmptyState(h, { title: tr.t("AuditLog.empty") })
              : uiListFrame(
                  h,
                  ...items.map((entry, idx) =>
                    h.div
                      .key(String(idx))
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span.class("font-medium").children(entry.action),
                        h.span
                          .class("text-xs text-muted-foreground")
                          .children(String(entry.occurredAt)),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Short Links, Tags, Webhooks, Notification Preferences
// ---------------------------------------------------------------------------

export const ShortLinksSettingsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "ShortLinksSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    links: {
      args: ({ props }) => ({
        input: { workspaceId: WorkspaceId.make(props.workspaceId) } as never,
      }),
      query: ShortLinksUI.List,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.shortLinks") },
        AsyncResult.match(h.queries.links, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Auth.errors.UNKNOWN"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-20 w-full"),
          onSuccess: ({ value }) => {
            const items = value.items ?? [];

            return items.length === 0
              ? uiEmptyState(h, { title: tr.t("ShortLinks.post.empty") })
              : uiListFrame(
                  h,
                  ...items.map((link) =>
                    h.div
                      .key(link.code)
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span.class("font-mono text-xs").children(link.code),
                        h.span
                          .class("truncate text-xs text-muted-foreground")
                          .children(link.destination),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

export const WebhooksSettingsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "WebhooksSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    endpoints: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: WebhooksUI.Endpoints,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.webhooks") },
        AsyncResult.match(h.queries.endpoints, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Auth.errors.UNKNOWN"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-20 w-full"),
          onSuccess: ({ value }) => {
            const items = Option.match(value.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.endpoints).map(([endpointId, info]) => ({
                  ...info,
                  endpointId,
                })),
            });

            return items.length === 0
              ? uiEmptyState(h, { title: tr.t("Webhooks.empty") })
              : uiListFrame(
                  h,
                  ...items.map((ep) =>
                    h.div
                      .key(ep.endpointId)
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span.class("truncate font-mono text-xs").children(ep.url),
                        uiBadge(h, "active", "secondary"),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

export const TagsSettingsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "TagsSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    tags: {
      args: ({ props }) => ({ key: props.workspaceId as never }),
      query: PublishingUI.TagCard,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.tags") },
        AsyncResult.match(h.queries.tags, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Auth.errors.UNKNOWN"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-20 w-full"),
          onSuccess: ({ value }) => {
            const items = Option.match(value.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(
                  (
                    s as unknown as {
                      tags?: Record<string, { color?: string; name?: string }>;
                    }
                  ).tags ?? {},
                ).map(([tagId, info]) => ({
                  color: info?.color ?? "gray",
                  name: info?.name ?? tagId,
                  tagId,
                })),
            });

            return items.length === 0
              ? uiEmptyState(h, { title: tr.t("Tags.empty") })
              : uiListFrame(
                  h,
                  ...items.map((tag) =>
                    h.div
                      .key(tag.tagId)
                      .class("flex items-center justify-between px-4 py-3 text-sm")
                      .children(
                        h.span.class("font-medium").children(tag.name),
                        uiBadge(h, tag.color, "secondary"),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

export const NotificationSettingsPage = Html.component({
  message: UiSchema.TaggedEnum({
    ToggledDigest: { enabled: Schema.Boolean },
  }),
  model: Schema.Struct({ digest: Schema.Boolean }),
  name: "NotificationSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
  }),
  queries: {
    choices: {
      args: ({ props }) => ({ key: props.userId as never }),
      query: NotificationsUI.Choices,
    },
  },
}).make({
  init: () => ({ digest: false }),
  update: {
    ToggledDigest: ($, { enabled }) => $.evolve({ digest: enabled }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.notificationSettings") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { label: tr.t("Notices.preferences.weeklyDigest") },
            uiSwitch(h, {
              checked: model.digest,
              onToggle: (enabled) => ({
                _tag: "ToggledDigest" as const,
                enabled,
              }),
            }),
          ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Account Preferences (Language switcher) & Account Profile / Security
// ---------------------------------------------------------------------------

const PreferencesMsg = UiSchema.TaggedEnum({
  ChangedLanguage: { language: Schema.Literals(["en", "fr"]) },
});

const saveLanguageCmd = Command.make(
  "Preferences/SaveLanguage",
  {
    args: Schema.Struct({
      language: Schema.Literals(["en", "fr"]),
      pathname: Schema.String,
    }),
  },
  ({ language, pathname }) =>
    Effect.promise(async () => {
      await authClient.updateUser({ language } as never).catch(() => {});
      loadAnew(localizePath(pathname, language));
    }).pipe(Effect.as(PreferencesMsg.ChangedLanguage({ language }))),
);

export const AccountPreferencesPage = Html.component({
  message: PreferencesMsg,
  model: Schema.Struct({
    language: Schema.Literals(["en", "fr"]),
  }),
  name: "AccountPreferencesPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    pathname: Schema.String,
  }),
}).make({
  init: ($) => ({ language: $.props.locale }),
  update: {
    ChangedLanguage: ($, { language }) =>
      language === $.model.language
        ? $.model
        : $.evolve({ language }).run(
            saveLanguageCmd.make({ language, pathname: $.props.pathname }),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.preferences") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            {
              htmlFor: "account-language",
              label: tr.t("AccountSettings.language.label"),
            },
            h.select
              .attr("id", "account-language")
              .class(Html.classNames(selectClasses, "w-44"))
              .value(model.language)
              .on("change", ({ value }) =>
                PreferencesMsg.ChangedLanguage({
                  language: value === "fr" ? "fr" : "en",
                }),
              )
              .children(
                h.option.attr("value", "en").children("English"),
                h.option.attr("value", "fr").children("Français"),
              ),
          ),
        ),
      ),
    );
  },
});

export const renderAccountProfilePage = <Msg>(
  h: Html.H<Msg>,
  options: { readonly locale: "en" | "fr"; readonly user: SessionUser },
) => {
  const tr = createTranslator(options.locale);

  return uiSettingsPage(
    h,
    uiSettingsGroup(
      h,
      { title: tr.t("WorkspaceShell.pages.account") },
      uiSettingsCard(
        h,
        uiSettingsRow(
          h,
          { label: tr.t("AccountSettings.profile.name") },
          h.span.class("text-sm text-foreground").children(options.user.name),
        ),
        uiSettingsRow(
          h,
          { label: tr.t("AccountSettings.profile.email") },
          h.span.class("text-sm text-foreground").children(options.user.email),
        ),
      ),
    ),
  );
};

export const renderGenericSettingsPage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly pageKey: string;
  },
) => {
  const tr = createTranslator(options.locale);

  return uiSettingsPage(
    h,
    uiSettingsGroup(
      h,
      { title: tr.t(`WorkspaceShell.pages.${options.pageKey}`) },
      uiSettingsCard(
        h,
        uiSettingsCardBody(
          h,
          h.p
            .class("text-sm text-muted-foreground")
            .children(tr.t(`WorkspaceShell.pages.${options.pageKey}`)),
        ),
      ),
    ),
  );
};
