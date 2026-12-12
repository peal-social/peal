import { Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Trash2 } from "lucide";
import {
  InvitationId,
  normalized as normalizedEmail,
} from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  emptyAuditIllustration,
  emptyLinksIllustration,
  emptyMembersIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSettingsTitle,
  uiSkeleton,
  uiSwitch,
} from "peal-ui/effect/primitives";
import { AccessUI, AuditLogsUI, ShortLinksUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { invitationLink } from "#settings/invitation-link.ts";
import { assignableRoles, mayRemove, ownersAmong, rolesFor } from "#settings/member-rules.ts";
import type { Manager } from "#settings/member-rules.ts";
import {
  LocaleSchema,
  decodeRole,
  decodeEmail,
  formatMediumDate,
  settingsCommandFailureAlert,
  copySecretCmd,
} from "./shared.ts";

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
        settingsCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => GeneralSettingsMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.general") }),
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
            h.div.class("flex w-full flex-wrap items-center gap-2 @lg:w-auto").children(
              uiInput(h, {
                className: "w-full @lg:w-64",
                id: "ws-rename",
                onUpdate: (value) => GeneralSettingsMsg.ChangedName({ value }),
                type: "text",
                value: model.name,
              }),
              uiButton(h, {
                disabled: model.saving || model.name.trim() === "",
                onPress: GeneralSettingsMsg.ClickedSave(),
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
  ClickedCopyInviteLink: { email: Schema.String, invitationId: Schema.String },
  ClickedRemoveMember: { userId: UserId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedInviteRole: {},
  ClosedMemberRole: { userId: Schema.String },
  CommandDone: { toastKey: Schema.String, toastParam: Schema.NullOr(Schema.String) },
  CommandFailed: { failure: MemberCommandError },
  CopiedInviteLink: { copied: Schema.Boolean, email: Schema.String },
  DirectoryLoaded: { items: Schema.Array(DirectoryMemberSchema) },
  OpenedInviteRole: {},
  OpenedMemberRole: { userId: Schema.String },
  SubmittedInvite: {},
});

const retryMembersCmd = Command.make(
  "Settings/RetryMembers",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => {
    const id = WorkspaceId.make(workspaceId);

    return Effect.all(
      [
        AccessUI.Members.invalidate({ key: id }),
        AccessUI.PendingInvitations.invalidate({ input: { workspaceId: id } }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid);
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
    inviteRoleOpen: Schema.Boolean,
    memberRoleOpenUserId: Schema.NullOr(Schema.String),
    notice: Schema.NullOr(Schema.String),
    pendingAction: Schema.NullOr(PendingMemberActionSchema),
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "MembersSettingsPage",
  props: Schema.Struct({
    currentUserId: Schema.optionalKey(Schema.String),
    locale: LocaleSchema,
    origin: Schema.optionalKey(Schema.String),
    permissions: Schema.String.pipe(Schema.Array, Schema.optionalKey),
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
  restore: (model) => ({
    ...model,
    inviteRoleOpen: false,
    memberRoleOpenUserId: null,
    submitting: false,
  }),
}).make({
  init: ($) =>
    $.set({
      directory: [],
      failure: null,
      inviteEmail: "",
      inviteRole: "editor" as const,
      inviteRoleOpen: false,
      memberRoleOpenUserId: null,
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
    ChangedInviteRole: ($, { role }) => $.evolve({ inviteRole: role, inviteRoleOpen: false }),
    ChangedMemberRole: ($, { role, userId }) =>
      $.model.submitting
        ? $.evolve({ memberRoleOpenUserId: null })
        : $.evolve({
            failure: null,
            memberRoleOpenUserId: null,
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
    ClickedCopyInviteLink: ($, { email, invitationId }) => {
      const origin =
        $.props.origin ??
        (globalThis.location === undefined
          ? "https://app.peal.social"
          : globalThis.location.origin);
      const link = invitationLink(origin, $.props.locale, invitationId);

      return $.run(
        copySecretCmd
          .make({ secret: Redacted.make(link) })
          .pipe(Command.map((copied) => MembersSettingsMsg.CopiedInviteLink({ copied, email }))),
      );
    },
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
    ClosedInviteRole: ($) => $.evolve({ inviteRoleOpen: false }),
    ClosedMemberRole: ($, { userId }) =>
      $.model.memberRoleOpenUserId === userId ? $.evolve({ memberRoleOpenUserId: null }) : $.model,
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
        inviteRoleOpen: false,
        memberRoleOpenUserId: null,
        notice: title,
        pendingAction: null,
        submitting: false,
      }).run(
        retryMembersCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        loadMemberDirectoryCmd.make({ workspaceId: $.props.workspaceId }),
      );
    },
    CommandFailed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    CopiedInviteLink: ($, { copied, email }) => {
      const tr = createTranslator($.props.locale);

      return copied
        ? $.evolve({
            notice: tr.t("WorkspaceSettings.invitations.linkCopied", { email }),
            validationError: null,
          })
        : $.evolve({
            notice: null,
            validationError: tr.t("WorkspaceSettings.invitations.copyFailed"),
          });
    },
    DirectoryLoaded: ($, { items }) => $.evolve({ directory: items }),
    OpenedInviteRole: ($) => $.evolve({ inviteRoleOpen: true, memberRoleOpenUserId: null }),
    OpenedMemberRole: ($, { userId }) =>
      $.evolve({ inviteRoleOpen: false, memberRoleOpenUserId: userId }),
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
    const permissionSet = h.props.permissions === undefined ? null : new Set(h.props.permissions);
    const canInvite = permissionSet === null ? true : permissionSet.has("invitation:create");
    const canCancelInvite = permissionSet === null ? true : permissionSet.has("invitation:cancel");

    const membersSnapshot = AsyncResult.value(h.queries.members);
    const memberList = Option.match(membersSnapshot, {
      onNone: () => [],
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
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
        }),
    });

    const currentMemberRole =
      h.props.currentUserId === undefined
        ? "owner"
        : (memberList.find((m) => m.userId === h.props.currentUserId)?.role ?? "viewer");

    const manager: Manager = {
      mayRemove: permissionSet === null ? true : permissionSet.has("member:delete"),
      mayUpdate: permissionSet === null ? true : permissionSet.has("member:update"),
      role: currentMemberRole,
      userId: h.props.currentUserId ?? "",
    };

    const ownerCount = ownersAmong(memberList);
    const allowedInviteRoles = assignableRoles(manager);
    const inviteRoleOptions = allowedInviteRoles.map((role) => ({
      label: tr.t("WorkspaceSettings.role", { role }),
      value: role,
    }));
    const selectedInviteRole = allowedInviteRoles.includes(model.inviteRole)
      ? model.inviteRole
      : (allowedInviteRoles[0] ?? ("editor" as const));

    return uiSettingsPage(
      h,
      model.notice !== null && uiAlert(h, { description: model.notice }),
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        settingsCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => MembersSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.members") }),
      canInvite &&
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
                    uiSelect(h, {
                      ariaLabel: tr.t("WorkspaceSettings.invitations.role"),
                      disabled: inviteRoleOptions.length === 0,
                      id: "invite-role",
                      items: inviteRoleOptions,
                      key: "members-invite-role",
                      onChange: (value) =>
                        MembersSettingsMsg.ChangedInviteRole({
                          role: Option.getOrElse(decodeRole(value), () => "editor" as const),
                        }),
                      onClose: () => MembersSettingsMsg.ClosedInviteRole(),
                      onOpen: () => MembersSettingsMsg.OpenedInviteRole(),
                      open: model.inviteRoleOpen,
                      size: "sm",
                      value: selectedInviteRole,
                    }),
                  ),
                  uiButton(h, {
                    disabled: model.submitting || model.inviteEmail.trim() === "",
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
          title: tr.t("WorkspaceSettings.members.peopleTitle"),
        },
        Option.match(membersSnapshot, {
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
          onSome: () =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.members) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: MembersSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              memberList.length === 0
                ? uiEmptyState(h, {
                    headingLevel: 4,
                    illustration: emptyMembersIllustration(h),
                    title: tr.t("WorkspaceSettings.members.description"),
                  })
                : uiSettingsCard(
                    h,
                    ...memberList.map((m) => {
                      const allowedRoles = rolesFor(manager, m, ownerCount);
                      const canRemoveMember = mayRemove(manager, m, ownerCount);
                      const isSelf =
                        h.props.currentUserId !== undefined && h.props.currentUserId === m.userId;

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
                                  isSelf &&
                                    uiBadge(h, tr.t("WorkspaceSettings.members.you"), "outline"),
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
                            allowedRoles.length > 0
                              ? h.div.class("w-32 shrink-0").children(
                                  uiSelect(h, {
                                    ariaLabel: tr.t("WorkspaceSettings.members.roleOf", {
                                      name: m.displayName,
                                    }),
                                    disabled: model.submitting,
                                    items: allowedRoles.map((role) => ({
                                      label: tr.t("WorkspaceSettings.role", { role }),
                                      value: role,
                                    })),
                                    key: `member-role-${m.userId}`,
                                    onChange: (value) =>
                                      MembersSettingsMsg.ChangedMemberRole({
                                        role: Option.getOrElse(decodeRole(value), () => m.role),
                                        userId: UserId.make(m.userId),
                                      }),
                                    onClose: () =>
                                      MembersSettingsMsg.ClosedMemberRole({ userId: m.userId }),
                                    onOpen: () =>
                                      MembersSettingsMsg.OpenedMemberRole({ userId: m.userId }),
                                    open: model.memberRoleOpenUserId === m.userId,
                                    size: "sm",
                                    value: m.role,
                                  }),
                                )
                              : uiBadge(
                                  h,
                                  tr.t("WorkspaceSettings.role", { role: m.role }),
                                  "secondary",
                                ),
                            canRemoveMember &&
                              uiButton(h, {
                                ariaLabel: tr.t("WorkspaceSettings.members.removeMember", {
                                  name: m.displayName,
                                }),
                                disabled: model.submitting,
                                onPress: MembersSettingsMsg.ClickedRemoveMember({
                                  userId: UserId.make(m.userId),
                                }),
                                size: "icon-sm",
                                variant: "ghost",
                              }).children(icon(h, Trash2, "size-3.5")),
                          ),
                        );
                    }),
                  ),
            ),
        }),
      ),
      Option.match(AsyncResult.value(h.queries.invitations), {
        onNone: () => null,
        onSome: ({ invitations }) =>
          uiSettingsGroup(
            h,
            {
              description: tr.t("WorkspaceSettings.invitations.linkNote"),
              title: tr.t("WorkspaceSettings.invitations.pendingTitle"),
            },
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
              : uiSettingsCard(
                  h,
                  ...invitations.map((inv) => {
                    const label = inv.email ?? inv.invitationId;

                    return h.div
                      .key(inv.invitationId)
                      .class(
                        "flex min-h-15 flex-wrap items-center justify-between gap-3 px-4 py-3 text-ui",
                      )
                      .children(
                        h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                          h.span.class("truncate font-medium text-foreground").children(label),
                          h.span.class("text-ui-xs text-ink-tertiary").children(
                            tr.t("WorkspaceSettings.invitations.expires", {
                              date: formatMediumDate(h.props.locale, inv.expiresAt),
                            }),
                          ),
                        ),
                        h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(
                          uiBadge(
                            h,
                            tr.t("WorkspaceSettings.role", { role: inv.role }),
                            "secondary",
                          ),
                          uiButton(h, {
                            ariaLabel: tr.t("WorkspaceSettings.invitations.copyLinkFor", {
                              email: label,
                            }),
                            disabled: model.submitting,
                            onPress: MembersSettingsMsg.ClickedCopyInviteLink({
                              email: label,
                              invitationId: inv.invitationId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(
                            icon(h, Copy, "size-3.5"),
                            tr.t("WorkspaceSettings.invitations.copyLink"),
                          ),
                          canCancelInvite &&
                            uiButton(h, {
                              ariaLabel: tr.t("WorkspaceSettings.invitations.revokeFor", {
                                email: label,
                              }),
                              disabled: model.submitting,
                              onPress: MembersSettingsMsg.ClickedCancelInvite({
                                invitationId: inv.invitationId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(tr.t("WorkspaceSettings.invitations.revoke")),
                        ),
                      );
                  }),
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
        { heading: "page", title: tr.t("WorkspaceShell.pages.auditLog") },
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
                ? uiEmptyState(h, {
                    headingLevel: 3,
                    illustration: emptyAuditIllustration(h),
                    title: tr.t("AuditLog.empty"),
                  })
                : uiSettingsCard(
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
    Effect.all(
      [
        ShortLinksUI.List.invalidate({ input: {} }),
        ShortLinksUI.Default.invalidate({ key: WorkspaceId.make(workspaceId) }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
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
        { heading: "page", title: tr.t("WorkspaceShell.pages.shortLinks") },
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
                ? uiEmptyState(h, {
                    headingLevel: 3,
                    illustration: emptyLinksIllustration(h),
                    title: tr.t("ShortLinks.post.empty"),
                  })
                : uiSettingsCard(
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
// Webhooks Settings (/settings/webhooks) — CRUD + Edit + Test + Rotate + Delivery Log
// ---------------------------------------------------------------------------
