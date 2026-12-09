import { DateTime, Duration, Effect, Exit, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy, Pencil, Plus, RefreshCw, Send, Trash2 } from "lucide";
import {
  complaintRight,
  dataRights,
  recipientCategories,
  retentionPeriods,
} from "peal-contract/data-processing";
import {
  Email,
  InvitationId,
  normalized as normalizedEmail,
} from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { Colour, maxTagNameLength } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { Role } from "peal-domain-shared/Role";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { Listing as WebhookEndpointListing } from "peal-domain-webhooks/Endpoint/Listing";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { maxHeaders, retention as webhookRetention } from "peal-domain-webhooks/Limits";
import {
  emptyAuditIllustration,
  emptyChannelsIllustration,
  emptyLinksIllustration,
  emptyMembersIllustration,
  emptyTagsIllustration,
  emptyWebhooksIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiLinkButton,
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
import { closingOf } from "#account/closure.ts";
import {
  AccessUI,
  AuditLogsUI,
  LegalUI,
  NotificationsUI,
  PublishingUI,
  ShortLinksUI,
  WebhooksUI,
} from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import type { AnyCommandFailure } from "#api/ui-errors.ts";
import {
  CurrentSessionQuery,
  loadAnew,
  SessionUserSchema,
  ShowToastCommand,
} from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import {
  AuthDisableTwoFactorCommand,
  AuthEnableTwoFactorCommand,
  AuthListSessionsCommand,
  AuthRevokeOtherSessionsCommand,
  AuthRevokeSessionCommand,
  AuthUpdateLocaleCommand,
  AuthVerifyTotpCommand,
} from "#auth/commands.ts";
import { AuthSessionItemSchema } from "#auth/service.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import { savedItemFailureAlert } from "#pages/settings/publishing.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import { apiErrorKey, settingsErrorKey } from "#settings/errors.ts";
import type { SettingsErrorKey } from "#settings/errors.ts";
import { invitationLink } from "#settings/invitation-link.ts";
import { assignableRoles, mayRemove, ownersAmong, rolesFor } from "#settings/member-rules.ts";
import type { Manager } from "#settings/member-rules.ts";
import { signOutOtherSessions } from "#settings/revoke-others.ts";
import { emptyTagDraft, tagDetailsOf } from "#tags/post-tags.ts";
import { qrCodeSvg } from "#ui/widgets.ts";
import {
  changeOf,
  draftOf,
  emptyDraft,
  everyTypeChosen,
  headersNeedValues,
  maxHeaderValueLength,
  newEndpointOf,
  withEveryType,
  withHeader,
  withNewHeader,
  withoutHeader,
  withType,
} from "#webhooks/endpoint-draft.ts";
import type { EndpointDraft } from "#webhooks/endpoint-draft.ts";
import { webhookErrorOf, webhookErrorOfRefusal } from "#webhooks/errors.ts";
import type { WebhookError } from "#webhooks/errors.ts";
import { failedToSendAgain } from "#webhooks/failed-again.ts";
import { decodeAnswer, issuedOf } from "#webhooks/issue.ts";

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

const settingsCommandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly workspaceId?: string | undefined;
  },
) => {
  if (failure._tag === "Rejected") {
    const key = apiErrorKey(Exit.fail(failure.rejection));

    if (Option.isSome(key) && key.value !== "unknown") {
      return uiAlert(h, {
        description: options.tr.t(`Settings.errors.${key.value}`),
        variant: "destructive",
      });
    }
  }

  return commandFailureAlert(h, failure, options);
};

const wordSettingsAuthError = (
  error: { readonly code: string; readonly message: string; readonly status?: number | undefined },
  tr: Translator,
): string => {
  const key = settingsErrorKey({ code: error.code, status: error.status ?? 0 });

  return key !== "unknown" ? tr.t(`Settings.errors.${key}`) : error.message;
};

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
        settingsCommandFailureAlert(h, model.failure, {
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
  ClickedCopyInviteLink: { email: Schema.String, invitationId: Schema.String },
  ClickedRemoveMember: { userId: UserId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  CommandDone: { toastKey: Schema.String, toastParam: Schema.NullOr(Schema.String) },
  CommandFailed: { failure: MemberCommandError },
  CopiedInviteLink: { copied: Schema.Boolean, email: Schema.String },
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
                    uiNativeSelect(h, {
                      id: "invite-role",
                      onChange: (value) =>
                        MembersSettingsMsg.ChangedInviteRole({
                          role: Option.getOrElse(decodeRole(value), () => "editor" as const),
                        }),
                      options: inviteRoleOptions,
                      value: selectedInviteRole,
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
                    illustration: emptyMembersIllustration(h),
                    title: tr.t("WorkspaceSettings.members.description"),
                  })
                : uiListFrame(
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
                              ? uiNativeSelect(h, {
                                  ariaLabel: tr.t("WorkspaceSettings.members.roleOf", {
                                    name: m.displayName,
                                  }),
                                  className: "w-32",
                                  disabled: model.submitting,
                                  onChange: (value) =>
                                    MembersSettingsMsg.ChangedMemberRole({
                                      role: Option.getOrElse(decodeRole(value), () => m.role),
                                      userId: UserId.make(m.userId),
                                    }),
                                  options: allowedRoles.map((role) => ({
                                    label: tr.t("WorkspaceSettings.role", { role }),
                                    value: role,
                                  })),
                                  value: m.role,
                                })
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
                                size: "xs",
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
              : uiListFrame(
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
                ? uiEmptyState(h, {
                    illustration: emptyAuditIllustration(h),
                    title: tr.t("AuditLog.empty"),
                  })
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
                ? uiEmptyState(h, {
                    illustration: emptyLinksIllustration(h),
                    title: tr.t("ShortLinks.post.empty"),
                  })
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
// Webhooks Settings (/settings/webhooks) — CRUD + Edit + Test + Rotate + Delivery Log
// ---------------------------------------------------------------------------

const WebhookHeaderRowSchema = Schema.Struct({
  name: Schema.String,
  saved: Schema.Boolean,
  value: Schema.Redacted(Schema.String),
});

const WebhookErrorModelSchema = Schema.Union([
  Schema.Struct({ key: Schema.String }),
  Schema.Struct({ allowed: Schema.Number, key: Schema.Literal("tooMany") }),
  Schema.Struct({ key: Schema.Literal("urlRefused"), reason: Schema.String }),
]);

const WebhookCommandError = Schema.Union([
  WebhooksUI.UpdateEndpoint.error,
  WebhooksUI.DeleteEndpoint.error,
  WebhooksUI.SendTest.error,
  WebhooksUI.ResendDelivery.error,
  WebhooksUI.ResendDeliveries.error,
]);

const PendingWebhookActionSchema = Schema.Union([
  Schema.TaggedStruct("Toggle", { enabled: Schema.Boolean, endpointId: EndpointId }),
  Schema.TaggedStruct("Delete", { endpointId: EndpointId }),
  Schema.TaggedStruct("SendTest", { endpointId: EndpointId, eventId: EventId }),
  Schema.TaggedStruct("Resend", { deliveryId: DeliveryId, endpointId: EndpointId }),
  Schema.TaggedStruct("ResendAllFailed", {
    deliveryIds: Schema.Array(DeliveryId),
    endpointId: EndpointId,
  }),
]);

const defaultWebhookEvents: readonly SubscribableType[] = [
  "post.published",
  "post.failed",
  "social_account.reconnect_needed",
];

const featuredWebhookEvents: readonly SubscribableType[] = [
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

const wordWebhookError = (
  error: WebhookError | typeof WebhookErrorModelSchema.Type,
  tr: Translator,
): string => {
  if ("allowed" in error && error.key === "tooMany") {
    return tr.t("Webhooks.errors.tooMany", { allowed: error.allowed });
  }

  if ("reason" in error && error.key === "urlRefused") {
    return tr.t("Webhooks.errors.urlRefused", { reason: error.reason });
  }

  return tr.t(`Webhooks.errors.${error.key}`);
};

const webhookCommandFailureAlert = <Msg>(
  h: Html.H<Msg>,
  failure: AnyCommandFailure,
  options: {
    readonly locale: Locale;
    readonly tr: Translator;
    readonly onRetry?: ((commandId: string) => Msg) | undefined;
    readonly workspaceId?: string | undefined;
  },
) => {
  if (failure._tag === "Rejected") {
    const classified = webhookErrorOf(Exit.fail(failure.rejection));

    if (Option.isSome(classified) && classified.value.key !== "unknown") {
      return uiAlert(h, {
        description: wordWebhookError(classified.value, options.tr),
        variant: "destructive",
      });
    }
  }

  return commandFailureAlert(h, failure, options);
};

interface WebhookDraftModel {
  readonly description: string;
  readonly enabled: boolean;
  readonly headers: readonly (typeof WebhookHeaderRowSchema.Type)[];
  readonly savedHeaderNames: readonly string[];
  readonly savedUrl: string;
  readonly selectedEvents: readonly SubscribableType[];
  readonly socialAccountIds: readonly string[];
  readonly url: string;
}

const draftFromModel = (model: WebhookDraftModel): EndpointDraft => ({
  description: model.description,
  enabled: model.enabled,
  eventTypes: new Set(model.selectedEvents),
  headers: model.headers.map((row) => ({
    name: row.name,
    saved: row.saved,
    value: Redacted.value(row.value),
  })),
  savedHeaderNames: model.savedHeaderNames,
  savedUrl: model.savedUrl,
  socialAccountIds: new Set(model.socialAccountIds),
  url: model.url,
});

const modelFieldsFromDraft = (draft: EndpointDraft): WebhookDraftModel => ({
  description: draft.description,
  enabled: draft.enabled,
  headers: draft.headers.map((row) => ({
    name: row.name,
    saved: row.saved,
    value: Redacted.make(row.value),
  })),
  savedHeaderNames: [...draft.savedHeaderNames],
  savedUrl: draft.savedUrl,
  selectedEvents: [...draft.eventTypes],
  socialAccountIds: [...draft.socialAccountIds],
  url: draft.url,
});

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
  ChangedHeaderName: { index: Schema.Number, value: Schema.String },
  ChangedHeaderValue: { index: Schema.Number, value: Schema.Redacted(Schema.String) },
  ChangedUrl: { value: Schema.String },
  ClickedAddHeader: {},
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClickedRemoveHeader: { index: Schema.Number },
  ClickedToggleAllEvents: {},
  HttpFailed: { error: WebhookErrorModelSchema },
  SecretIssued: { secret: Schema.Redacted(Schema.String) },
  SubmittedCreate: {},
  ToggledEventType: { eventType: SubscribableType },
});

const WebhookCreateEvents = UiSchema.TaggedEnum({
  Created: {},
});

const WebhookEditMsg = UiSchema.TaggedEnum({
  ChangedDescription: { value: Schema.String },
  ChangedHeaderName: { index: Schema.Number, value: Schema.String },
  ChangedHeaderValue: { index: Schema.Number, value: Schema.Redacted(Schema.String) },
  ChangedUrl: { value: Schema.String },
  ClickedAddHeader: {},
  ClickedCancel: {},
  ClickedOpen: {},
  ClickedRemoveHeader: { index: Schema.Number },
  ClickedToggleAllEvents: {},
  CommandFailed: { failure: WebhooksUI.UpdateEndpoint.error },
  HttpFailed: { error: WebhookErrorModelSchema },
  Saved: {},
  SubmittedEdit: {},
  ToggledEventType: { eventType: SubscribableType },
});

const WebhookEditEvents = UiSchema.TaggedEnum({
  Saved: {},
});

const WebhookRotateMsg = UiSchema.TaggedEnum({
  ClickedCopySecret: {},
  ClickedDismissSecret: {},
  ClickedRotate: {},
  HttpFailed: { error: WebhookErrorModelSchema },
  SecretRotated: { secret: Schema.Redacted(Schema.String) },
});

const WebhookRotateEvents = UiSchema.TaggedEnum({
  Rotated: {},
});

const WebhooksSettingsMsg = UiSchema.TaggedEnum({
  AllocatedTestEventId: { endpointId: EndpointId, eventId: Schema.String },
  ClickedDelete: { endpointId: EndpointId },
  ClickedLoadMoreDeliveries: {},
  ClickedResendAllFailed: {
    deliveryIds: Schema.Array(DeliveryId),
    endpointId: EndpointId,
  },
  ClickedResendDelivery: { deliveryId: DeliveryId, endpointId: EndpointId },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSendTest: { endpointId: EndpointId },
  ClickedToggleEnabled: { enabled: Schema.Boolean, endpointId: EndpointId },
  CommandDone: { toastKey: Schema.String },
  CommandFailed: { failure: WebhookCommandError },
  EndpointMutatedExternally: { toastKey: Schema.NullOr(Schema.String) },
  ResentAllFailed: { requested: Schema.Number, sent: Schema.Number },
});

const createWebhookEndpointCmd = Command.make(
  "Webhooks/CreateEndpointHttp",
  {
    args: Schema.Struct({
      description: Schema.String,
      enabled: Schema.Boolean,
      eventTypes: Schema.Array(Schema.String),
      headers: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          value: Schema.Redacted(Schema.String),
        }),
      ),
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ description, enabled, eventTypes, headers, url, workspaceId }) =>
    Effect.gen(function* createEndpointHttp() {
      const client = yield* HttpClient.HttpClient;
      const body = {
        description,
        enabled,
        eventTypes,
        ...(headers.length > 0
          ? {
              headers: headers.map(({ name, value }) => ({
                name,
                value: Redacted.value(value),
              })),
            }
          : {}),
        url,
      };
      const req = HttpClientRequest.post("/api/webhooks/endpoints").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe(body),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));
      const issued = issuedOf(res.status >= 200 && res.status < 300, decodeAnswer(raw), true);

      if (issued._tag === "Secret") {
        return WebhookCreateMsg.SecretIssued({
          secret: Redacted.make(issued.secret),
        });
      }

      const error =
        issued._tag === "Refused" ? webhookErrorOfRefusal(issued) : ({ key: "unknown" } as const);

      return WebhookCreateMsg.HttpFailed({ error });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookCreateMsg.HttpFailed({ error: { key: "unknown" } })),
    ),
);

const updateWebhookHeadersCmd = Command.make(
  "Webhooks/UpdateEndpointHeadersHttp",
  {
    args: Schema.Struct({
      description: Schema.String,
      endpointId: EndpointId,
      eventTypes: Schema.Array(Schema.String),
      headers: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          value: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
        }),
      ),
      socialAccountIds: Schema.Array(Schema.String),
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ description, endpointId, eventTypes, headers, socialAccountIds, url, workspaceId }) =>
    Effect.gen(function* updateHeadersHttp() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.patch(
        `/api/webhooks/endpoints/${encodeURIComponent(endpointId)}`,
      ).pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          description,
          eventTypes,
          headers: headers.map(({ name, value }) => ({
            name,
            value: value === null ? null : Redacted.value(value),
          })),
          socialAccountIds,
          url,
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));
      const issued = issuedOf(res.status >= 200 && res.status < 300, decodeAnswer(raw), false);

      if (issued._tag === "Done") {
        return WebhookEditMsg.Saved();
      }

      const error =
        issued._tag === "Refused" ? webhookErrorOfRefusal(issued) : ({ key: "unknown" } as const);

      return WebhookEditMsg.HttpFailed({ error });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookEditMsg.HttpFailed({ error: { key: "unknown" } })),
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
      const issued = issuedOf(res.status >= 200 && res.status < 300, decodeAnswer(raw), true);

      if (issued._tag === "Secret") {
        return WebhookRotateMsg.SecretRotated({
          secret: Redacted.make(issued.secret),
        });
      }

      const error =
        issued._tag === "Refused" ? webhookErrorOfRefusal(issued) : ({ key: "unknown" } as const);

      return WebhookRotateMsg.HttpFailed({ error });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() => WebhookRotateMsg.HttpFailed({ error: { key: "unknown" } })),
    ),
);

const initialCreateDraftModel = (): WebhookDraftModel =>
  modelFieldsFromDraft({
    ...emptyDraft,
    eventTypes: new Set(defaultWebhookEvents),
  });

// Secret-holding leaf for webhook creation + custom headers + one-time secret reveal so WebhooksSettingsPage hydrates on SSR.
const WebhookCreateSection = Html.component({
  events: WebhookCreateEvents,
  message: WebhookCreateMsg,
  model: Schema.Struct({
    description: Schema.String,
    enabled: Schema.Boolean,
    headers: Schema.Array(WebhookHeaderRowSchema),
    httpError: Schema.NullOr(WebhookErrorModelSchema),
    issuedSecret: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    savedHeaderNames: Schema.Array(Schema.String),
    savedUrl: Schema.String,
    selectedEvents: Schema.Array(SubscribableType),
    socialAccountIds: Schema.Array(Schema.String),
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
    ...initialCreateDraftModel(),
    httpError: null,
    issuedSecret: null,
    submitting: false,
  }),
  update: {
    ChangedDescription: ($, { value }) => $.evolve({ description: value, httpError: null }),
    ChangedHeaderName: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, { name: value });

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ChangedHeaderValue: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, {
        value: Redacted.value(value).slice(0, maxHeaderValueLength),
      });

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ChangedUrl: ($, { value }) => $.evolve({ httpError: null, url: value }),
    ClickedAddHeader: ($) => {
      if ($.model.headers.length >= maxHeaders) {
        return $.model;
      }

      const next = withNewHeader(draftFromModel($.model));

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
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
    ClickedRemoveHeader: ($, { index }) => {
      const next = withoutHeader(draftFromModel($.model), index);

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    ClickedToggleAllEvents: ($) => {
      const current = draftFromModel($.model);
      const next = withEveryType(current, !everyTypeChosen(current));

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
    HttpFailed: ($, { error }) => $.evolve({ httpError: error, submitting: false }),
    SecretIssued: ($, { secret }) =>
      $.evolve({
        ...initialCreateDraftModel(),
        httpError: null,
        issuedSecret: secret,
        submitting: false,
      }).emit(WebhookCreateEvents.Created()),
    SubmittedCreate: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const ready = newEndpointOf(draftFromModel($.model));

      if (Option.isNone(ready)) {
        return $.model;
      }

      const payload = ready.value;

      return $.evolve({ httpError: null, submitting: true }).run(
        createWebhookEndpointCmd.make({
          description: payload.description,
          enabled: payload.enabled,
          eventTypes: [...payload.eventTypes],
          headers: (payload.headers ?? []).map(({ name, value }) => ({
            name,
            value: Redacted.make(value),
          })),
          url: payload.url,
          workspaceId: $.props.workspaceId,
        }),
      );
    },
    ToggledEventType: ($, { eventType }) => {
      const current = draftFromModel($.model);
      const next = withType(current, eventType, !current.eventTypes.has(eventType));

      return $.evolve({ ...modelFieldsFromDraft(next), httpError: null });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const draft = draftFromModel(model);
    const canSubmit = Option.isSome(newEndpointOf(draft));

    return h.div.class("flex flex-col gap-3").children(
      model.httpError !== null &&
        uiAlert(h, { description: wordWebhookError(model.httpError, tr), variant: "destructive" }),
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
                    variant: everyTypeChosen(draft) ? "secondary" : "ghost",
                  }).children(tr.t("Webhooks.allEvents")),
                ),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...featuredWebhookEvents.map((eventType) =>
                    uiButton(h, {
                      onPress: WebhookCreateMsg.ToggledEventType({ eventType }),
                      size: "xs",
                      variant: draft.eventTypes.has(eventType) ? "secondary" : "outline",
                    }).children(eventType),
                  ),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class(labelClasses).children(tr.t("Webhooks.headersLegend")),
                  model.headers.length < maxHeaders &&
                    uiButton(h, {
                      onPress: WebhookCreateMsg.ClickedAddHeader(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Plus, "size-3"), tr.t("Webhooks.addHeader")),
                ),
                h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("Webhooks.headersHint", { max: maxHeaders })),
                ...model.headers.map((row, index) =>
                  h.div
                    .key(`create-hdr-${String(index)}`)
                    .class("flex flex-wrap items-center gap-2")
                    .children(
                      uiInput(h, {
                        ariaLabel: tr.t("Webhooks.headerName"),
                        className: "min-w-36 flex-1",
                        onUpdate: (value) => WebhookCreateMsg.ChangedHeaderName({ index, value }),
                        placeholder: tr.t("Webhooks.headerName"),
                        type: "text",
                        value: row.name,
                      }),
                      uiInput(h, {
                        ariaLabel: tr.t("Webhooks.headerValue"),
                        className: "min-w-44 flex-1",
                        onUpdate: (value) =>
                          WebhookCreateMsg.ChangedHeaderValue({
                            index,
                            value: Redacted.make(value),
                          }),
                        placeholder: tr.t("Webhooks.headerValue"),
                        type: "password",
                        value: Redacted.value(row.value),
                      }),
                      uiButton(h, {
                        ariaLabel: tr.t("Webhooks.removeNewHeader"),
                        onPress: WebhookCreateMsg.ClickedRemoveHeader({ index }),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Webhooks.removeHeaderButton")),
                    ),
                ),
              ),
              h.div.class("flex justify-end").children(
                uiButton(h, {
                  disabled: model.submitting || !canSubmit,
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

// Secret-holding leaf for editing an endpoint's URL, description, events, and custom headers.
const WebhookEditControl = Html.component({
  events: WebhookEditEvents,
  message: WebhookEditMsg,
  model: Schema.Struct({
    commandFailure: Schema.NullOr(WebhooksUI.UpdateEndpoint.error),
    description: Schema.String,
    enabled: Schema.Boolean,
    headers: Schema.Array(WebhookHeaderRowSchema),
    httpError: Schema.NullOr(WebhookErrorModelSchema),
    open: Schema.Boolean,
    savedHeaderNames: Schema.Array(Schema.String),
    savedUrl: Schema.String,
    selectedEvents: Schema.Array(SubscribableType),
    socialAccountIds: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    url: Schema.String,
  }),
  name: "WebhookEditControl",
  props: Schema.Struct({
    busy: Schema.Boolean,
    endpoint: WebhookEndpointListing,
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
}).make({
  init: ($) => ({
    ...modelFieldsFromDraft(draftOf($.props.endpoint)),
    commandFailure: null,
    httpError: null,
    open: false,
    submitting: false,
  }),
  update: {
    ChangedDescription: ($, { value }) =>
      $.evolve({ commandFailure: null, description: value, httpError: null }),
    ChangedHeaderName: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, { name: value });

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ChangedHeaderValue: ($, { index, value }) => {
      const next = withHeader(draftFromModel($.model), index, {
        value: Redacted.value(value).slice(0, maxHeaderValueLength),
      });

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ChangedUrl: ($, { value }) => $.evolve({ commandFailure: null, httpError: null, url: value }),
    ClickedAddHeader: ($) => {
      if ($.model.headers.length >= maxHeaders) {
        return $.model;
      }

      const next = withNewHeader(draftFromModel($.model));

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ClickedCancel: ($) =>
      $.evolve({
        ...modelFieldsFromDraft(draftOf($.props.endpoint)),
        commandFailure: null,
        httpError: null,
        open: false,
        submitting: false,
      }),
    ClickedOpen: ($) =>
      $.evolve({
        ...modelFieldsFromDraft(draftOf($.props.endpoint)),
        commandFailure: null,
        httpError: null,
        open: true,
        submitting: false,
      }),
    ClickedRemoveHeader: ($, { index }) => {
      const next = withoutHeader(draftFromModel($.model), index);

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    ClickedToggleAllEvents: ($) => {
      const current = draftFromModel($.model);
      const next = withEveryType(current, !everyTypeChosen(current));

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
    CommandFailed: ($, { failure }) => $.evolve({ commandFailure: failure, submitting: false }),
    HttpFailed: ($, { error }) => $.evolve({ httpError: error, submitting: false }),
    Saved: ($) =>
      $.evolve({
        commandFailure: null,
        httpError: null,
        open: false,
        submitting: false,
      }).emit(WebhookEditEvents.Saved()),
    SubmittedEdit: ($) => {
      if ($.model.submitting || $.props.busy) {
        return $.model;
      }

      const change = changeOf(draftFromModel($.model));

      if (Option.isNone(change)) {
        return $.model;
      }

      const resolved = change.value;

      if (resolved._tag === "WithHeaders") {
        const payload = resolved.change;

        return $.evolve({ commandFailure: null, httpError: null, submitting: true }).run(
          updateWebhookHeadersCmd.make({
            description: payload.description ?? "",
            endpointId: $.props.endpoint.endpointId,
            eventTypes: [...(payload.eventTypes ?? $.model.selectedEvents)],
            headers: payload.headers.map(({ name, value }) => ({
              name,
              value: value === null ? null : Redacted.make(value),
            })),
            socialAccountIds: [...(payload.socialAccountIds ?? [])],
            url: payload.url ?? $.model.url.trim(),
            workspaceId: $.props.workspaceId,
          }),
        );
      }

      return $.evolve({ commandFailure: null, httpError: null, submitting: true }).run(
        WebhooksUI.UpdateEndpoint.make({
          input: {
            description: resolved.change.description,
            endpointId: $.props.endpoint.endpointId,
            eventTypes: resolved.change.eventTypes,
            socialAccountIds: resolved.change.socialAccountIds.map((id) =>
              SocialAccountId.make(id),
            ),
            url: resolved.change.url,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => WebhookEditMsg.CommandFailed({ failure }),
            onSuccess: () => WebhookEditMsg.Saved(),
          }),
        ),
      );
    },
    ToggledEventType: ($, { eventType }) => {
      const current = draftFromModel($.model);
      const next = withType(current, eventType, !current.eventTypes.has(eventType));

      return $.evolve({ ...modelFieldsFromDraft(next), commandFailure: null, httpError: null });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (!model.open) {
      return uiButton(h, {
        disabled: h.props.busy,
        onPress: WebhookEditMsg.ClickedOpen(),
        size: "xs",
        variant: "outline",
      }).children(icon(h, Pencil, "size-3"), tr.t("Webhooks.edit"));
    }

    const draft = draftFromModel(model);
    const movedHost = headersNeedValues(draft);
    const canSave = Option.isSome(changeOf(draft));

    return h.form
      .on("submit", () => WebhookEditMsg.SubmittedEdit(), { preventDefault: true })
      .class("hairline rounded-control mt-2 flex w-full flex-col gap-3 bg-surface-3/40 p-3")
      .children(
        model.httpError !== null &&
          uiAlert(h, {
            description: wordWebhookError(model.httpError, tr),
            variant: "destructive",
          }),
        model.commandFailure !== null &&
          webhookCommandFailureAlert(h, model.commandFailure, {
            locale: h.props.locale,
            tr,
            workspaceId: h.props.workspaceId,
          }),
        movedHost &&
          uiAlert(h, {
            description: tr.t("Webhooks.headersMoved"),
            variant: "destructive",
          }),
        h.div.class("grid grid-cols-1 gap-2.5 sm:grid-cols-2").children(
          h.div.class("flex flex-col gap-1").children(
            h.label
              .attr("for", `webhook-edit-url-${h.props.endpoint.endpointId}`)
              .class(labelClasses)
              .children(tr.t("Webhooks.url")),
            uiInput(h, {
              id: `webhook-edit-url-${h.props.endpoint.endpointId}`,
              onUpdate: (value) => WebhookEditMsg.ChangedUrl({ value }),
              required: true,
              type: "url",
              value: model.url,
            }),
          ),
          h.div.class("flex flex-col gap-1").children(
            h.label
              .attr("for", `webhook-edit-desc-${h.props.endpoint.endpointId}`)
              .class(labelClasses)
              .children(tr.t("Webhooks.descriptionLabel")),
            uiInput(h, {
              id: `webhook-edit-desc-${h.props.endpoint.endpointId}`,
              onUpdate: (value) => WebhookEditMsg.ChangedDescription({ value }),
              type: "text",
              value: model.description,
            }),
          ),
        ),
        h.div.class("flex flex-col gap-1.5").children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class(labelClasses).children(tr.t("Webhooks.eventsLegend")),
            uiButton(h, {
              onPress: WebhookEditMsg.ClickedToggleAllEvents(),
              size: "xs",
              variant: everyTypeChosen(draft) ? "secondary" : "ghost",
            }).children(tr.t("Webhooks.allEvents")),
          ),
          h.div.class("flex flex-wrap gap-1.5").children(
            ...featuredWebhookEvents.map((eventType) =>
              uiButton(h, {
                onPress: WebhookEditMsg.ToggledEventType({ eventType }),
                size: "xs",
                variant: draft.eventTypes.has(eventType) ? "secondary" : "outline",
              }).children(eventType),
            ),
          ),
        ),
        h.div.class("flex flex-col gap-2").children(
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class(labelClasses).children(tr.t("Webhooks.headersLegend")),
            model.headers.length < maxHeaders &&
              uiButton(h, {
                onPress: WebhookEditMsg.ClickedAddHeader(),
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Plus, "size-3"), tr.t("Webhooks.addHeader")),
          ),
          ...model.headers.map((row, index) =>
            h.div
              .key(`edit-hdr-${String(index)}`)
              .class("flex flex-wrap items-center gap-2")
              .children(
                row.saved
                  ? uiBadge(h, `${row.name} (${tr.t("Webhooks.headerSet")})`, "outline")
                  : uiInput(h, {
                      ariaLabel: tr.t("Webhooks.headerName"),
                      className: "min-w-32 flex-1",
                      onUpdate: (value) => WebhookEditMsg.ChangedHeaderName({ index, value }),
                      placeholder: tr.t("Webhooks.headerName"),
                      type: "text",
                      value: row.name,
                    }),
                uiInput(h, {
                  ariaLabel: tr.t("Webhooks.headerValue"),
                  className: "min-w-44 flex-1",
                  onUpdate: (value) =>
                    WebhookEditMsg.ChangedHeaderValue({
                      index,
                      value: Redacted.make(value),
                    }),
                  placeholder: row.saved
                    ? movedHost
                      ? tr.t("Webhooks.headerMovedHint")
                      : tr.t("Webhooks.headerSetHint")
                    : tr.t("Webhooks.headerValue"),
                  type: "password",
                  value: Redacted.value(row.value),
                }),
                uiButton(h, {
                  ariaLabel: row.saved
                    ? tr.t("Webhooks.removeHeader", { name: row.name })
                    : tr.t("Webhooks.removeNewHeader"),
                  onPress: WebhookEditMsg.ClickedRemoveHeader({ index }),
                  size: "xs",
                  variant: "ghost",
                }).children(tr.t("Webhooks.removeHeaderButton")),
              ),
          ),
        ),
        h.div.class("flex items-center justify-end gap-2").children(
          uiButton(h, {
            disabled: model.submitting,
            onPress: WebhookEditMsg.ClickedCancel(),
            size: "xs",
            variant: "ghost",
          }).children(tr.t("Settings.cancel")),
          uiButton(h, {
            disabled: model.submitting || !canSave,
            size: "xs",
            type: "submit",
            variant: "brand",
          }).children(model.submitting ? tr.t("Settings.saving") : tr.t("Webhooks.save")),
        ),
      );
  },
});

// Secret-holding leaf for per-endpoint secret rotation.
const WebhookRotateControl = Html.component({
  events: WebhookRotateEvents,
  message: WebhookRotateMsg,
  model: Schema.Struct({
    httpError: Schema.NullOr(WebhookErrorModelSchema),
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
    HttpFailed: ($, { error }) => $.evolve({ httpError: error, rotating: false }),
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
        uiAlert(h, {
          description: wordWebhookError(model.httpError, tr),
          variant: "destructive",
        }),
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
    ClickedResendAllFailed: ($, { deliveryIds, endpointId }) =>
      $.model.submitting || deliveryIds.length === 0
        ? $.model
        : $.evolve({
            failure: null,
            pendingAction: {
              _tag: "ResendAllFailed" as const,
              deliveryIds,
              endpointId,
            },
            submitting: true,
          }).run(
            WebhooksUI.ResendDeliveries.make({
              input: {
                deliveryIds,
                endpointId,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: ({ reply }) =>
                  WebhooksSettingsMsg.ResentAllFailed({
                    requested: deliveryIds.length,
                    sent: reply.resent.length,
                  }),
              }),
            ),
          ),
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

        case "ResendAllFailed":
          return $.evolve({ failure: null, submitting: true }).run(
            WebhooksUI.ResendDeliveries.make({
              commandId,
              input: {
                deliveryIds: action.deliveryIds,
                endpointId: action.endpointId,
                workspaceId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => WebhooksSettingsMsg.CommandFailed({ failure }),
                onSuccess: ({ reply }) =>
                  WebhooksSettingsMsg.ResentAllFailed({
                    requested: action.deliveryIds.length,
                    sent: reply.resent.length,
                  }),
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
    EndpointMutatedExternally: ($, { toastKey }) => {
      const invalidate = retryWebhooksCmd
        .make({ workspaceId: $.props.workspaceId })
        .pipe(Command.asNoop);

      if (toastKey === null) {
        return $.run(invalidate);
      }

      const tr = createTranslator($.props.locale);

      return $.run(
        invalidate,
        ShowToastCommand.make({
          id: "webhooks-external-done",
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ResentAllFailed: ($, { requested, sent }) => {
      const tr = createTranslator($.props.locale);
      const skipped = Math.max(0, requested - sent);

      return $.evolve({ failure: null, pendingAction: null, submitting: false }).run(
        retryWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "webhooks-bulk-resend-done",
          title: tr.t("Webhooks.sentAllAgain", { remaining: 0, sent, skipped }),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.endpoints);
    const deliveriesFailure = readFailureOf(h.queries.deliveries);
    const endpointsSnapshot = AsyncResult.value(h.queries.endpoints);
    const endpointItems = Option.match(endpointsSnapshot, {
      onNone: () => [],
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.endpoints).map(([endpointId, info]) => ({
              ...info,
              endpointId: EndpointId.make(endpointId),
            })),
        }),
    });
    const enabledEndpointIds = new Set(
      endpointItems.filter((ep) => ep.status._tag === "Enabled").map((ep) => ep.endpointId),
    );
    const endpointUrlById = new Map(endpointItems.map((ep) => [ep.endpointId, ep.url]));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        webhookCommandFailureAlert(h, model.failure, {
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
            event._tag === "Created"
              ? WebhooksSettingsMsg.EndpointMutatedExternally({ toastKey: null })
              : undefined,
          props: { locale: h.props.locale, workspaceId: h.props.workspaceId },
        }),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Webhooks.listTitle") },
        Option.match(endpointsSnapshot, {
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
          onSome: () =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.endpoints) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: WebhooksSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              endpointItems.length === 0
                ? uiEmptyState(h, {
                    illustration: emptyWebhooksIllustration(h),
                    title: tr.t("Webhooks.empty"),
                  })
                : uiListFrame(
                    h,
                    ...endpointItems.map((ep) => {
                      const isEnabled = ep.status._tag === "Enabled";

                      return h.div
                        .key(ep.endpointId)
                        .class("flex min-h-15 flex-col gap-2.5 px-4 py-3 text-ui")
                        .children(
                          h.div
                            .class(
                              "flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between",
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
                                ep.headerNames.length > 0 &&
                                  h.span.class("text-ui-xs text-ink-tertiary").children(
                                    tr.t("Webhooks.headersShown", {
                                      names: ep.headerNames.join(", "),
                                    }),
                                  ),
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
                                      ? WebhooksSettingsMsg.EndpointMutatedExternally({
                                          toastKey: null,
                                        })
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
                            ),
                          WebhookEditControl(h, {
                            key: `webhook-edit-${ep.endpointId}`,
                            onEmit: (event) =>
                              event._tag === "Saved"
                                ? WebhooksSettingsMsg.EndpointMutatedExternally({
                                    toastKey: "Webhooks.saved",
                                  })
                                : undefined,
                            props: {
                              busy: model.submitting,
                              endpoint: ep,
                              locale: h.props.locale,
                              workspaceId: h.props.workspaceId,
                            },
                          }),
                        );
                    }),
                  ),
            ),
        }),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Webhooks.deliveriesTitle") },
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
          onSome: (page) => {
            const failedByEndpoint = new Map<EndpointId, (typeof page.items)[number][]>();

            for (const row of page.items) {
              if (row.status === "failed" && enabledEndpointIds.has(row.endpointId)) {
                const existing = failedByEndpoint.get(row.endpointId) ?? [];

                existing.push(row);
                failedByEndpoint.set(row.endpointId, existing);
              }
            }

            const bulkResendGroups = [...failedByEndpoint.entries()]
              .map(([endpointId, rows]) => ({
                deliveryIds: failedToSendAgain(rows).map((id) => DeliveryId.make(id)),
                endpointId,
                url: endpointUrlById.get(endpointId) ?? endpointId,
              }))
              .filter(({ deliveryIds }) => deliveryIds.length > 0);

            return h.div.class("flex flex-col gap-3").children(
              bulkResendGroups.length > 0 &&
                h.div.class("flex flex-wrap items-center justify-end gap-2").children(
                  ...bulkResendGroups.map((group) =>
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: WebhooksSettingsMsg.ClickedResendAllFailed({
                        deliveryIds: group.deliveryIds,
                        endpointId: group.endpointId,
                      }),
                      size: "xs",
                      variant: "outline",
                    })
                      .key(`resend-failed-${group.endpointId}`)
                      .children(
                        icon(h, RefreshCw, "size-3"),
                        bulkResendGroups.length === 1
                          ? tr.t("Webhooks.sendAllFailed")
                          : `${tr.t("Webhooks.sendAllFailed")} (${group.url})`,
                      ),
                  ),
                ),
              page.items.length === 0
                ? uiEmptyState(h, {
                    illustration: emptyWebhooksIllustration(h),
                    title: tr.t("Webhooks.deliveriesEmpty", {
                      days: Duration.toDays(webhookRetention),
                    }),
                  })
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
            );
          },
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
    editColour: emptyTagDraft.colour,
    editing: false,
    editName: emptyTagDraft.name,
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

      const details = tagDetailsOf({ colour: $.model.editColour, name: $.model.editName });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.ChangeTag.make({
          commandId,
          input: {
            colour: details.value.colour,
            name: details.value.name,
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
    SubmittedEdit: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const details = tagDetailsOf({ colour: $.model.editColour, name: $.model.editName });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, lastAction: "change" as const, submitting: true }).run(
        PublishingUI.ChangeTag.make({
          input: {
            colour: details.value.colour,
            name: details.value.name,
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
        savedItemFailureAlert(h, model.failure, {
          kind: "tag",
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
                disabled:
                  model.submitting ||
                  Option.isNone(tagDetailsOf({ colour: model.editColour, name: model.editName })),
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
    colour: emptyTagDraft.colour,
    failure: null,
    name: emptyTagDraft.name,
    pendingTagId: null,
    submitting: false,
  }),
  update: {
    AllocatedTagId: ($, { tagId }) => {
      const details = tagDetailsOf({ colour: $.model.colour, name: $.model.name });

      if (Option.isNone(details)) {
        return $.evolve({ pendingTagId: null, submitting: false });
      }

      return $.evolve({ pendingTagId: tagId, submitting: true }).run(
        PublishingUI.CreateTag.make({
          input: {
            colour: details.value.colour,
            name: details.value.name,
            tagId: TagId.make(tagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagsSettingsMsg.CreateFailed({ failure }),
            onSuccess: () => TagsSettingsMsg.Created(),
          }),
        ),
      );
    },
    ChangedColour: ($, { colour }) => $.evolve({ colour, failure: null }),
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.pendingTagId === null) {
        return $.model;
      }

      const details = tagDetailsOf({ colour: $.model.colour, name: $.model.name });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.CreateTag.make({
          commandId,
          input: {
            colour: details.value.colour,
            name: details.value.name,
            tagId: TagId.make($.model.pendingTagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagsSettingsMsg.CreateFailed({ failure }),
            onSuccess: () => TagsSettingsMsg.Created(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    Created: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        colour: emptyTagDraft.colour,
        failure: null,
        name: emptyTagDraft.name,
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
      if (
        $.model.submitting ||
        Option.isNone(tagDetailsOf({ colour: $.model.colour, name: $.model.name }))
      ) {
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
    const canSubmit = Option.isSome(tagDetailsOf({ colour: model.colour, name: model.name }));
    const colourOptions = Colour.literals.map((c) => ({
      label: tr.t("Tags.colourName", { colour: c }),
      value: c,
    }));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        savedItemFailureAlert(h, model.failure, {
          kind: "tag",
          locale: h.props.locale,
          onRetry: (commandId) => TagsSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        {
          description: `${tr.t("Tags.description")} ${tr.t("Tags.nameHint", { max: maxTagNameLength })}`,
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
                        colour: Option.getOrElse(decodeColour(value), () => emptyTagDraft.colour),
                      }),
                    options: colourOptions,
                    value: model.colour,
                  }),
                ),
                uiButton(h, {
                  disabled: model.submitting || !canSubmit,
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
                ? uiEmptyState(h, {
                    illustration: emptyTagsIllustration(h),
                    title: tr.t("Tags.empty"),
                  })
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
  LanguageSaved: { language: LocaleSchema },
});

const reloadLanguageCmd = Command.make(
  "Preferences/ReloadLanguage",
  {
    args: Schema.Struct({
      language: LocaleSchema,
      pathname: Schema.String,
    }),
  },
  ({ language, pathname }) =>
    Effect.sync(() => {
      loadAnew(localizePath(pathname, language));
    }),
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
            AuthUpdateLocaleCommand.make({ locale: language }).pipe(
              Command.map(() => PreferencesMsg.LanguageSaved({ language })),
            ),
          ),
    LanguageSaved: ($, { language }) =>
      $.run(reloadLanguageCmd.make({ language, pathname: $.props.pathname }).pipe(Command.asNoop)),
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

// ---------------------------------------------------------------------------
// Account Profile, Legal / GDPR Disclosures & Account Closure (/settings/account)
// ---------------------------------------------------------------------------

const retryAccountPageCmd = Command.make(
  "AccountProfile/RetryReads",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) =>
    Effect.all([
      AccessUI.Closure.invalidate({ key: UserId.make(userId) }),
      LegalUI.Connections.invalidate({ input: {} }),
    ]).pipe(Effect.asVoid),
);

const AccountProfileMsg = UiSchema.TaggedEnum({
  ChangedConfirmEmail: { value: Schema.String },
  ClickedCancelClose: {},
  ClickedLoadMoreConnections: {},
  ClickedOpenClose: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  CloseFailed: { failure: AccessUI.CloseAccount.error },
  CloseRequested: {},
  SubmittedClose: {},
});

export const AccountProfilePage = Html.component({
  message: AccountProfileMsg,
  model: Schema.Struct({
    closing: Schema.Boolean,
    confirmEmail: Schema.String,
    confirmOpen: Schema.Boolean,
    failure: Schema.NullOr(AccessUI.CloseAccount.error),
    requested: Schema.Boolean,
  }),
  name: "AccountProfilePage",
  props: Schema.Struct({
    locale: LocaleSchema,
    user: SessionUserSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    closure: {
      args: ({ props }) => ({ key: UserId.make(props.user.id) }),
      query: AccessUI.Closure,
    },
    connections: {
      args: () => ({ input: {} }),
      query: LegalUI.Connections,
    },
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: () => ({
    closing: false,
    confirmEmail: "",
    confirmOpen: false,
    failure: null,
    requested: false,
  }),
  update: {
    ChangedConfirmEmail: ($, { value }) => $.evolve({ confirmEmail: value, failure: null }),
    ClickedCancelClose: ($) => $.evolve({ confirmEmail: "", confirmOpen: false, failure: null }),
    ClickedLoadMoreConnections: ($) => $.loadMore("connections"),
    ClickedOpenClose: ($) => $.evolve({ confirmEmail: "", confirmOpen: true, failure: null }),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true, failure: null }).run(
            AccessUI.CloseAccount.make({
              commandId,
              input: { userId: UserId.make($.props.user.id) },
            }).pipe(
              Command.match({
                onFailure: (failure) => AccountProfileMsg.CloseFailed({ failure }),
                onSuccess: () => AccountProfileMsg.CloseRequested(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryAccountPageCmd.make({ userId: $.props.user.id }).pipe(Command.asNoop)),
    CloseFailed: ($, { failure }) => $.evolve({ closing: false, failure }),
    CloseRequested: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        closing: false,
        confirmEmail: "",
        confirmOpen: false,
        failure: null,
        requested: true,
      }).run(
        retryAccountPageCmd.make({ userId: $.props.user.id }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "account-close-requested",
          title: tr.t("AccountSettings.delete.deleted"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    SubmittedClose: ($) => {
      const matches =
        $.model.confirmEmail.trim().toLowerCase() === $.props.user.email.trim().toLowerCase();

      if ($.model.closing || !matches) {
        return $.model;
      }

      return $.evolve({ closing: true, failure: null }).run(
        AccessUI.CloseAccount.make({
          input: { userId: UserId.make($.props.user.id) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AccountProfileMsg.CloseFailed({ failure }),
            onSuccess: () => AccountProfileMsg.CloseRequested(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const locale = h.props.locale;

    const workspaceNames: Record<string, string> = Option.match(
      AsyncResult.value(h.queries.workspaces),
      {
        onNone: () => ({}),
        onSome: (list) =>
          Object.fromEntries(list.workspaces.map((w) => [w.workspaceId, w.name] as const)),
      },
    );

    const closureState = Option.match(AsyncResult.value(h.queries.closure), {
      onNone: () => null,
      onSome: (snapshot) => Option.getOrNull(snapshot.state),
    });

    const closingState = closingOf(closureState, workspaceNames);
    const isClosing =
      model.requested ||
      Option.match(closingState, {
        onNone: () => false,
        onSome: (c) => c._tag === "Closing",
      });
    const heldWorkspaces = Option.match(closingState, {
      onNone: () => [],
      onSome: (c) => (c._tag === "Held" ? c.workspaces : []),
    });

    const emailMatches =
      model.confirmEmail.trim().toLowerCase() === h.props.user.email.trim().toLowerCase();
    const connectionsFailure = readFailureOf(h.queries.connections);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.description", { email: h.props.user.email }),
          title: tr.t("WorkspaceShell.pages.account"),
        },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { label: tr.t("AccountSettings.profile.name") },
            h.span.class("text-ui text-foreground").children(h.props.user.name),
          ),
          uiSettingsRow(
            h,
            {
              description: tr.t("AccountSettings.profile.emailHint"),
              label: tr.t("AccountSettings.profile.email"),
            },
            h.span.class("text-ui text-foreground").children(h.props.user.email),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.export.description"),
          title: tr.t("AccountSettings.export.title"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-3").children(
              h.p.class("text-ui-xs text-ink-tertiary").children(
                tr.t("AccountSettings.legalHold.identification", {
                  accountYears: retentionPeriods.legalAccount.years,
                  identityYears: retentionPeriods.legalIdentity.years,
                }),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.h3
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("AccountSettings.privacy.rightsTitle")),
                uiListFrame(
                  h,
                  ...dataRights.map((item) =>
                    h.div
                      .key(item.id)
                      .class("flex flex-col gap-1 px-4 py-3 text-ui-xs")
                      .children(
                        h.div
                          .class("flex flex-wrap items-center gap-2")
                          .children(
                            uiBadge(
                              h,
                              tr.t("AccountSettings.privacy.article", { article: item.article }),
                              "outline",
                            ),
                            h.span
                              .class("font-medium text-foreground")
                              .children(item.right[locale]),
                          ),
                        h.p.class("text-ink-tertiary").children(item.how[locale]),
                      ),
                  ),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.h3
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("AccountSettings.privacy.recipientsTitle")),
                uiListFrame(
                  h,
                  ...recipientCategories.map((item, idx) =>
                    h.div
                      .key(`recipient-${String(idx)}`)
                      .class("px-4 py-2.5 text-ui-xs text-ink-secondary")
                      .children(item.recipient[locale]),
                  ),
                ),
              ),
              uiAlert(h, {
                description: complaintRight[locale],
                title: tr.t("AccountSettings.privacy.complaintTitle"),
              }),
            ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.legalHold.exported"),
          title: tr.t("Staff.legal.answer.connections"),
        },
        Option.match(AsyncResult.value(h.queries.connections), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.connections)
              ? readFailureAlert(h, connectionsFailure, {
                  fallbackKey: "Refusals.generic",
                  locale,
                  onRetry: AccountProfileMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (page) =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.connections) &&
                readFailureAlert(h, connectionsFailure, {
                  fallbackKey: "Refusals.generic",
                  locale,
                  onRetry: AccountProfileMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              page.items.length === 0
                ? uiEmptyState(h, {
                    illustration: emptyChannelsIllustration(h),
                    title: tr.t("Staff.legal.answer.noConnections"),
                  })
                : uiListFrame(
                    h,
                    ...page.items.map((conn) =>
                      h.div
                        .key(conn.id)
                        .class(
                          "flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-ui-xs",
                        )
                        .children(
                          h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                            h.div.class("flex flex-wrap items-center gap-2").children(
                              uiBadge(
                                h,
                                tr.t("Staff.legal.answer.signedInWith", {
                                  way: conn.signedInWith,
                                }),
                                "secondary",
                              ),
                              h.span
                                .class("font-mono text-foreground")
                                .children(conn.protocol.toUpperCase()),
                              conn.address !== null &&
                                h.span.class("font-mono text-ink-tertiary").children(conn.address),
                            ),
                          ),
                          h.span
                            .class("tabular-nums text-ink-tertiary")
                            .children(formatMediumDate(locale, conn.at)),
                        ),
                    ),
                  ),
              page.more._tag === "Available" &&
                h.div.class("flex justify-center").children(
                  uiButton(h, {
                    disabled: h.queries.connections.waiting,
                    onPress: AccountProfileMsg.ClickedLoadMoreConnections(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("InboxList.showMore")),
                ),
            ),
        }),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.delete.description"),
          title: tr.t("AccountSettings.delete.title"),
        },
        model.failure !== null &&
          settingsCommandFailureAlert(h, model.failure, {
            locale,
            onRetry: (commandId) => AccountProfileMsg.ClickedRetryCommand({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        heldWorkspaces.length > 0 &&
          uiSettingsCard(
            h,
            uiSettingsCardBody(
              h,
              h.div.class("flex flex-col gap-2.5").children(
                uiAlert(h, {
                  description: tr.t("AccountSettings.delete.lastOwnerDescription"),
                  title: tr.t("AccountSettings.delete.lastOwnerTitle"),
                  variant: "destructive",
                }),
                uiListFrame(
                  h,
                  ...heldWorkspaces.map((ws) =>
                    h.div
                      .key(ws.workspaceId)
                      .class("flex items-center justify-between gap-2 px-4 py-2.5 text-ui")
                      .children(
                        h.span.class("font-medium text-foreground").children(ws.name),
                        uiLinkButton(h, {
                          href: localizePath(`/${ws.workspaceId}/settings/members`, locale),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("WorkspaceShell.pages.members")),
                      ),
                  ),
                ),
              ),
            ),
          ),
        uiSettingsCard(
          h,
          isClosing
            ? uiSettingsCardBody(
                h,
                uiAlert(h, {
                  description: tr.t("AccountSettings.delete.deleted"),
                  title: tr.t("AccountSettings.delete.deleting"),
                }),
              )
            : !model.confirmOpen
              ? uiSettingsRow(
                  h,
                  {
                    description: tr.t("Settings.dangerZone"),
                    label: tr.t("AccountSettings.delete.title"),
                  },
                  uiButton(h, {
                    disabled: model.closing,
                    onPress: AccountProfileMsg.ClickedOpenClose(),
                    size: "sm",
                    variant: "destructive",
                  }).children(tr.t("AccountSettings.delete.open")),
                )
              : uiSettingsCardBody(
                  h,
                  h.form
                    .on("submit", () => AccountProfileMsg.SubmittedClose(), {
                      preventDefault: true,
                    })
                    .class("flex flex-col gap-3")
                    .children(
                      h.p
                        .class("text-ui font-medium text-foreground")
                        .children(tr.t("AccountSettings.delete.confirmTitle")),
                      h.p
                        .class("text-ui-xs text-ink-tertiary")
                        .children(tr.t("AccountSettings.delete.closeDescription")),
                      h.div.class("flex flex-col gap-1").children(
                        h.label
                          .attr("for", "close-account-confirm-email")
                          .class(labelClasses)
                          .children(
                            tr.t("AccountSettings.delete.typeEmail", {
                              email: h.props.user.email,
                            }),
                          ),
                        uiInput(h, {
                          id: "close-account-confirm-email",
                          onUpdate: (value) => AccountProfileMsg.ChangedConfirmEmail({ value }),
                          placeholder: h.props.user.email,
                          required: true,
                          type: "email",
                          value: model.confirmEmail,
                        }),
                      ),
                      h.div.class("flex items-center justify-end gap-2").children(
                        uiButton(h, {
                          disabled: model.closing,
                          onPress: AccountProfileMsg.ClickedCancelClose(),
                          size: "sm",
                          variant: "ghost",
                        }).children(tr.t("Settings.cancel")),
                        uiButton(h, {
                          disabled: model.closing || !emailMatches,
                          size: "sm",
                          type: "submit",
                          variant: "destructive",
                        }).children(
                          model.closing
                            ? tr.t("AccountSettings.delete.deleting")
                            : tr.t("AccountSettings.delete.confirm"),
                        ),
                      ),
                    ),
                ),
        ),
      ),
    );
  },
});

export const renderAccountProfilePage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly user: SessionUser;
    readonly workspaceId: string;
  },
) =>
  AccountProfilePage(h, {
    key: `account-profile-${options.user.id}`,
    props: {
      locale: options.locale,
      user: options.user,
      workspaceId: options.workspaceId,
    },
  });

const AccountSecuritySession = AuthSessionItemSchema;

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

const AccountSessionsErrorSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  status: Schema.Number,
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
  RevokeFailed: { errorKey: Schema.String },
  RevokeOthersAnswered: { error: Schema.NullOr(AccountSessionsErrorSchema) },
});

const settleRevokeOthersCmd = Command.make(
  "AccountSecurity/SettleRevokeOthers",
  { args: Schema.Struct({ error: Schema.NullOr(AccountSessionsErrorSchema) }) },
  ({ error }) =>
    Effect.promise(async () => {
      let refusedReason: SettingsErrorKey = "unknown";
      let signedOut = false;

      await signOutOtherSessions({
        refused: (reason) => {
          refusedReason = reason;
        },
        revoke: async () => ({ error }),
        signedOut: () => {
          signedOut = true;
        },
      });

      return signedOut
        ? AccountSessionsMsg.RevokedOthers()
        : AccountSessionsMsg.RevokeFailed({ errorKey: refusedReason });
    }),
);

const refreshSessionCmd = Command.make("AccountSecurity/RefreshSession", {}, () =>
  CurrentSessionQuery.invalidate({}),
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
            AuthDisableTwoFactorCommand.make({ password: $.model.password }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountTwoFactorMsg.TwoFactorFailed({
                    message: wordSettingsAuthError(error, createTranslator($.props.locale)),
                  }),
                onSuccess: () => AccountTwoFactorMsg.TwoFactorDisabled(),
              }),
            ),
          ),
    SubmittedEnableTwoFactor: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.password).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            AuthEnableTwoFactorCommand.make({ password: $.model.password }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountTwoFactorMsg.TwoFactorFailed({
                    message: wordSettingsAuthError(error, createTranslator($.props.locale)),
                  }),
                onSuccess: ({ backupCodes, totpUri }) =>
                  AccountTwoFactorMsg.TwoFactorEnrolled({ backupCodes, totpUri }),
              }),
            ),
          ),
    SubmittedVerifyTotp: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.totpCode).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            AuthVerifyTotpCommand.make({ code: $.model.totpCode }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountTwoFactorMsg.TwoFactorFailed({
                    message: wordSettingsAuthError(error, createTranslator($.props.locale)),
                  }),
                onSuccess: () => AccountTwoFactorMsg.TwoFactorVerified(),
              }),
            ),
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
                  h.div
                    .class("flex justify-center py-2")
                    .children(qrCodeSvg(h, Redacted.value(model.totpUri), 180)),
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
    }).run(
      AuthListSessionsCommand.make({}).pipe(
        Command.map(({ fresh, sessions }) => AccountSessionsMsg.Loaded({ fresh, sessions })),
      ),
    ),
  update: {
    ClickedRevokeOne: ($, { id, token }) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(
            AuthRevokeSessionCommand.make({ token }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountSessionsMsg.RevokeFailed({
                    errorKey: settingsErrorKey({ code: error.code, status: error.status ?? 0 }),
                  }),
                onSuccess: () => AccountSessionsMsg.RevokedOne({ id }),
              }),
            ),
          ),
    ClickedRevokeOthers: ($) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(
            AuthRevokeOtherSessionsCommand.make({}).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountSessionsMsg.RevokeOthersAnswered({
                    error: { code: error.code, status: error.status ?? 0 },
                  }),
                onSuccess: () => AccountSessionsMsg.RevokeOthersAnswered({ error: null }),
              }),
            ),
          ),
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
        AuthListSessionsCommand.make({}).pipe(
          Command.map(({ fresh, sessions }) => AccountSessionsMsg.Loaded({ fresh, sessions })),
        ),
        ShowToastCommand.make({
          id: "sessions-revoked",
          title: tr.t("AccountSettings.sessions.othersRevoked"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    RevokeFailed: ($, { errorKey }) => $.evolve({ error: errorKey, revoking: false }),
    RevokeOthersAnswered: ($, { error }) => $.run(settleRevokeOthersCmd.make({ error })),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-3").children(
      model.error !== null &&
        uiAlert(h, { description: tr.t(`Settings.errors.${model.error}`), variant: "destructive" }),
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
      h.div.class("contents").children(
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
      ),
    );
  },
});
