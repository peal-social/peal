import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiNativeSelect,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
  uiSwitch,
  uiTag,
} from "peal-ui/effect/primitives";
import type { TagColour } from "peal-ui/effect/primitives";
import {
  AccessUI,
  AuditLogsUI,
  NotificationsUI,
  PublishingUI,
  ShortLinksUI,
  WebhooksUI,
} from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { loadAnew, ShowToastCommand } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { authClient } from "#auth/client.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Workspace General Settings (/settings)
// ---------------------------------------------------------------------------

const GeneralSettingsMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ClickedRetry: { commandId: Schema.String },
  ClickedSave: {},
  Done: {},
  Failed: { failure: AccessUI.RenameWorkspace.error },
});

export const GeneralSettingsPage = Html.component({
  message: GeneralSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(AccessUI.RenameWorkspace.error),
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
    failure: null,
    name: $.props.workspaceName,
    saving: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ClickedRetry: ($, { commandId }) =>
      $.model.saving
        ? $.model
        : $.evolve({ failure: null, saving: true }).run(
            AccessUI.RenameWorkspace.make({
              commandId,
              input: {
                name: $.model.name.trim(),
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => GeneralSettingsMsg.Failed({ failure }),
                onSuccess: () => GeneralSettingsMsg.Done(),
              }),
            ),
          ),
    ClickedSave: ($) =>
      $.model.saving
        ? $.model
        : $.evolve({ failure: null, saving: true }).run(
            AccessUI.RenameWorkspace.make({
              input: {
                name: $.model.name.trim(),
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => GeneralSettingsMsg.Failed({ failure }),
                onSuccess: () => GeneralSettingsMsg.Done(),
              }),
            ),
          ),
    Done: ($) => $.evolve({ failure: null, saving: false }),
    Failed: ($, { failure }) => $.evolve({ failure, saving: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => GeneralSettingsMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceSettings.general.title") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { htmlFor: "ws-rename", label: tr.t("WorkspaceSettings.general.name") },
            h.div.class("flex items-center gap-2").children(
              uiInput(h, {
                className: "w-56",
                id: "ws-rename",
                onUpdate: (value) => GeneralSettingsMsg.ChangedName({ value }),
                type: "text",
                value: model.name,
              }),
              uiButton(h, {
                disabled: model.saving,
                onPress: GeneralSettingsMsg.ClickedSave(),
                size: "sm",
                variant: "brand",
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

const retryMembersCmd = Command.make(
  "Settings/RetryMembers",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => AccessUI.Members.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const retryAuditLogsCmd = Command.make("Settings/RetryAuditLogs", {}, () =>
  AuditLogsUI.List.invalidate({ input: {} }),
);

const retryShortLinksCmd = Command.make("Settings/RetryShortLinks", {}, () =>
  ShortLinksUI.List.invalidate({ input: {} }),
);

const retryWebhooksCmd = Command.make(
  "Settings/RetryWebhooks",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => WebhooksUI.Endpoints.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const retryShelfCmd = Command.make(
  "Settings/RetryShelf",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => PublishingUI.Shelf.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const retryChoicesCmd = Command.make(
  "Settings/RetryChoices",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => NotificationsUI.Choices.invalidate({ key: UserId.make(userId) }),
);

const MembersSettingsMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

export const MembersSettingsPage = Html.component({
  message: MembersSettingsMsg,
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
  update: {
    ClickedRetry: ($) =>
      $.run(retryMembersCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.members);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.members") },
        Option.match(AsyncResult.value(h.queries.members), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.members)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: MembersSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-24 w-full"),
          onSome: (snapshot) => {
            const list = Option.match(snapshot.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.members).map(([userId, role]) => ({
                  role: String(role),
                  userId,
                })),
            });

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.members) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: MembersSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              list.length === 0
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

const AuditLogSettingsMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

export const AuditLogSettingsPage = Html.component({
  message: AuditLogSettingsMsg,
  model: Schema.Struct({}),
  name: "AuditLogSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    entries: {
      args: () => ({ input: {} }),
      query: AuditLogsUI.List,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) => $.loadMore("entries"),
    ClickedRetry: ($) => $.run(retryAuditLogsCmd.make().pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.entries);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.auditLog") },
        Option.match(AsyncResult.value(h.queries.entries), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.entries)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: AuditLogSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-24 w-full"),
          onSome: (page) =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.entries) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: AuditLogSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              page.items.length === 0
                ? uiEmptyState(h, { title: tr.t("AuditLog.empty") })
                : uiListFrame(
                    h,
                    ...page.items.map((entry) =>
                      h.div
                        .key(entry.id)
                        .class("flex items-center justify-between px-4 py-3 text-sm")
                        .children(
                          h.span.class("font-medium").children(entry.action),
                          h.span
                            .class("text-xs text-muted-foreground")
                            .children(String(entry.occurredAt)),
                        ),
                    ),
                  ),
              page.more._tag === "Available" &&
                h.div.class("flex justify-center").children(
                  uiButton(h, {
                    disabled: h.queries.entries.waiting,
                    onPress: AuditLogSettingsMsg.ClickedLoadMore(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("InboxList.showMore")),
                ),
            ),
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Short Links, Tags, Webhooks, Notification Preferences
// ---------------------------------------------------------------------------

const ShortLinksSettingsMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

export const ShortLinksSettingsPage = Html.component({
  message: ShortLinksSettingsMsg,
  model: Schema.Struct({}),
  name: "ShortLinksSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    links: {
      args: () => ({ input: {} }),
      query: ShortLinksUI.List,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) => $.loadMore("links"),
    ClickedRetry: ($) => $.run(retryShortLinksCmd.make().pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.links);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.shortLinks") },
        Option.match(AsyncResult.value(h.queries.links), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.links)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: ShortLinksSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (page) =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.links) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: ShortLinksSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              page.items.length === 0
                ? uiEmptyState(h, { title: tr.t("ShortLinks.post.empty") })
                : uiListFrame(
                    h,
                    ...page.items.map((link) =>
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
                  ),
              page.more._tag === "Available" &&
                h.div.class("flex justify-center").children(
                  uiButton(h, {
                    disabled: h.queries.links.waiting,
                    onPress: ShortLinksSettingsMsg.ClickedLoadMore(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("InboxList.showMore")),
                ),
            ),
        }),
      ),
    );
  },
});

const WebhooksSettingsMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

export const WebhooksSettingsPage = Html.component({
  message: WebhooksSettingsMsg,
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
  update: {
    ClickedRetry: ($) =>
      $.run(retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.endpoints);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.webhooks") },
        Option.match(AsyncResult.value(h.queries.endpoints), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.endpoints)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (snapshot) => {
            const items = Option.match(snapshot.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.endpoints).map(([endpointId, info]) => ({
                  ...info,
                  endpointId,
                })),
            });

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.endpoints) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              items.length === 0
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
                  ),
            );
          },
        }),
      ),
    );
  },
});

const TagCardRow = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "TagCardRow",
  props: Schema.Struct({
    tagId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: TagId.make(props.tagId) }),
      query: PublishingUI.TagCard,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const kept = Option.flatMap(AsyncResult.value(h.queries.card), (snapshot) =>
      Option.filter(snapshot.state, (s) => s._tag === "Kept"),
    );

    const name = Option.isSome(kept) ? kept.value.name : h.props.tagId;
    const colour = Option.isSome(kept) ? kept.value.colour : "gray";
    const validTagColour = (value: string): TagColour => {
      switch (value) {
        case "red":
        case "orange":
        case "amber":
        case "green":
        case "teal":
        case "blue":
        case "purple":
        case "pink":
          return value;
        default:
          return "gray";
      }
    };

    return h.div
      .class("flex items-center justify-between px-4 py-3 text-sm")
      .children(
        uiTag(h, name, validTagColour(colour)),
        h.span.class("font-mono text-xs text-ink-tertiary").children(colour),
      );
  },
});

const TagsSettingsMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

export const TagsSettingsPage = Html.component({
  message: TagsSettingsMsg,
  model: Schema.Struct({}),
  name: "TagsSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.shelf);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.tags") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: TagsSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (snapshot) => {
            const tagIds = Option.match(snapshot.state, {
              onNone: () => [],
              onSome: (s) => s.tag,
            });

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.shelf) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: TagsSettingsMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              tagIds.length === 0
                ? uiEmptyState(h, { title: tr.t("Tags.empty") })
                : uiListFrame(
                    h,
                    ...tagIds.map((tagId) =>
                      TagCardRow(h, {
                        key: tagId,
                        props: { tagId },
                      }),
                    ),
                  ),
            );
          },
        }),
      ),
    );
  },
});

const NotificationSettingsMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { failure: NotificationsUI.ChoosePreferences.error },
  Saved: {},
  ToggledDigest: { enabled: Schema.Boolean },
});

export const NotificationSettingsPage = Html.component({
  message: NotificationSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(NotificationsUI.ChoosePreferences.error),
    pendingDigest: Schema.NullOr(Schema.Boolean),
    saving: Schema.Boolean,
  }),
  name: "NotificationSettingsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    choices: {
      args: ({ props }) => ({ key: UserId.make(props.userId) }),
      query: NotificationsUI.Choices,
    },
  },
}).make({
  init: () => ({ failure: null, pendingDigest: null, saving: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.saving || $.model.pendingDigest === null) {
        return $.model;
      }

      const enabled = $.model.pendingDigest;

      return $.evolve({ failure: null, saving: true }).run(
        NotificationsUI.ChoosePreferences.make({
          commandId,
          input: {
            email: { weeklyDigest: enabled },
            userId: UserId.make($.props.userId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => NotificationSettingsMsg.Failed({ failure }),
            onSuccess: () => NotificationSettingsMsg.Saved(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryChoicesCmd.make({ userId: $.props.userId }).pipe(Command.asNoop)),
    Failed: ($, { failure }) => $.evolve({ failure, saving: false }),
    Saved: ($) => $.evolve({ failure: null, pendingDigest: null, saving: false }),
    ToggledDigest: ($, { enabled }) =>
      $.model.saving
        ? $.model
        : $.evolve({ failure: null, pendingDigest: enabled, saving: true }).run(
            NotificationsUI.ChoosePreferences.make({
              input: {
                email: { weeklyDigest: enabled },
                userId: UserId.make($.props.userId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => NotificationSettingsMsg.Failed({ failure }),
                onSuccess: () => NotificationSettingsMsg.Saved(),
              }),
            ),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const readFailure = readFailureOf(h.queries.choices);

    const digestEnabled = Option.match(AsyncResult.value(h.queries.choices), {
      onNone: () => model.pendingDigest ?? defaultEmail.weeklyDigest,
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => defaultEmail.weeklyDigest,
          onSome: (choice) => choice.email.weeklyDigest,
        }),
    });

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => NotificationSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      AsyncResult.isFailure(h.queries.choices) &&
        readFailureAlert(h, readFailure, {
          fallbackKey: "Auth.errors.UNKNOWN",
          locale: h.props.locale,
          onRetry: NotificationSettingsMsg.ClickedRetryRead(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.notificationSettings") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { label: tr.t("Notices.preferences.weeklyDigest") },
            uiSwitch(h, {
              checked: digestEnabled,
              disabled: model.saving,
              onToggle: (enabled) => NotificationSettingsMsg.ToggledDigest({ enabled }),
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
      await authClient.updateUser({ locale: language }).catch(() => {});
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
            uiNativeSelect(h, {
              className: "w-44",
              id: "account-language",
              onChange: (value) =>
                PreferencesMsg.ChangedLanguage({
                  language: value === "fr" ? "fr" : "en",
                }),
              options: [
                { label: "English", value: "en" },
                { label: "Français", value: "fr" },
              ],
              value: model.language,
            }),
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

const AccountSecuritySession = Schema.Struct({
  id: Schema.String,
  userAgent: Schema.NullOr(Schema.String),
});

const AccountSecurityMsg = UiSchema.TaggedEnum({
  ClickedRevokeOthers: {},
  ClickedSignInAgain: {},
  Loaded: {
    fresh: Schema.Boolean,
    sessions: Schema.Array(AccountSecuritySession),
  },
  RevokedOthers: {},
  RevokeFailed: { message: Schema.String },
});

const loadSessionsCmd = Command.make("AccountSecurity/Load", {}, () =>
  Effect.promise(async () => {
    try {
      const res = await authClient.listSessions();

      if (res.error) {
        const code = String(res.error.code ?? "").toUpperCase();
        const fresh = !(
          res.error.status === 403 ||
          code.includes("FRESH") ||
          String(res.error.message ?? "")
            .toLowerCase()
            .includes("fresh")
        );

        return AccountSecurityMsg.Loaded({ fresh, sessions: [] });
      }

      const list = Array.isArray(res.data)
        ? res.data.map((s) => ({
            id: String(s.id ?? ""),
            userAgent: typeof s.userAgent === "string" ? s.userAgent : null,
          }))
        : [];

      return AccountSecurityMsg.Loaded({ fresh: true, sessions: list });
    } catch {
      return AccountSecurityMsg.Loaded({ fresh: true, sessions: [] });
    }
  }),
);

const revokeOtherSessionsCmd = Command.make("AccountSecurity/RevokeOthers", {}, () =>
  Effect.promise(async () => {
    const res = await authClient.revokeOtherSessions();

    return res.error
      ? AccountSecurityMsg.RevokeFailed({
          message: res.error.message ?? "Failed to sign out other sessions.",
        })
      : AccountSecurityMsg.RevokedOthers();
  }),
);

const signInAgainCmd = Command.make(
  "AccountSecurity/SignInAgain",
  { args: Schema.Struct({ next: Schema.String }) },
  ({ next }) =>
    Effect.sync(() => {
      loadAnew(`/login?next=${encodeURIComponent(next)}`);
    }),
);

export const AccountSecurityPage = Html.component({
  message: AccountSecurityMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    fresh: Schema.Boolean,
    loaded: Schema.Boolean,
    revoking: Schema.Boolean,
    sessions: Schema.Array(AccountSecuritySession),
  }),
  name: "AccountSecurityPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    pathname: Schema.String,
  }),
}).make({
  init: ($) =>
    $.set({
      error: null,
      fresh: true,
      loaded: false,
      revoking: false,
      sessions: [],
    }).run(loadSessionsCmd.make()),
  update: {
    ClickedRevokeOthers: ($) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(revokeOtherSessionsCmd.make()),
    ClickedSignInAgain: ($) =>
      $.run(signInAgainCmd.make({ next: $.props.pathname }).pipe(Command.asNoop)),
    Loaded: ($, { fresh, sessions }) => $.evolve({ fresh, loaded: true, sessions }),
    RevokedOthers: ($) =>
      $.evolve({ revoking: false }).run(
        ShowToastCommand.make({
          id: "sessions-revoked",
          title: "Every other session is signed out.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    RevokeFailed: ($, { message }) => $.evolve({ error: message, revoking: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.accountSecurity") },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            !model.loaded
              ? uiSkeleton(h, "h-16 w-full")
              : !model.fresh
                ? h.div.class("flex flex-col gap-3").children(
                    h.p
                      .class("text-sm text-muted-foreground")
                      .children(
                        "This list shows only for a short while after you sign in. Sign in again to see it.",
                      ),
                    h.div.class("flex flex-wrap items-center gap-2").children(
                      uiButton(h, {
                        onPress: AccountSecurityMsg.ClickedSignInAgain(),
                        size: "sm",
                      }).children("Sign in again"),
                      uiButton(h, {
                        disabled: model.revoking,
                        onPress: AccountSecurityMsg.ClickedRevokeOthers(),
                        size: "sm",
                        variant: "outline",
                      }).children("Sign out everywhere else"),
                    ),
                  )
                : h.div.class("flex flex-col gap-3").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.span.class("text-sm font-medium text-foreground").children("This session"),
                      uiButton(h, {
                        disabled: model.revoking,
                        onPress: AccountSecurityMsg.ClickedRevokeOthers(),
                        size: "sm",
                        variant: "outline",
                      }).children("Sign out everywhere else"),
                    ),
                    model.sessions.length > 0 &&
                      h.p
                        .class("text-xs text-muted-foreground")
                        .children(`${model.sessions.length} active session(s)`),
                  ),
          ),
        ),
      ),
    );
  },
});
