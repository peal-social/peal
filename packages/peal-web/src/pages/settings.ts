import { DateTime, Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Pencil, Plus, RefreshCw, Send, Trash2 } from "lucide";
import {
  Email,
  InvitationId,
  normalized as normalizedEmail,
} from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { Colour, maxTagNameLength } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { Role, roles } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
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
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentSessionQuery, loadAnew, ShowToastCommand } from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import { authClient } from "#auth/client.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

const decodeRole = Schema.decodeUnknownOption(Role);
const decodeEmail = Schema.decodeUnknownOption(Email);
const decodeColour = Schema.decodeUnknownOption(Colour);

const formatMediumDate = (locale: "en" | "fr", value: DateTime.Utc): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).format(DateTime.toDateUtc(value));

const copySecretCmd = Command.make(
  "Settings/CopySecret",
  {
    args: Schema.Struct({
      secret: Schema.Redacted(Schema.String),
    }),
  },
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
    saved: Schema.Boolean,
    saving: Schema.Boolean,
  }),
  name: "GeneralSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
    workspaceName: Schema.String,
  }),
}).make({
  init: ($) => ({
    failure: null,
    name: $.props.workspaceName,
    saved: false,
    saving: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value, saved: false }),
    ClickedRetry: ($, { commandId }) =>
      $.model.saving
        ? $.model
        : $.evolve({ failure: null, saved: false, saving: true }).run(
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
        : $.evolve({ failure: null, saved: false, saving: true }).run(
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
    Done: ($) => $.evolve({ failure: null, saved: true, saving: false }),
    Failed: ($, { failure }) => $.evolve({ failure, saving: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.saved &&
        uiAlert(h, {
          description: tr.t("WorkspaceSettings.general.renamed", { name: model.name.trim() }),
        }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => GeneralSettingsMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("WorkspaceSettings.general.description"),
          title: tr.t("WorkspaceSettings.general.title"),
        },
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
                disabled: model.saving || model.name.trim() === "",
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
// Workspace Members & Invitations Settings (/settings/members, /settings/invitations)
// ---------------------------------------------------------------------------

const DirectoryMemberSchema = Schema.Struct({
  email: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  role: Schema.String,
  twoFactor: Schema.Boolean,
  userId: Schema.String,
});

const MemberDirectoryResponseSchema = Schema.Struct({
  items: Schema.Array(DirectoryMemberSchema),
});

const MemberCommandError = Schema.Union([
  AccessUI.Invite.error,
  AccessUI.CancelInvitation.error,
  AccessUI.ChangeRole.error,
  AccessUI.RemoveMember.error,
]);

const PendingMemberActionSchema = Schema.Union([
  Schema.TaggedStruct("Invite", {
    email: Schema.String,
    invitationId: Schema.String,
    role: Role,
  }),
  Schema.TaggedStruct("CancelInvitation", { invitationId: InvitationId }),
  Schema.TaggedStruct("ChangeRole", { role: Role, userId: UserId }),
  Schema.TaggedStruct("RemoveMember", { userId: UserId }),
]);

const MembersSettingsMsg = UiSchema.TaggedEnum({
  AllocatedInviteId: { invitationId: Schema.String },
  ChangedInviteEmail: { value: Schema.String },
  ChangedInviteRole: { role: Role },
  ChangedMemberRole: { role: Role, userId: UserId },
  ClickedCancelInvite: { invitationId: InvitationId },
  ClickedRemoveMember: { userId: UserId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  CommandDone: { toastKey: Schema.String, toastParam: Schema.NullOr(Schema.String) },
  CommandFailed: { failure: MemberCommandError },
  DirectoryLoaded: { items: Schema.Array(DirectoryMemberSchema) },
  SubmittedInvite: {},
});

const retryMembersCmd = Command.make(
  "Settings/RetryMembers",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => {
    const id = WorkspaceId.make(workspaceId);

    return Effect.all([
      AccessUI.Members.invalidate({ key: id }),
      AccessUI.PendingInvitations.invalidate({ input: { workspaceId: id } }),
    ]).pipe(Effect.asVoid);
  },
);

const loadMemberDirectoryCmd = Command.make(
  "Settings/LoadMemberDirectory",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.gen(function* fetchDirectory() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.get("/api/workspace/members").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
      );
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return MembersSettingsMsg.DirectoryLoaded({ items: [] });
      }

      const raw = yield* res.json;
      const decoded = yield* Schema.decodeUnknownEffect(MemberDirectoryResponseSchema)(raw).pipe(
        Effect.option,
      );

      return MembersSettingsMsg.DirectoryLoaded({
        items: Option.match(decoded, {
          onNone: () => [],
          onSome: (body) => body.items,
        }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => MembersSettingsMsg.DirectoryLoaded({ items: [] })),
    ),
);

export const MembersSettingsPage = Html.component({
  message: MembersSettingsMsg,
  model: Schema.Struct({
    directory: Schema.Array(DirectoryMemberSchema),
    failure: Schema.NullOr(MemberCommandError),
    inviteEmail: Schema.String,
    inviteRole: Role,
    notice: Schema.NullOr(Schema.String),
    pendingAction: Schema.NullOr(PendingMemberActionSchema),
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "MembersSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    invitations: {
      args: ({ props }) => ({ input: { workspaceId: WorkspaceId.make(props.workspaceId) } }),
      query: AccessUI.PendingInvitations,
    },
    members: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: AccessUI.Members,
    },
  },
}).make({
  init: ($) =>
    $.set({
      directory: [],
      failure: null,
      inviteEmail: "",
      inviteRole: "editor" as const,
      notice: null,
      pendingAction: null,
      submitting: false,
      validationError: null,
    }).run(loadMemberDirectoryCmd.make({ workspaceId: $.props.workspaceId })),
  update: {
    AllocatedInviteId: ($, { invitationId }) => {
      const parsed = decodeEmail($.model.inviteEmail);

      if (Option.isNone(parsed)) {
        return $.evolve({ submitting: false });
      }

      const email = normalizedEmail(parsed.value);
      const id = InvitationId.make(invitationId);
      const invitee = Invitee.plain(inviteeSubject(id), email);

      return $.evolve({
        failure: null,
        pendingAction: {
          _tag: "Invite" as const,
          email,
          invitationId: id,
          role: $.model.inviteRole,
        },
        submitting: true,
      }).run(
        AccessUI.Invite.make({
          input: {
            invitationId: id,
            invitee,
            role: $.model.inviteRole,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
            onSuccess: () =>
              MembersSettingsMsg.CommandDone({
                toastKey: "WorkspaceSettings.invitations.sent",
                toastParam: email,
              }),
          }),
        ),
      );
    },
    ChangedInviteEmail: ($, { value }) =>
      $.evolve({ failure: null, inviteEmail: value, validationError: null }),
    ChangedInviteRole: ($, { role }) => $.evolve({ inviteRole: role }),
    ChangedMemberRole: ($, { role, userId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "ChangeRole" as const, role, userId },
            submitting: true,
          }).run(
            AccessUI.ChangeRole.make({
              input: {
                role,
                userId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.members.changeRole",
                    toastParam: null,
                  }),
              }),
            ),
          ),
    ClickedCancelInvite: ($, { invitationId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "CancelInvitation" as const, invitationId },
            submitting: true,
          }).run(
            AccessUI.CancelInvitation.make({
              input: {
                invitationId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.invitations.revoke",
                    toastParam: null,
                  }),
              }),
            ),
          ),
    ClickedRemoveMember: ($, { userId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "RemoveMember" as const, userId },
            submitting: true,
          }).run(
            AccessUI.RemoveMember.make({
              input: {
                userId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.members.remove",
                    toastParam: null,
                  }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.pendingAction;

      if ($.model.submitting || action === null) {
        return $.model;
      }

      const workspaceId = WorkspaceId.make($.props.workspaceId);

      switch (action._tag) {
        case "Invite": {
          const id = InvitationId.make(action.invitationId);

          return $.evolve({ failure: null, submitting: true }).run(
            AccessUI.Invite.make({
              commandId,
              input: {
                invitationId: id,
                invitee: Invitee.plain(inviteeSubject(id), action.email),
                role: action.role,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.invitations.sent",
                    toastParam: action.email,
                  }),
              }),
            ),
          );
        }

        case "CancelInvitation":
          return $.evolve({ failure: null, submitting: true }).run(
            AccessUI.CancelInvitation.make({
              commandId,
              input: { invitationId: action.invitationId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.invitations.revoke",
                    toastParam: null,
                  }),
              }),
            ),
          );

        case "ChangeRole":
          return $.evolve({ failure: null, submitting: true }).run(
            AccessUI.ChangeRole.make({
              commandId,
              input: { role: action.role, userId: action.userId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.members.changeRole",
                    toastParam: null,
                  }),
              }),
            ),
          );

        case "RemoveMember":
          return $.evolve({ failure: null, submitting: true }).run(
            AccessUI.RemoveMember.make({
              commandId,
              input: { userId: action.userId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => MembersSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  MembersSettingsMsg.CommandDone({
                    toastKey: "WorkspaceSettings.members.remove",
                    toastParam: null,
                  }),
              }),
            ),
          );
      }
    },
    ClickedRetryRead: ($) =>
      $.run(
        retryMembersCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        loadMemberDirectoryCmd.make({ workspaceId: $.props.workspaceId }),
      ),
    CommandDone: ($, { toastKey, toastParam }) => {
      const tr = createTranslator($.props.locale);
      const isInvite = $.model.pendingAction?._tag === "Invite";
      const title =
        toastParam !== null && toastKey === "WorkspaceSettings.invitations.sent"
          ? tr.t("WorkspaceSettings.invitations.sent", { email: toastParam })
          : tr.t(toastKey);

      return $.evolve({
        failure: null,
        inviteEmail: isInvite ? "" : $.model.inviteEmail,
        notice: title,
        pendingAction: null,
        submitting: false,
      }).run(
        retryMembersCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        loadMemberDirectoryCmd.make({ workspaceId: $.props.workspaceId }),
      );
    },
    CommandFailed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    DirectoryLoaded: ($, { items }) => $.evolve({ directory: items }),
    SubmittedInvite: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const parsed = decodeEmail($.model.inviteEmail);

      if (Option.isNone(parsed)) {
        const tr = createTranslator($.props.locale);

        return $.evolve({ validationError: tr.t("Contract.invalid.email") });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "inv" }).pipe(
          Command.map((invitationId) => MembersSettingsMsg.AllocatedInviteId({ invitationId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.members);
    const directoryById = new Map(model.directory.map((entry) => [entry.userId, entry]));
    const roleOptions = roles.map((role) => ({
      label: tr.t("WorkspaceSettings.role", { role }),
      value: role,
    }));

    return uiSettingsPage(
      h,
      model.notice !== null && uiAlert(h, { description: model.notice }),
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => MembersSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("WorkspaceSettings.invitations.description"),
          title: tr.t("WorkspaceSettings.invitations.title"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => MembersSettingsMsg.SubmittedInvite(), { preventDefault: true })
              .class("flex flex-wrap items-end gap-2.5")
              .children(
                h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
                  h.label
                    .attr("for", "invite-email")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.invitations.email")),
                  uiInput(h, {
                    id: "invite-email",
                    onUpdate: (value) => MembersSettingsMsg.ChangedInviteEmail({ value }),
                    placeholder: "name@example.com",
                    required: true,
                    type: "email",
                    value: model.inviteEmail,
                  }),
                ),
                h.div.class("flex w-36 flex-col gap-1").children(
                  h.label
                    .attr("for", "invite-role")
                    .class(labelClasses)
                    .children(tr.t("WorkspaceSettings.invitations.role")),
                  uiNativeSelect(h, {
                    id: "invite-role",
                    onChange: (value) =>
                      MembersSettingsMsg.ChangedInviteRole({
                        role: Option.getOrElse(decodeRole(value), () => "editor" as const),
                      }),
                    options: roleOptions,
                    value: model.inviteRole,
                  }),
                ),
                uiButton(h, {
                  disabled: model.submitting || model.inviteEmail.trim() === "",
                  size: "sm",
                  type: "submit",
                  variant: "brand",
                }).children(
                  model.submitting && model.pendingAction?._tag === "Invite"
                    ? tr.t("WorkspaceSettings.invitations.sending")
                    : tr.t("WorkspaceSettings.invitations.send"),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("WorkspaceSettings.members.description"),
          title: tr.t("WorkspaceShell.pages.members"),
        },
        Option.match(AsyncResult.value(h.queries.members), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.members)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: MembersSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-24 w-full"),
          onSome: (snapshot) => {
            const list = Option.match(snapshot.state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.members).map(([userId, role]) => {
                  const info = directoryById.get(userId);
                  const displayName =
                    info?.name !== null && info?.name !== undefined && info.name.trim() !== ""
                      ? info.name
                      : info?.email !== null && info?.email !== undefined
                        ? info.email
                        : userId;

                  return {
                    displayName,
                    email: info?.email ?? null,
                    role,
                    twoFactor: info?.twoFactor ?? false,
                    userId,
                  };
                }),
            });
            const ownerCount = list.filter((m) => m.role === "owner").length;

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.members) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: MembersSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              list.length === 0
                ? uiEmptyState(h, { title: tr.t("WorkspaceSettings.members.description") })
                : uiListFrame(
                    h,
                    ...list.map((m) => {
                      const isSoleOwner = m.role === "owner" && ownerCount <= 1;

                      return h.div
                        .key(m.userId)
                        .class(
                          "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                        )
                        .children(
                          h.div
                            .class("flex min-w-0 flex-1 flex-col gap-0.5")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center gap-2")
                                .children(
                                  h.span
                                    .class("truncate font-medium text-foreground")
                                    .children(m.displayName),
                                  m.twoFactor &&
                                    uiBadge(
                                      h,
                                      `${tr.t("TwoStep.memberColumn")}: ${tr.t("TwoStep.enabledBadge", { enabled: "true" })}`,
                                      "outline",
                                    ),
                                ),
                              m.email !== null &&
                                m.email !== m.displayName &&
                                h.span
                                  .class("truncate text-ui-xs text-ink-tertiary")
                                  .children(m.email),
                            ),
                          h.div.class("flex shrink-0 items-center gap-2").children(
                            uiNativeSelect(h, {
                              ariaLabel: tr.t("WorkspaceSettings.members.roleOf", {
                                name: m.displayName,
                              }),
                              className: "w-32",
                              disabled: model.submitting || isSoleOwner,
                              onChange: (value) =>
                                MembersSettingsMsg.ChangedMemberRole({
                                  role: Option.getOrElse(decodeRole(value), () => m.role),
                                  userId: UserId.make(m.userId),
                                }),
                              options: roleOptions,
                              value: m.role,
                            }),
                            !isSoleOwner &&
                              uiButton(h, {
                                ariaLabel: tr.t("WorkspaceSettings.members.removeMember", {
                                  name: m.displayName,
                                }),
                                disabled: model.submitting,
                                onPress: MembersSettingsMsg.ClickedRemoveMember({
                                  userId: UserId.make(m.userId),
                                }),
                                size: "xs",
                                variant: "ghost",
                              }).children(icon(h, Trash2, "size-3.5")),
                          ),
                        );
                    }),
                  ),
            );
          },
        }),
      ),
      Option.match(AsyncResult.value(h.queries.invitations), {
        onNone: () => null,
        onSome: ({ invitations }) =>
          uiSettingsGroup(
            h,
            { title: tr.t("WorkspaceSettings.invitations.pendingTitle") },
            invitations.length === 0
              ? uiSettingsCard(
                  h,
                  uiSettingsCardBody(
                    h,
                    h.p
                      .class("text-ui-xs text-ink-tertiary")
                      .children(tr.t("WorkspaceSettings.invitations.empty")),
                  ),
                )
              : uiListFrame(
                  h,
                  ...invitations.map((inv) =>
                    h.div
                      .key(inv.invitationId)
                      .class(
                        "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                      )
                      .children(
                        h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                          h.span
                            .class("truncate font-medium text-foreground")
                            .children(inv.email ?? inv.invitationId),
                          h.span.class("text-ui-xs text-ink-tertiary").children(
                            tr.t("WorkspaceSettings.invitations.expires", {
                              date: formatMediumDate(h.props.locale, inv.expiresAt),
                            }),
                          ),
                        ),
                        h.div.class("flex shrink-0 items-center gap-2").children(
                          uiBadge(
                            h,
                            tr.t("WorkspaceSettings.role", { role: inv.role }),
                            "secondary",
                          ),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: MembersSettingsMsg.ClickedCancelInvite({
                              invitationId: inv.invitationId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(tr.t("WorkspaceSettings.invitations.revoke")),
                        ),
                      ),
                  ),
                ),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Audit Log Settings (/settings/audit-log)
// ---------------------------------------------------------------------------

const retryAuditLogsCmd = Command.make("Settings/RetryAuditLogs", {}, () =>
  AuditLogsUI.List.invalidate({ input: {} }),
);

const AuditLogSettingsMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

export const AuditLogSettingsPage = Html.component({
  message: AuditLogSettingsMsg,
  model: Schema.Struct({}),
  name: "AuditLogSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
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
                        .class("flex min-h-15 items-center justify-between gap-3 px-4 py-3 text-ui")
                        .children(
                          h.span.class("font-medium text-foreground").children(entry.action),
                          h.span
                            .class("text-ui-xs tabular-nums text-ink-tertiary")
                            .children(formatMediumDate(h.props.locale, entry.occurredAt)),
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
// Short Links Settings (/settings/short-links)
// ---------------------------------------------------------------------------

const retryShortLinksCmd = Command.make(
  "Settings/RetryShortLinks",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.all([
      ShortLinksUI.List.invalidate({ input: {} }),
      ShortLinksUI.Default.invalidate({ key: WorkspaceId.make(workspaceId) }),
    ]).pipe(Effect.asVoid),
);

const ShortLinksSettingsMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
  ClickedRetryCommand: { commandId: Schema.String },
  DefaultFailed: { failure: ShortLinksUI.ChooseDefault.error },
  DefaultSaved: {},
  ToggledDefault: { byDefault: Schema.Boolean },
});

export const ShortLinksSettingsPage = Html.component({
  message: ShortLinksSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(ShortLinksUI.ChooseDefault.error),
    pendingDefault: Schema.NullOr(Schema.Boolean),
    saving: Schema.Boolean,
  }),
  name: "ShortLinksSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    defaultSetting: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: ShortLinksUI.Default,
    },
    links: {
      args: () => ({ input: {} }),
      query: ShortLinksUI.List,
    },
  },
}).make({
  init: () => ({ failure: null, pendingDefault: null, saving: false }),
  update: {
    ClickedLoadMore: ($) => $.loadMore("links"),
    ClickedRetry: ($) =>
      $.run(retryShortLinksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.saving || $.model.pendingDefault === null) {
        return $.model;
      }

      return $.evolve({ failure: null, saving: true }).run(
        ShortLinksUI.ChooseDefault.make({
          commandId,
          input: {
            byDefault: $.model.pendingDefault,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ShortLinksSettingsMsg.DefaultFailed({ failure }),
            onSuccess: () => ShortLinksSettingsMsg.DefaultSaved(),
          }),
        ),
      );
    },
    DefaultFailed: ($, { failure }) => $.evolve({ failure, saving: false }),
    DefaultSaved: ($) => $.evolve({ failure: null, pendingDefault: null, saving: false }),
    ToggledDefault: ($, { byDefault }) =>
      $.model.saving
        ? $.model
        : $.evolve({ failure: null, pendingDefault: byDefault, saving: true }).run(
            ShortLinksUI.ChooseDefault.make({
              input: {
                byDefault,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => ShortLinksSettingsMsg.DefaultFailed({ failure }),
                onSuccess: () => ShortLinksSettingsMsg.DefaultSaved(),
              }),
            ),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.links);
    const byDefault = Option.match(AsyncResult.value(h.queries.defaultSetting), {
      onNone: () => model.pendingDefault ?? false,
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => false,
          onSome: (s) => s.byDefault,
        }),
    });

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => ShortLinksSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { title: tr.t("WorkspaceShell.pages.shortLinks") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            {
              description: tr.t("ShortLinks.settings.description"),
              label: tr.t("ShortLinks.settings.toggle"),
            },
            uiSwitch(h, {
              checked: byDefault,
              disabled: model.saving,
              onToggle: (next) => ShortLinksSettingsMsg.ToggledDefault({ byDefault: next }),
            }),
          ),
        ),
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
                        .class("flex min-h-15 items-center justify-between gap-3 px-4 py-3 text-ui")
                        .children(
                          h.span.class("font-mono text-ui-xs text-foreground").children(link.code),
                          h.span
                            .class("truncate text-ui-xs text-ink-tertiary")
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

// ---------------------------------------------------------------------------
// Webhooks Settings (/settings/webhooks) — CRUD + Test + Rotate + Delivery Log
// ---------------------------------------------------------------------------

const WebhookSecretResponseSchema = Schema.Struct({
  secret: Schema.String,
});

const WebhookErrorBodySchema = Schema.Struct({
  message: Schema.optionalKey(Schema.String),
});

const WebhookCommandError = Schema.Union([
  WebhooksUI.UpdateEndpoint.error,
  WebhooksUI.DeleteEndpoint.error,
  WebhooksUI.SendTest.error,
  WebhooksUI.ResendDelivery.error,
]);

const PendingWebhookActionSchema = Schema.Union([
  Schema.TaggedStruct("Toggle", { enabled: Schema.Boolean, endpointId: EndpointId }),
  Schema.TaggedStruct("Delete", { endpointId: EndpointId }),
  Schema.TaggedStruct("SendTest", { endpointId: EndpointId, eventId: EventId }),
  Schema.TaggedStruct("Resend", { deliveryId: DeliveryId, endpointId: EndpointId }),
]);

const defaultWebhookEvents: readonly SubscribableType[] = [
  "post.published",
  "post.failed",
  "social_account.reconnect_needed",
];

const retryWebhooksCmd = Command.make(
  "Settings/RetryWebhooks",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.all([
      WebhooksUI.Endpoints.invalidate({ key: WorkspaceId.make(workspaceId) }),
      WebhooksUI.List.invalidate({ input: {} }),
    ]).pipe(Effect.asVoid),
);

const WebhookCreateMsg = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  ChangedUrl: { value: Schema.String },
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClickedToggleAllEvents: {},
  HttpFailed: { message: Schema.String },
  SecretIssued: { secret: Schema.Redacted(Schema.String) },
  SubmittedCreate: {},
  ToggledEventType: { eventType: SubscribableType },
});

const WebhookCreateEvents = UiSchema.TaggedEnum({
  Created: {},
});

const WebhookRotateMsg = UiSchema.TaggedEnum({
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClickedRotate: {},
  HttpFailed: { message: Schema.String },
  SecretRotated: { secret: Schema.Redacted(Schema.String) },
});

const WebhookRotateEvents = UiSchema.TaggedEnum({
  Rotated: {},
});

const WebhooksSettingsMsg = UiSchema.TaggedEnum({
  AllocatedTestEventId: { endpointId: EndpointId, eventId: Schema.String },
  ClickedDelete: { endpointId: EndpointId },
  ClickedLoadMoreDeliveries: {},
  ClickedResendDelivery: { deliveryId: DeliveryId, endpointId: EndpointId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSendTest: { endpointId: EndpointId },
  ClickedToggleEnabled: { enabled: Schema.Boolean, endpointId: EndpointId },
  CommandDone: { toastKey: Schema.String },
  CommandFailed: { failure: WebhookCommandError },
  EndpointMutatedExternally: {},
});

const createWebhookEndpointCmd = Command.make(
  "Webhooks/CreateEndpointHttp",
  {
    args: Schema.Struct({
      description: Schema.String,
      eventTypes: Schema.Array(SubscribableType),
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ description, eventTypes, url, workspaceId }) =>
    Effect.gen(function* createEndpointHttp() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/webhooks/endpoints").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          description: description.trim(),
          enabled: true,
          eventTypes,
          url: url.trim(),
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const err = yield* Schema.decodeUnknownEffect(WebhookErrorBodySchema)(raw).pipe(
          Effect.option,
        );

        return WebhookCreateMsg.HttpFailed({
          message: Option.match(err, {
            onNone: () => `HTTP ${String(res.status)}`,
            onSome: (e) => e.message ?? `HTTP ${String(res.status)}`,
          }),
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(WebhookSecretResponseSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => WebhookCreateMsg.HttpFailed({ message: "Unexpected response." }),
        onSome: ({ secret }) =>
          WebhookCreateMsg.SecretIssued({
            secret: Redacted.make(secret),
          }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookCreateMsg.HttpFailed({ message: "Request failed." })),
    ),
);

const rotateWebhookSecretCmd = Command.make(
  "Webhooks/RotateSecretHttp",
  {
    args: Schema.Struct({
      endpointId: EndpointId,
      workspaceId: Schema.String,
    }),
  },
  ({ endpointId, workspaceId }) =>
    Effect.gen(function* rotateHttp() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(
        `/api/webhooks/endpoints/${encodeURIComponent(endpointId)}/rotate`,
      ).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({}),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        const err = yield* Schema.decodeUnknownEffect(WebhookErrorBodySchema)(raw).pipe(
          Effect.option,
        );

        return WebhookRotateMsg.HttpFailed({
          message: Option.match(err, {
            onNone: () => `HTTP ${String(res.status)}`,
            onSome: (e) => e.message ?? `HTTP ${String(res.status)}`,
          }),
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(WebhookSecretResponseSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => WebhookRotateMsg.HttpFailed({ message: "Unexpected response." }),
        onSome: ({ secret }) =>
          WebhookRotateMsg.SecretRotated({
            secret: Redacted.make(secret),
          }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookRotateMsg.HttpFailed({ message: "Request failed." })),
    ),
);

// Secret-holding leaf for webhook creation + one-time secret reveal so WebhooksSettingsPage hydrates on SSR.
const WebhookCreateSection = Html.component({
  events: WebhookCreateEvents,
  message: WebhookCreateMsg,
  model: Schema.Struct({
    description: Schema.String,
    httpError: Schema.NullOr(Schema.String),
    issuedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    selectedEvents: Schema.Array(SubscribableType),
    submitting: Schema.Boolean,
    url: Schema.String,
  }),
  name: "WebhookCreateSection",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({
    description: "",
    httpError: null,
    issuedSecret: null,
    selectedEvents: [...defaultWebhookEvents],
    submitting: false,
    url: "",
  }),
  update: {
    ChangedDescription: ($, { value }) => $.evolve({ description: value, httpError: null }),
    ChangedUrl: ($, { value }) => $.evolve({ httpError: null, url: value }),
    ClickedCopySecret: ($) => {
      if ($.model.issuedSecret === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      return $.run(
        copySecretCmd.make({ secret: $.model.issuedSecret }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhook-secret-copied",
          title: tr.t("Webhooks.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedDismissSecret: ($) => $.evolve({ issuedSecret: null }),
    ClickedToggleAllEvents: ($) => {
      const allSelected = $.model.selectedEvents.length === SubscribableType.literals.length;

      return $.evolve({
        selectedEvents: allSelected ? [...defaultWebhookEvents] : [...SubscribableType.literals],
      });
    },
    HttpFailed: ($, { message }) => $.evolve({ httpError: message, submitting: false }),
    SecretIssued: ($, { secret }) =>
      $.evolve({
        description: "",
        httpError: null,
        issuedSecret: secret,
        submitting: false,
        url: "",
      }).emit(WebhookCreateEvents.Created()),
    SubmittedCreate: ($) => {
      if ($.model.submitting || $.model.url.trim() === "" || $.model.selectedEvents.length === 0) {
        return $.model;
      }

      return $.evolve({ httpError: null, submitting: true }).run(
        createWebhookEndpointCmd.make({
          description: $.model.description,
          eventTypes: $.model.selectedEvents,
          url: $.model.url,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
    ToggledEventType: ($, { eventType }) =>
      $.evolve({
        selectedEvents: $.model.selectedEvents.includes(eventType)
          ? $.model.selectedEvents.filter((t) => t !== eventType)
          : [...$.model.selectedEvents, eventType],
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const featuredEvents: readonly SubscribableType[] = [
      "post.scheduled",
      "post.published",
      "post.failed",
      "post.finished",
      "social_account.connected",
      "social_account.reconnect_needed",
      "comment.received",
      "message.received",
      "review.received",
      "article.published",
    ];

    return h.div.class("flex flex-col gap-3").children(
      model.httpError !== null &&
        uiAlert(h, { description: model.httpError, variant: "destructive" }),
      model.issuedSecret !== null &&
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-2.5").children(
              h.p
                .class("text-ui font-medium text-foreground")
                .children(tr.t("Webhooks.secretTitle", { rotated: "false" })),
              h.p
                .class("text-ui-xs text-ink-tertiary")
                .children(tr.t("Webhooks.secretDescription")),
              h.code
                .class(
                  "hairline rounded-control bg-surface-3/60 px-3 py-2 font-mono text-ui-xs break-all text-foreground",
                )
                .children(Redacted.value(model.issuedSecret)),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiButton(h, {
                  onPress: WebhookCreateMsg.ClickedCopySecret(),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("Webhooks.copy")),
                uiButton(h, {
                  onPress: WebhookCreateMsg.ClickedDismissSecret(),
                  size: "xs",
                  variant: "brand",
                }).children(tr.t("Webhooks.done")),
              ),
            ),
          ),
        ),
      uiSettingsCard(
        h,
        uiSettingsCardBody(
          h,
          h.form
            .on("submit", () => WebhookCreateMsg.SubmittedCreate(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "webhook-url")
                    .class(labelClasses)
                    .children(tr.t("Webhooks.url")),
                  uiInput(h, {
                    id: "webhook-url",
                    onUpdate: (value) => WebhookCreateMsg.ChangedUrl({ value }),
                    placeholder: "https://example.com/webhooks/peal",
                    required: true,
                    type: "url",
                    value: model.url,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "webhook-description")
                    .class(labelClasses)
                    .children(tr.t("Webhooks.descriptionLabel")),
                  uiInput(h, {
                    id: "webhook-description",
                    onUpdate: (value) => WebhookCreateMsg.ChangedDescription({ value }),
                    type: "text",
                    value: model.description,
                  }),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class(labelClasses).children(tr.t("Webhooks.eventsLegend")),
                  uiButton(h, {
                    onPress: WebhookCreateMsg.ClickedToggleAllEvents(),
                    size: "xs",
                    variant: "ghost",
                  }).children(tr.t("Webhooks.allEvents")),
                ),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...featuredEvents.map((eventType) =>
                    uiButton(h, {
                      onPress: WebhookCreateMsg.ToggledEventType({ eventType }),
                      size: "xs",
                      variant: model.selectedEvents.includes(eventType) ? "secondary" : "outline",
                    }).children(eventType),
                  ),
                ),
              ),
              h.div.class("flex justify-end").children(
                uiButton(h, {
                  disabled:
                    model.submitting ||
                    model.url.trim() === "" ||
                    model.selectedEvents.length === 0,
                  size: "sm",
                  type: "submit",
                  variant: "brand",
                }).children(model.submitting ? tr.t("Webhooks.creating") : tr.t("Webhooks.create")),
              ),
            ),
        ),
      ),
    );
  },
});

// Secret-holding leaf for per-endpoint secret rotation.
const WebhookRotateControl = Html.component({
  events: WebhookRotateEvents,
  message: WebhookRotateMsg,
  model: Schema.Struct({
    httpError: Schema.NullOr(Schema.String),
    rotatedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    rotating: Schema.Boolean,
  }),
  name: "WebhookRotateControl",
  props: Schema.Struct({
    busy: Schema.Boolean,
    endpointId: EndpointId,
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({
    httpError: null,
    rotatedSecret: null,
    rotating: false,
  }),
  update: {
    ClickedCopySecret: ($) => {
      if ($.model.rotatedSecret === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);

      return $.run(
        copySecretCmd.make({ secret: $.model.rotatedSecret }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhook-secret-copied",
          title: tr.t("Webhooks.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedDismissSecret: ($) => $.evolve({ rotatedSecret: null }),
    ClickedRotate: ($) =>
      $.model.rotating || $.props.busy
        ? $.model
        : $.evolve({ httpError: null, rotating: true }).run(
            rotateWebhookSecretCmd.make({
              endpointId: $.props.endpointId,
              workspaceId: $.props.workspaceId,
            }),
          ),
    HttpFailed: ($, { message }) => $.evolve({ httpError: message, rotating: false }),
    SecretRotated: ($, { secret }) =>
      $.evolve({ httpError: null, rotatedSecret: secret, rotating: false }).emit(
        WebhookRotateEvents.Rotated(),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col items-end gap-2").children(
      uiButton(h, {
        disabled: model.rotating || h.props.busy,
        onPress: WebhookRotateMsg.ClickedRotate(),
        size: "xs",
        variant: "outline",
      }).children(icon(h, RefreshCw, "size-3"), tr.t("Webhooks.rotate")),
      model.httpError !== null &&
        uiAlert(h, { description: model.httpError, variant: "destructive" }),
      model.rotatedSecret !== null &&
        h.div
          .class(
            "hairline rounded-control flex w-full max-w-md flex-col gap-2 bg-surface-3/60 p-3 text-left",
          )
          .children(
            h.p
              .class("text-ui-xs font-medium text-foreground")
              .children(tr.t("Webhooks.secretTitle", { rotated: "true" })),
            h.code
              .class("font-mono text-ui-xs break-all text-foreground")
              .children(Redacted.value(model.rotatedSecret)),
            h.div.class("flex items-center gap-2").children(
              uiButton(h, {
                onPress: WebhookRotateMsg.ClickedCopySecret(),
                size: "xs",
                variant: "outline",
              }).children(icon(h, Copy, "size-3.5"), tr.t("Webhooks.copy")),
              uiButton(h, {
                onPress: WebhookRotateMsg.ClickedDismissSecret(),
                size: "xs",
                variant: "brand",
              }).children(tr.t("Webhooks.done")),
            ),
          ),
    );
  },
});

export const WebhooksSettingsPage = Html.component({
  message: WebhooksSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(WebhookCommandError),
    pendingAction: Schema.NullOr(PendingWebhookActionSchema),
    submitting: Schema.Boolean,
  }),
  name: "WebhooksSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    deliveries: {
      args: () => ({ input: {} }),
      query: WebhooksUI.List,
    },
    endpoints: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: WebhooksUI.Endpoints,
    },
  },
}).make({
  init: () => ({
    failure: null,
    pendingAction: null,
    submitting: false,
  }),
  update: {
    AllocatedTestEventId: ($, { endpointId, eventId }) => {
      const id = EventId.make(eventId);

      return $.evolve({
        failure: null,
        pendingAction: { _tag: "SendTest" as const, endpointId, eventId: id },
        submitting: true,
      }).run(
        WebhooksUI.SendTest.make({
          input: {
            endpointId,
            eventId: id,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
            onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.testSent" }),
          }),
        ),
      );
    },
    ClickedDelete: ($, { endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "Delete" as const, endpointId },
            submitting: true,
          }).run(
            WebhooksUI.DeleteEndpoint.make({
              input: {
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.deleted" }),
              }),
            ),
          ),
    ClickedLoadMoreDeliveries: ($) => $.loadMore("deliveries"),
    ClickedResendDelivery: ($, { deliveryId, endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "Resend" as const, deliveryId, endpointId },
            submitting: true,
          }).run(
            WebhooksUI.ResendDelivery.make({
              input: {
                deliveryId,
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.sentAgain" }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.pendingAction;

      if ($.model.submitting || action === null) {
        return $.model;
      }

      const workspaceId = WorkspaceId.make($.props.workspaceId);

      switch (action._tag) {
        case "Toggle":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.UpdateEndpoint.make({
              commandId,
              input: { enabled: action.enabled, endpointId: action.endpointId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({
                    toastKey: action.enabled ? "Webhooks.turnedOn" : "Webhooks.turnedOff",
                  }),
              }),
            ),
          );

        case "Delete":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.DeleteEndpoint.make({
              commandId,
              input: { endpointId: action.endpointId, workspaceId },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.deleted" }),
              }),
            ),
          );

        case "SendTest":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.SendTest.make({
              commandId,
              input: {
                endpointId: action.endpointId,
                eventId: action.eventId,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () => WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.testSent" }),
              }),
            ),
          );

        case "Resend":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.ResendDelivery.make({
              commandId,
              input: {
                deliveryId: action.deliveryId,
                endpointId: action.endpointId,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({ toastKey: "Webhooks.sentAgain" }),
              }),
            ),
          );
      }
    },
    ClickedRetryRead: ($) =>
      $.run(retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClickedSendTest: ($, { endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            AllocateIdCommand.make({ prefix: "evt" }).pipe(
              Command.map((eventId) =>
                WebhooksSettingsMsg.AllocatedTestEventId({ endpointId, eventId }),
              ),
            ),
          ),
    ClickedToggleEnabled: ($, { enabled, endpointId }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: { _tag: "Toggle" as const, enabled, endpointId },
            submitting: true,
          }).run(
            WebhooksUI.UpdateEndpoint.make({
              input: {
                enabled,
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: () =>
                  WebhooksSettingsMsg.CommandDone({
                    toastKey: enabled ? "Webhooks.turnedOn" : "Webhooks.turnedOff",
                  }),
              }),
            ),
          ),
    CommandDone: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ failure: null, pendingAction: null, submitting: false }).run(
        retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhooks-action-done",
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    CommandFailed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    EndpointMutatedExternally: ($) =>
      $.run(retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.endpoints);
    const deliveriesFailure = readFailureOf(h.queries.deliveries);

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => WebhooksSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("Webhooks.description"),
          title: tr.t("Webhooks.createTitle"),
        },
        WebhookCreateSection(h, {
          key: `webhook-create-${h.props.workspaceId}`,
          onEmit: (event) =>
            event._tag === "Created" ? WebhooksSettingsMsg.EndpointMutatedExternally() : undefined,
          props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
        }),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Webhooks.listTitle") },
        Option.match(AsyncResult.value(h.queries.endpoints), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.endpoints)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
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
                  endpointId: EndpointId.make(endpointId),
                })),
            });

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.endpoints) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              items.length === 0
                ? uiEmptyState(h, { title: tr.t("Webhooks.empty") })
                : uiListFrame(
                    h,
                    ...items.map((ep) => {
                      const isEnabled = ep.status._tag === "Enabled";

                      return h.div
                        .key(ep.endpointId)
                        .class(
                          "flex min-h-15 flex-col gap-2.5 px-4 py-3 text-ui sm:flex-row sm:items-center sm:justify-between",
                        )
                        .children(
                          h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                            h.div.class("flex flex-wrap items-center gap-2").children(
                              h.span
                                .class("truncate font-mono text-ui-xs text-foreground")
                                .children(ep.url),
                              uiBadge(
                                h,
                                tr.t("Webhooks.status", {
                                  enabled: isEnabled ? "true" : "false",
                                }),
                                isEnabled ? "secondary" : "outline",
                              ),
                            ),
                            ep.description !== "" &&
                              h.span
                                .class("truncate text-ui-xs text-ink-tertiary")
                                .children(ep.description),
                          ),
                          h.div.class("flex shrink-0 flex-wrap items-center gap-1.5").children(
                            uiButton(h, {
                              disabled: model.submitting || !isEnabled,
                              onPress: WebhooksSettingsMsg.ClickedSendTest({
                                endpointId: ep.endpointId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(icon(h, Send, "size-3"), tr.t("Webhooks.sendTest")),
                            WebhookRotateControl(h, {
                              key: `webhook-rotate-${ep.endpointId}`,
                              onEmit: (event) =>
                                event._tag === "Rotated"
                                  ? WebhooksSettingsMsg.EndpointMutatedExternally()
                                  : undefined,
                              props: {
                                busy: model.submitting,
                                endpointId: ep.endpointId,
                                locale: h.props.locale,
                                workspaceId: h.props.workspaceId,
                              },
                            }),
                            uiButton(h, {
                              disabled: model.submitting,
                              onPress: WebhooksSettingsMsg.ClickedToggleEnabled({
                                enabled: !isEnabled,
                                endpointId: ep.endpointId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(
                              isEnabled ? tr.t("Webhooks.turnOff") : tr.t("Webhooks.turnOn"),
                            ),
                            uiButton(h, {
                              ariaLabel: tr.t("Webhooks.delete"),
                              disabled: model.submitting,
                              onPress: WebhooksSettingsMsg.ClickedDelete({
                                endpointId: ep.endpointId,
                              }),
                              size: "xs",
                              variant: "ghost",
                            }).children(icon(h, Trash2, "size-3.5")),
                          ),
                        );
                    }),
                  ),
            );
          },
        }),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Webhooks.columnEvent") },
        Option.match(AsyncResult.value(h.queries.deliveries), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.deliveries)
              ? readFailureAlert(h, deliveriesFailure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (page) =>
            h.div.class("flex flex-col gap-3").children(
              page.items.length === 0
                ? uiEmptyState(h, { title: tr.t("Webhooks.notAttempted") })
                : uiListFrame(
                    h,
                    ...page.items.map((row) => {
                      const lastAttempt = row.attempts[row.attempts.length - 1];
                      const statusText = tr.t("Webhooks.deliveryStatus", { status: row.status });
                      const answerText =
                        lastAttempt === undefined
                          ? tr.t("Webhooks.notAttempted")
                          : lastAttempt.outcome._tag === "Answered"
                            ? tr.t("Webhooks.answerStatus", {
                                status: lastAttempt.outcome.status,
                              })
                            : tr.t("Webhooks.attemptError", {
                                error: lastAttempt.outcome.reason,
                              });

                      return h.div
                        .key(row.deliveryId)
                        .class(
                          "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                        )
                        .children(
                          h.div
                            .class("flex min-w-0 flex-1 flex-col gap-0.5")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center gap-2")
                                .children(
                                  h.span
                                    .class("font-mono text-ui-xs text-foreground")
                                    .children(row.type),
                                  uiBadge(
                                    h,
                                    statusText,
                                    row.status === "failed" ? "destructive" : "secondary",
                                  ),
                                ),
                              h.span
                                .class("text-ui-xs text-ink-tertiary")
                                .children(
                                  `${answerText} · ${formatMediumDate(h.props.locale, row.createdAt)}`,
                                ),
                            ),
                          row.status !== "pending" &&
                            uiButton(h, {
                              disabled: model.submitting,
                              onPress: WebhooksSettingsMsg.ClickedResendDelivery({
                                deliveryId: row.deliveryId,
                                endpointId: row.endpointId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(tr.t("Webhooks.sendAgain")),
                        );
                    }),
                  ),
              page.more._tag === "Available" &&
                h.div.class("flex justify-center").children(
                  uiButton(h, {
                    disabled: h.queries.deliveries.waiting,
                    onPress: WebhooksSettingsMsg.ClickedLoadMoreDeliveries(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("Webhooks.loadMore")),
                ),
            ),
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Tags Settings (/settings/tags) — Create / Rename / Recolor / Delete
// ---------------------------------------------------------------------------

const retryShelfCmd = Command.make(
  "Settings/RetryShelf",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => PublishingUI.Shelf.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const TagRowError = Schema.Union([PublishingUI.ChangeTag.error, PublishingUI.RemoveTag.error]);

const TagRowMsg = UiSchema.TaggedEnum({
  ChangedColour: { colour: Colour },
  ChangedName: { value: Schema.String },
  ClickedCancelEdit: {},
  ClickedDelete: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStartEdit: { colour: Colour, name: Schema.String },
  Done: { toastKey: Schema.String },
  Failed: { failure: TagRowError },
  SubmittedEdit: {},
});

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

const TagCardRow = Html.component({
  message: TagRowMsg,
  model: Schema.Struct({
    editColour: Colour,
    editing: Schema.Boolean,
    editName: Schema.String,
    failure: Schema.NullOr(TagRowError),
    lastAction: Schema.NullOr(Schema.Literals(["change", "remove"])),
    submitting: Schema.Boolean,
  }),
  name: "TagCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    tagId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: TagId.make(props.tagId) }),
      query: PublishingUI.TagCard,
    },
  },
}).make({
  init: () => ({
    editColour: "blue" as const,
    editing: false,
    editName: "",
    failure: null,
    lastAction: null,
    submitting: false,
  }),
  update: {
    ChangedColour: ($, { colour }) => $.evolve({ editColour: colour, failure: null }),
    ChangedName: ($, { value }) => $.evolve({ editName: value, failure: null }),
    ClickedCancelEdit: ($) => $.evolve({ editing: false, failure: null }),
    ClickedDelete: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "remove" as const, submitting: true }).run(
            PublishingUI.RemoveTag.make({
              input: { tagId: TagId.make($.props.tagId) },
            }).pipe(
              Command.match({
                onFailure: (failure) => TagRowMsg.Failed({ failure }),
                onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.deleted" }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "remove") {
        return $.evolve({ failure: null, submitting: true }).run(
          PublishingUI.RemoveTag.make({
            commandId,
            input: { tagId: TagId.make($.props.tagId) },
          }).pipe(
            Command.match({
              onFailure: (failure) => TagRowMsg.Failed({ failure }),
              onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.deleted" }),
            }),
          ),
        );
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.ChangeTag.make({
          commandId,
          input: {
            colour: $.model.editColour,
            name: $.model.editName.trim(),
            tagId: TagId.make($.props.tagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagRowMsg.Failed({ failure }),
            onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.saved" }),
          }),
        ),
      );
    },
    ClickedStartEdit: ($, { colour, name }) =>
      $.evolve({ editColour: colour, editing: true, editName: name, failure: null }),
    Done: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        editing: false,
        failure: null,
        lastAction: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `tag-row-${$.props.tagId}`,
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    SubmittedEdit: ($) =>
      $.model.submitting || $.model.editName.trim() === ""
        ? $.model
        : $.evolve({ failure: null, lastAction: "change" as const, submitting: true }).run(
            PublishingUI.ChangeTag.make({
              input: {
                colour: $.model.editColour,
                name: $.model.editName.trim(),
                tagId: TagId.make($.props.tagId),
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => TagRowMsg.Failed({ failure }),
                onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.saved" }),
              }),
            ),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const kept = Option.flatMap(AsyncResult.value(h.queries.card), (snapshot) =>
      Option.filter(snapshot.state, (s) => s._tag === "Kept"),
    );

    if (Option.isNone(kept)) {
      return h.div.class("hidden");
    }

    const name = kept.value.name;
    const colour = kept.value.colour;
    const colourOptions = Colour.literals.map((c) => ({
      label: tr.t("Tags.colourName", { colour: c }),
      value: c,
    }));

    return h.div.class("flex min-h-15 flex-col gap-2 px-4 py-3 text-ui").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => TagRowMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      model.editing
        ? h.form
            .on("submit", () => TagRowMsg.SubmittedEdit(), { preventDefault: true })
            .class("flex flex-wrap items-center gap-2")
            .children(
              uiInput(h, {
                className: "min-w-36 flex-1",
                onUpdate: (value) => TagRowMsg.ChangedName({ value }),
                required: true,
                type: "text",
                value: model.editName,
              }),
              uiNativeSelect(h, {
                ariaLabel: tr.t("Tags.colour"),
                className: "w-32",
                onChange: (value) =>
                  TagRowMsg.ChangedColour({
                    colour: Option.getOrElse(decodeColour(value), () => model.editColour),
                  }),
                options: colourOptions,
                value: model.editColour,
              }),
              uiButton(h, {
                disabled: model.submitting || model.editName.trim() === "",
                size: "xs",
                type: "submit",
                variant: "brand",
              }).children(tr.t("Tags.save")),
              uiButton(h, {
                disabled: model.submitting,
                onPress: TagRowMsg.ClickedCancelEdit(),
                size: "xs",
                variant: "ghost",
              }).children(tr.t("TwoStep.cancel")),
            )
        : h.div.class("flex items-center justify-between gap-3").children(
            uiTag(h, name, validTagColour(colour)),
            h.div.class("flex items-center gap-1.5").children(
              uiButton(h, {
                ariaLabel: tr.t("Tags.edit"),
                disabled: model.submitting,
                onPress: TagRowMsg.ClickedStartEdit({ colour, name }),
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Pencil, "size-3.5")),
              uiButton(h, {
                ariaLabel: tr.t("Tags.deleteTitle", { name }),
                disabled: model.submitting,
                onPress: TagRowMsg.ClickedDelete(),
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Trash2, "size-3.5")),
            ),
          ),
    );
  },
});

const TagsSettingsMsg = UiSchema.TaggedEnum({
  AllocatedTagId: { tagId: Schema.String },
  ChangedColour: { colour: Colour },
  ChangedName: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Created: {},
  CreateFailed: { failure: PublishingUI.CreateTag.error },
  SubmittedCreate: {},
});

export const TagsSettingsPage = Html.component({
  message: TagsSettingsMsg,
  model: Schema.Struct({
    colour: Colour,
    failure: Schema.NullOr(PublishingUI.CreateTag.error),
    name: Schema.String,
    pendingTagId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "TagsSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({
    colour: "blue" as const,
    failure: null,
    name: "",
    pendingTagId: null,
    submitting: false,
  }),
  update: {
    AllocatedTagId: ($, { tagId }) =>
      $.evolve({ pendingTagId: tagId, submitting: true }).run(
        PublishingUI.CreateTag.make({
          input: {
            colour: $.model.colour,
            name: $.model.name.trim(),
            tagId: TagId.make(tagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagsSettingsMsg.CreateFailed({ failure }),
            onSuccess: () => TagsSettingsMsg.Created(),
          }),
        ),
      ),
    ChangedColour: ($, { colour }) => $.evolve({ colour, failure: null }),
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.submitting || $.model.pendingTagId === null
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            PublishingUI.CreateTag.make({
              commandId,
              input: {
                colour: $.model.colour,
                name: $.model.name.trim(),
                tagId: TagId.make($.model.pendingTagId),
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => TagsSettingsMsg.CreateFailed({ failure }),
                onSuccess: () => TagsSettingsMsg.Created(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Created: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        name: "",
        pendingTagId: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: "tag-created",
          title: tr.t("Tags.created"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    CreateFailed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    SubmittedCreate: ($) => {
      const trimmed = $.model.name.trim();

      if ($.model.submitting || trimmed === "" || trimmed.length > maxTagNameLength) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "tag" }).pipe(
          Command.map((tagId) => TagsSettingsMsg.AllocatedTagId({ tagId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.shelf);
    const colourOptions = Colour.literals.map((c) => ({
      label: tr.t("Tags.colourName", { colour: c }),
      value: c,
    }));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => TagsSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("Tags.description"),
          title: tr.t("Tags.createTitle"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => TagsSettingsMsg.SubmittedCreate(), { preventDefault: true })
              .class("flex flex-wrap items-end gap-2.5")
              .children(
                h.div.class("flex min-w-44 flex-1 flex-col gap-1").children(
                  h.label.attr("for", "tag-name").class(labelClasses).children(tr.t("Tags.name")),
                  uiInput(h, {
                    id: "tag-name",
                    onUpdate: (value) => TagsSettingsMsg.ChangedName({ value }),
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                ),
                h.div.class("flex w-32 flex-col gap-1").children(
                  h.label
                    .attr("for", "tag-colour")
                    .class(labelClasses)
                    .children(tr.t("Tags.colour")),
                  uiNativeSelect(h, {
                    id: "tag-colour",
                    onChange: (value) =>
                      TagsSettingsMsg.ChangedColour({
                        colour: Option.getOrElse(decodeColour(value), () => "blue" as const),
                      }),
                    options: colourOptions,
                    value: model.colour,
                  }),
                ),
                uiButton(h, {
                  disabled: model.submitting || model.name.trim() === "",
                  size: "sm",
                  type: "submit",
                  variant: "brand",
                }).children(
                  icon(h, Plus, "size-3.5"),
                  model.submitting ? tr.t("Tags.creating") : tr.t("Tags.create"),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Tags.listTitle") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: TagsSettingsMsg.ClickedRetryRead(),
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
                  onRetry: TagsSettingsMsg.ClickedRetryRead(),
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
                        props: {
                          locale: h.props.locale,
                          tagId,
                          workspaceId: h.props.workspaceId,
                        },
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

// ---------------------------------------------------------------------------
// Notification Preferences (/settings/notifications)
// ---------------------------------------------------------------------------

const retryChoicesCmd = Command.make(
  "Settings/RetryChoices",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => NotificationsUI.Choices.invalidate({ key: UserId.make(userId) }),
);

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
    locale: LocaleSchema,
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
// Account Preferences (Language switcher) & Account Profile / Security (2FA + Sessions)
// ---------------------------------------------------------------------------

const PreferencesMsg = UiSchema.TaggedEnum({
  ChangedLanguage: { language: LocaleSchema },
});

const saveLanguageCmd = Command.make(
  "Preferences/SaveLanguage",
  {
    args: Schema.Struct({
      language: LocaleSchema,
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
    language: LocaleSchema,
  }),
  name: "AccountPreferencesPage",
  props: Schema.Struct({
    locale: LocaleSchema,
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
          h.span.class("text-ui text-foreground").children(options.user.name),
        ),
        uiSettingsRow(
          h,
          { label: tr.t("AccountSettings.profile.email") },
          h.span.class("text-ui text-foreground").children(options.user.email),
        ),
      ),
    ),
  );
};

const AccountSecuritySession = Schema.Struct({
  id: Schema.String,
  token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  userAgent: Schema.NullOr(Schema.String),
});

const TwoFactorPhaseSchema = Schema.Literals([
  "idle",
  "enrolling",
  "verifying",
  "codes",
  "disabling",
]);

const extractTotpSecret = (uri: string): string => {
  try {
    const parsed = new URL(uri);

    return parsed.searchParams.get("secret") ?? uri;
  } catch {
    return uri;
  }
};

const AccountTwoFactorMsg = UiSchema.TaggedEnum({
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  ChangedTotpCode: { value: Schema.Redacted(Schema.String) },
  ClickedCancelTwoFactor: {},
  ClickedCopyRecoveryCodes: {},
  ClickedCopyTotpKey: {},
  ClickedDoneRecoveryCodes: {},
  ClickedStartDisableTwoFactor: {},
  ClickedStartEnableTwoFactor: {},
  SubmittedDisableTwoFactor: {},
  SubmittedEnableTwoFactor: {},
  SubmittedVerifyTotp: {},
  TwoFactorDisabled: {},
  TwoFactorEnrolled: {
    backupCodes: Schema.String.pipe(Schema.Redacted, Schema.Array),
    totpUri: Schema.Redacted(Schema.String),
  },
  TwoFactorFailed: { message: Schema.String },
  TwoFactorVerified: {},
});

const AccountSessionsMsg = UiSchema.TaggedEnum({
  ClickedRevokeOne: { id: Schema.String, token: Schema.Redacted(Schema.String) },
  ClickedRevokeOthers: {},
  ClickedSignInAgain: {},
  Loaded: {
    fresh: Schema.Boolean,
    sessions: Schema.Array(AccountSecuritySession),
  },
  RevokedOne: { id: Schema.String },
  RevokedOthers: {},
  RevokeFailed: { message: Schema.String },
});

const refreshSessionCmd = Command.make("AccountSecurity/RefreshSession", {}, () =>
  CurrentSessionQuery.invalidate({}),
);

const loadSessionsCmd = Command.make("AccountSecurity/Load", {}, () =>
  Effect.tryPromise({
    catch: () => "Failed",
    try: async () => {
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

        return AccountSessionsMsg.Loaded({ fresh, sessions: [] });
      }

      const list = Array.isArray(res.data)
        ? res.data.map((s) => ({
            id: String(s.id ?? ""),
            token: typeof s.token === "string" ? Redacted.make(s.token) : null,
            userAgent: typeof s.userAgent === "string" ? s.userAgent : null,
          }))
        : [];

      return AccountSessionsMsg.Loaded({ fresh: true, sessions: list });
    },
  }).pipe(Effect.orElseSucceed(() => AccountSessionsMsg.Loaded({ fresh: true, sessions: [] }))),
);

const revokeOtherSessionsCmd = Command.make("AccountSecurity/RevokeOthers", {}, () =>
  Effect.tryPromise({
    catch: (cause) => (cause instanceof Error ? cause.message : "Failed"),
    try: async () => {
      const res = await authClient.revokeOtherSessions();

      return res.error
        ? AccountSessionsMsg.RevokeFailed({
            message: res.error.message ?? "Failed",
          })
        : AccountSessionsMsg.RevokedOthers();
    },
  }).pipe(Effect.catch((message) => Effect.succeed(AccountSessionsMsg.RevokeFailed({ message })))),
);

const revokeOneSessionCmd = Command.make(
  "AccountSecurity/RevokeOne",
  { args: Schema.Struct({ id: Schema.String, token: Schema.Redacted(Schema.String) }) },
  ({ id, token }) =>
    Effect.tryPromise({
      catch: (cause) => (cause instanceof Error ? cause.message : "Failed"),
      try: async () => {
        const res = await authClient.revokeSession({ token: Redacted.value(token) });

        return res.error
          ? AccountSessionsMsg.RevokeFailed({
              message: res.error.message ?? "Failed",
            })
          : AccountSessionsMsg.RevokedOne({ id });
      },
    }).pipe(
      Effect.catch((message) => Effect.succeed(AccountSessionsMsg.RevokeFailed({ message }))),
    ),
);

const enableTwoFactorCmd = Command.make(
  "AccountSecurity/EnableTwoFactor",
  { args: Schema.Struct({ password: Schema.Redacted(Schema.String) }) },
  ({ password }) =>
    Effect.tryPromise({
      catch: (cause) => (cause instanceof Error ? cause.message : "Failed"),
      try: async () => {
        const res = await authClient.twoFactor.enable({
          password: Redacted.value(password),
        });

        if (res.error || !res.data || !("totpURI" in res.data)) {
          return AccountTwoFactorMsg.TwoFactorFailed({
            message: res.error?.message ?? "Failed",
          });
        }

        return AccountTwoFactorMsg.TwoFactorEnrolled({
          backupCodes: res.data.backupCodes.map((code) => Redacted.make(code)),
          totpUri: Redacted.make(res.data.totpURI),
        });
      },
    }).pipe(
      Effect.catch((message) => Effect.succeed(AccountTwoFactorMsg.TwoFactorFailed({ message }))),
    ),
);

const verifyTotpCmd = Command.make(
  "AccountSecurity/VerifyTotp",
  { args: Schema.Struct({ code: Schema.Redacted(Schema.String) }) },
  ({ code }) =>
    Effect.tryPromise({
      catch: (cause) => (cause instanceof Error ? cause.message : "Failed"),
      try: async () => {
        const res = await authClient.twoFactor.verifyTotp({
          code: Redacted.value(code).trim(),
        });

        return res.error
          ? AccountTwoFactorMsg.TwoFactorFailed({
              message: res.error.message ?? "Failed",
            })
          : AccountTwoFactorMsg.TwoFactorVerified();
      },
    }).pipe(
      Effect.catch((message) => Effect.succeed(AccountTwoFactorMsg.TwoFactorFailed({ message }))),
    ),
);

const disableTwoFactorCmd = Command.make(
  "AccountSecurity/DisableTwoFactor",
  { args: Schema.Struct({ password: Schema.Redacted(Schema.String) }) },
  ({ password }) =>
    Effect.tryPromise({
      catch: (cause) => (cause instanceof Error ? cause.message : "Failed"),
      try: async () => {
        const res = await authClient.twoFactor.disable({
          password: Redacted.value(password),
        });

        return res.error
          ? AccountTwoFactorMsg.TwoFactorFailed({
              message: res.error.message ?? "Failed",
            })
          : AccountTwoFactorMsg.TwoFactorDisabled();
      },
    }).pipe(
      Effect.catch((message) => Effect.succeed(AccountTwoFactorMsg.TwoFactorFailed({ message }))),
    ),
);

const signInAgainCmd = Command.make(
  "AccountSecurity/SignInAgain",
  { args: Schema.Struct({ next: Schema.String }) },
  ({ next }) =>
    Effect.sync(() => {
      loadAnew(`/login?next=${encodeURIComponent(next)}`);
    }),
);

// Secret-holding leaf for two-step verification so AccountSecurityPage and CurrentSessionQuery hydrate on SSR.
const AccountTwoFactorCard = Html.component({
  message: AccountTwoFactorMsg,
  model: Schema.Struct({
    backupCodes: Schema.String.pipe(Schema.Redacted, Schema.Array),
    password: Schema.Redacted(Schema.String),
    totpCode: Schema.Redacted(Schema.String),
    totpUri: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    twoFactorBusy: Schema.Boolean,
    twoFactorError: Schema.NullOr(Schema.String),
    twoFactorOverride: Schema.NullOr(Schema.Boolean),
    twoFactorPhase: TwoFactorPhaseSchema,
  }),
  name: "AccountTwoFactorCard",
  props: Schema.Struct({
    initialEnabled: Schema.Boolean,
    locale: LocaleSchema,
  }),
}).make({
  init: () => ({
    backupCodes: [],
    password: Redacted.make(""),
    totpCode: Redacted.make(""),
    totpUri: null,
    twoFactorBusy: false,
    twoFactorError: null,
    twoFactorOverride: null,
    twoFactorPhase: "idle" as const,
  }),
  update: {
    ChangedPassword: ($, { value }) => $.evolve({ password: value, twoFactorError: null }),
    ChangedTotpCode: ($, { value }) => $.evolve({ totpCode: value, twoFactorError: null }),
    ClickedCancelTwoFactor: ($) =>
      $.evolve({
        backupCodes: [],
        password: Redacted.make(""),
        totpCode: Redacted.make(""),
        totpUri: null,
        twoFactorError: null,
        twoFactorPhase: "idle" as const,
      }),
    ClickedCopyRecoveryCodes: ($) => {
      const tr = createTranslator($.props.locale);
      const joined = $.model.backupCodes.map((c) => Redacted.value(c)).join("\n");

      return $.run(
        copySecretCmd.make({ secret: Redacted.make(joined) }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "recovery-codes-copied",
          title: tr.t("TwoStep.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedCopyTotpKey: ($) => {
      if ($.model.totpUri === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);
      const key = $.model.totpUri.pipe(Redacted.value, extractTotpSecret);

      return $.run(
        copySecretCmd.make({ secret: Redacted.make(key) }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "totp-key-copied",
          title: tr.t("TwoStep.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedDoneRecoveryCodes: ($) =>
      $.evolve({
        backupCodes: [],
        totpUri: null,
        twoFactorPhase: "idle" as const,
      }),
    ClickedStartDisableTwoFactor: ($) =>
      $.evolve({
        password: Redacted.make(""),
        twoFactorError: null,
        twoFactorPhase: "disabling" as const,
      }),
    ClickedStartEnableTwoFactor: ($) =>
      $.evolve({
        password: Redacted.make(""),
        totpCode: Redacted.make(""),
        twoFactorError: null,
        twoFactorPhase: "enrolling" as const,
      }),
    SubmittedDisableTwoFactor: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.password).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            disableTwoFactorCmd.make({ password: $.model.password }),
          ),
    SubmittedEnableTwoFactor: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.password).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            enableTwoFactorCmd.make({ password: $.model.password }),
          ),
    SubmittedVerifyTotp: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.totpCode).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            verifyTotpCmd.make({ code: $.model.totpCode }),
          ),
    TwoFactorDisabled: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        backupCodes: [],
        password: Redacted.make(""),
        totpUri: null,
        twoFactorBusy: false,
        twoFactorError: null,
        twoFactorOverride: false,
        twoFactorPhase: "idle" as const,
      }).run(
        refreshSessionCmd.make().pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "two-factor-disabled",
          title: tr.t("TwoStep.turnedOff"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    TwoFactorEnrolled: ($, { backupCodes, totpUri }) =>
      $.evolve({
        backupCodes,
        password: Redacted.make(""),
        totpCode: Redacted.make(""),
        totpUri,
        twoFactorBusy: false,
        twoFactorError: null,
        twoFactorPhase: "verifying" as const,
      }),
    TwoFactorFailed: ($, { message }) =>
      $.evolve({ twoFactorBusy: false, twoFactorError: message }),
    TwoFactorVerified: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        totpCode: Redacted.make(""),
        twoFactorBusy: false,
        twoFactorError: null,
        twoFactorOverride: true,
        twoFactorPhase: $.model.backupCodes.length > 0 ? ("codes" as const) : ("idle" as const),
      }).run(
        refreshSessionCmd.make().pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "two-factor-enabled",
          title: tr.t("TwoStep.turnedOn"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const twoFactorOn = model.twoFactorOverride ?? h.props.initialEnabled;

    return h.div.class("flex flex-col gap-3").children(
      model.twoFactorError !== null &&
        uiAlert(h, { description: model.twoFactorError, variant: "destructive" }),
      uiSettingsCard(
        h,
        model.twoFactorPhase === "idle" &&
          uiSettingsRow(
            h,
            {
              description: twoFactorOn ? tr.t("TwoStep.on") : tr.t("TwoStep.off"),
              label: tr.t("TwoStep.title"),
            },
            h.div.class("flex items-center gap-2").children(
              uiBadge(
                h,
                twoFactorOn ? tr.t("TwoStep.on") : tr.t("TwoStep.off"),
                twoFactorOn ? "secondary" : "outline",
              ),
              twoFactorOn
                ? uiButton(h, {
                    onPress: AccountTwoFactorMsg.ClickedStartDisableTwoFactor(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("TwoStep.turnOff"))
                : uiButton(h, {
                    onPress: AccountTwoFactorMsg.ClickedStartEnableTwoFactor(),
                    size: "sm",
                    variant: "brand",
                  }).children(tr.t("TwoStep.turnOn")),
            ),
          ),
        model.twoFactorPhase === "enrolling" &&
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AccountTwoFactorMsg.SubmittedEnableTwoFactor(), {
                preventDefault: true,
              })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "two-factor-password")
                    .class(labelClasses)
                    .children(tr.t("TwoStep.password")),
                  h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("TwoStep.passwordHint")),
                  uiInput(h, {
                    id: "two-factor-password",
                    onUpdate: (value) =>
                      AccountTwoFactorMsg.ChangedPassword({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.password),
                  }),
                ),
                h.div.class("flex items-center justify-end gap-2").children(
                  uiButton(h, {
                    disabled: model.twoFactorBusy,
                    onPress: AccountTwoFactorMsg.ClickedCancelTwoFactor(),
                    size: "sm",
                    variant: "ghost",
                  }).children(tr.t("TwoStep.cancel")),
                  uiButton(h, {
                    disabled: model.twoFactorBusy || Redacted.value(model.password).trim() === "",
                    size: "sm",
                    type: "submit",
                    variant: "brand",
                  }).children(
                    model.twoFactorBusy ? tr.t("TwoStep.pending") : tr.t("TwoStep.continue"),
                  ),
                ),
              ),
          ),
        model.twoFactorPhase === "verifying" &&
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AccountTwoFactorMsg.SubmittedVerifyTotp(), {
                preventDefault: true,
              })
              .class("flex flex-col gap-3")
              .children(
                h.p.class("text-ui text-ink-secondary").children(tr.t("TwoStep.scan")),
                model.totpUri !== null &&
                  h.div.class("flex flex-col gap-1.5").children(
                    h.span.class(labelClasses).children(tr.t("TwoStep.key")),
                    h.div.class("flex items-center gap-2").children(
                      h.code
                        .class(
                          "hairline flex-1 rounded-control bg-surface-3/60 px-3 py-1.5 font-mono text-ui-xs break-all text-foreground",
                        )
                        .children(model.totpUri.pipe(Redacted.value, extractTotpSecret)),
                      uiButton(h, {
                        onPress: AccountTwoFactorMsg.ClickedCopyTotpKey(),
                        size: "xs",
                        variant: "outline",
                      }).children(icon(h, Copy, "size-3.5"), tr.t("TwoStep.copy")),
                    ),
                  ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "two-factor-code")
                    .class(labelClasses)
                    .children(tr.t("TwoStep.enterCode")),
                  uiInput(h, {
                    id: "two-factor-code",
                    onUpdate: (value) =>
                      AccountTwoFactorMsg.ChangedTotpCode({ value: Redacted.make(value) }),
                    placeholder: "123456",
                    required: true,
                    type: "text",
                    value: Redacted.value(model.totpCode),
                  }),
                ),
                h.div.class("flex items-center justify-end gap-2").children(
                  uiButton(h, {
                    disabled: model.twoFactorBusy,
                    onPress: AccountTwoFactorMsg.ClickedCancelTwoFactor(),
                    size: "sm",
                    variant: "ghost",
                  }).children(tr.t("TwoStep.cancel")),
                  uiButton(h, {
                    disabled: model.twoFactorBusy || Redacted.value(model.totpCode).trim() === "",
                    size: "sm",
                    type: "submit",
                    variant: "brand",
                  }).children(
                    model.twoFactorBusy ? tr.t("TwoStep.verifying") : tr.t("TwoStep.verify"),
                  ),
                ),
              ),
          ),
        model.twoFactorPhase === "codes" &&
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-3").children(
              h.p
                .class("text-ui font-medium text-foreground")
                .children(tr.t("TwoStep.recoveryTitle")),
              h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("TwoStep.recoveryAbout")),
              h.div.class("grid grid-cols-2 gap-1.5").children(
                ...model.backupCodes.map((code, idx) =>
                  h.code
                    .key(`recovery-${String(idx)}`)
                    .class(
                      "hairline rounded-control bg-surface-3/60 px-2.5 py-1.5 text-center font-mono text-ui-xs text-foreground",
                    )
                    .children(Redacted.value(code)),
                ),
              ),
              h.div.class("flex items-center justify-end gap-2").children(
                uiButton(h, {
                  onPress: AccountTwoFactorMsg.ClickedCopyRecoveryCodes(),
                  size: "sm",
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("TwoStep.copy")),
                uiButton(h, {
                  onPress: AccountTwoFactorMsg.ClickedDoneRecoveryCodes(),
                  size: "sm",
                  variant: "brand",
                }).children(tr.t("TwoStep.recoverySaved")),
              ),
            ),
          ),
        model.twoFactorPhase === "disabling" &&
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AccountTwoFactorMsg.SubmittedDisableTwoFactor(), {
                preventDefault: true,
              })
              .class("flex flex-col gap-3")
              .children(
                h.p
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("TwoStep.turnOffTitle")),
                h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("TwoStep.turnOffAbout")),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "two-factor-disable-password")
                    .class(labelClasses)
                    .children(tr.t("TwoStep.password")),
                  uiInput(h, {
                    id: "two-factor-disable-password",
                    onUpdate: (value) =>
                      AccountTwoFactorMsg.ChangedPassword({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.password),
                  }),
                ),
                h.div.class("flex items-center justify-end gap-2").children(
                  uiButton(h, {
                    disabled: model.twoFactorBusy,
                    onPress: AccountTwoFactorMsg.ClickedCancelTwoFactor(),
                    size: "sm",
                    variant: "ghost",
                  }).children(tr.t("TwoStep.cancel")),
                  uiButton(h, {
                    disabled: model.twoFactorBusy || Redacted.value(model.password).trim() === "",
                    size: "sm",
                    type: "submit",
                    variant: "destructive",
                  }).children(
                    model.twoFactorBusy ? tr.t("TwoStep.pending") : tr.t("TwoStep.turnOff"),
                  ),
                ),
              ),
          ),
      ),
    );
  },
});

// Secret-holding leaf for active device sessions so bearer tokens stay Redacted out of
// browser history and DevTools logs while AccountSecurityPage hydrates cleanly on SSR.
const AccountSessionsCard = Html.component({
  message: AccountSessionsMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    fresh: Schema.Boolean,
    loaded: Schema.Boolean,
    revoking: Schema.Boolean,
    sessions: Schema.Array(AccountSecuritySession),
  }),
  name: "AccountSessionsCard",
  props: Schema.Struct({
    locale: LocaleSchema,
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
    ClickedRevokeOne: ($, { id, token }) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(revokeOneSessionCmd.make({ id, token })),
    ClickedRevokeOthers: ($) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(revokeOtherSessionsCmd.make()),
    ClickedSignInAgain: ($) =>
      $.run(signInAgainCmd.make({ next: $.props.pathname }).pipe(Command.asNoop)),
    Loaded: ($, { fresh, sessions }) => $.evolve({ fresh, loaded: true, sessions }),
    RevokedOne: ($, { id }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        revoking: false,
        sessions: $.model.sessions.filter((s) => s.id !== id),
      }).run(
        ShowToastCommand.make({
          id: "session-revoked",
          title: tr.t("AccountSettings.sessions.revoked"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    RevokedOthers: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ revoking: false }).run(
        loadSessionsCmd.make(),
        ShowToastCommand.make({
          id: "sessions-revoked",
          title: tr.t("AccountSettings.sessions.othersRevoked"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    RevokeFailed: ($, { message }) => $.evolve({ error: message, revoking: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-3").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      uiSettingsCard(
        h,
        !model.loaded
          ? uiSettingsCardBody(h, uiSkeleton(h, "h-16 w-full"))
          : !model.fresh
            ? uiSettingsCardBody(
                h,
                h.div.class("flex flex-col gap-3").children(
                  h.p
                    .class("text-ui text-ink-tertiary")
                    .children(tr.t("AccountSettings.sessions.notFresh")),
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    uiButton(h, {
                      onPress: AccountSessionsMsg.ClickedSignInAgain(),
                      size: "sm",
                      variant: "brand",
                    }).children(tr.t("AccountSettings.sessions.signInAgain")),
                    uiButton(h, {
                      disabled: model.revoking,
                      onPress: AccountSessionsMsg.ClickedRevokeOthers(),
                      size: "sm",
                      variant: "outline",
                    }).children(tr.t("AccountSettings.sessions.revokeOthers")),
                  ),
                ),
              )
            : h.div.class("flex flex-col").children(
                uiSettingsRow(
                  h,
                  { label: tr.t("AccountSettings.sessions.current") },
                  uiButton(h, {
                    disabled: model.revoking,
                    onPress: AccountSessionsMsg.ClickedRevokeOthers(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("AccountSettings.sessions.revokeOthers")),
                ),
                ...model.sessions.map((s) => {
                  const deviceLabel = s.userAgent ?? tr.t("AccountSettings.sessions.unknownDevice");

                  return uiSettingsRow(
                    h,
                    { label: deviceLabel },
                    s.token !== null
                      ? uiButton(h, {
                          ariaLabel: tr.t("AccountSettings.sessions.revokeSession", {
                            device: deviceLabel,
                          }),
                          disabled: model.revoking,
                          onPress: AccountSessionsMsg.ClickedRevokeOne({
                            id: s.id,
                            token: s.token,
                          }),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("AccountSettings.sessions.revoke"))
                      : uiBadge(h, tr.t("AccountSettings.sessions.current"), "secondary"),
                  ).key(s.id);
                }),
              ),
      ),
    );
  },
});

export const AccountSecurityPage = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "AccountSecurityPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    pathname: Schema.String,
  }),
  queries: {
    session: {
      args: () => ({}),
      query: CurrentSessionQuery,
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const sessionUser = Option.match(AsyncResult.value(h.queries.session), {
      onNone: () => null,
      onSome: (s) => s.user,
    });
    const twoFactorOn = sessionUser?.twoFactorEnabled ?? false;

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        {
          description: tr.t("TwoStep.about"),
          title: tr.t("TwoStep.title"),
        },
        AccountTwoFactorCard(h, {
          key: "account-two-factor-card",
          props: {
            initialEnabled: twoFactorOn,
            locale: h.props.locale,
          },
        }),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.sessions.description"),
          title: tr.t("AccountSettings.sessions.title"),
        },
        AccountSessionsCard(h, {
          key: "account-sessions-card",
          props: {
            locale: h.props.locale,
            pathname: h.props.pathname,
          },
        }),
      ),
    );
  },
});
