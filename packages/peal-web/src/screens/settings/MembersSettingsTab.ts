import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Search, ShieldCheck, X } from "lucide";
import {
  Email as InviteEmailSchema,
  InvitationId,
  normalized as normalizeEmail,
} from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { Role, roles } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import {
  isMissingPermissionResult,
  matchSettingsCommand,
  outcomeToastMessage,
  queryDenialMsg,
  SettledFields,
  settingsCard,
  settingsSection,
  SettingsTabEvents,
} from "#screens/settings/shared";
import { AccessUI } from "#sync/domain";
import { DenialTagSchema } from "#sync/refusals";
import { DirectoryMemberSchema, FetchMemberDirectoryCommand } from "#sync/rest";
import { Avatar } from "#ui/avatar";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import {
  Dialog,
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Input } from "#ui/input";
import { withPealPositioning } from "#ui/positioning";
import {
  Select,
  SelectItem,
  SelectLabel,
  SelectPopup,
  SelectPositioner,
  SelectTrigger,
} from "#ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import { ToastProvider, toastError } from "#ui/toast";

const roleLabelKey: Readonly<Record<Role, MessageKey>> = {
  owner: "settings.role.owner",
  admin: "settings.role.admin",
  editor: "settings.role.editor",
  contributor: "settings.role.contributor",
  viewer: "settings.role.viewer",
};

const RoleFilterSchema = Schema.Union([Schema.Literal("all"), Role]);
type RoleFilter = typeof RoleFilterSchema.Type;

const NewInvitationIdCommand = Command.make("peal/settings/NewInvitationId", {}, () =>
  Effect.sync(() => InvitationId.make(`inv_${SecureRandom.uuidV4Unsafe().replaceAll("-", "")}`)),
);

const MembersTabMsg = UiSchema.TaggedEnum({
  DirectoryLoaded: {
    ok: Schema.Boolean,
    items: Schema.Array(DirectoryMemberSchema),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  SearchChanged: { value: Schema.String },
  RoleFilterChanged: { filter: RoleFilterSchema },
  OpenedInviteDialog: {},
  ClosedInviteDialog: {},
  InviteEmailChanged: { value: Schema.String },
  InviteRoleChanged: { role: Role },
  SetOpenSelect: { key: Schema.String, open: Schema.Boolean },
  SubmittedInvite: {},
  PreparedInvitationId: { invitationId: InvitationId },
  CancelledInvitation: { invitationId: InvitationId },
  ChangedMemberRole: { userId: UserId, role: Role },
  RequestedRemoveMember: { userId: Schema.String },
  CancelledRemoveMember: {},
  ConfirmedRemoveMember: { userId: UserId },
  MutationSettled: {
    ...SettledFields,
    fromInvite: Schema.Boolean,
    refreshDirectory: Schema.Boolean,
    clearedInvite: Schema.Boolean,
  },
  DetectedDenial: { tag: DenialTagSchema },
});

const fetchDirectoryCmd = (workspaceId: WorkspaceId) =>
  FetchMemberDirectoryCommand.make({ workspaceId }).pipe(
    Command.map((res) =>
      res._tag === "Loaded"
        ? MembersTabMsg.DirectoryLoaded({
            ok: true,
            items: [...res.items],
            error: null,
            denial: null,
          })
        : MembersTabMsg.DirectoryLoaded({
            ok: false,
            items: [],
            error: res.message,
            denial: res.denial,
          }),
    ),
  );

/**
 * Wide-layout Workspace Members management tab:
 * - Top toolbar with search input, role filter, and right-aligned `Invite` button
 *   opening a clean modal Dialog (zero permanent inline invite form).
 * - Full-width `#ui/table` for active members and quiet card for pending invitations.
 */
export const MembersSettingsTab = Html.component({
  name: "MembersSettingsTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({
    directory: Schema.Array(DirectoryMemberSchema),
    searchQuery: Schema.String,
    roleFilter: RoleFilterSchema,
    inviteOpen: Schema.Boolean,
    inviteEmail: Schema.String,
    inviteRole: Role,
    openSelectKey: Schema.NullOr(Schema.String),
    inviting: Schema.Boolean,
    confirmRemoveUserId: Schema.NullOr(Schema.String),
  }),
  message: MembersTabMsg,
  events: SettingsTabEvents,
  queries: {
    members: {
      query: AccessUI.Members,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => MembersTabMsg.DetectedDenial({ tag })),
    },
    invitations: {
      query: AccessUI.PendingInvitations,
      args: ({ props }) => ({ input: { workspaceId: props.workspaceId } }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => MembersTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: ($) =>
    $.set({
      directory: [],
      searchQuery: "",
      roleFilter: "all",
      inviteOpen: false,
      inviteEmail: "",
      inviteRole: "editor",
      openSelectKey: null,
      inviting: false,
      confirmRemoveUserId: null,
    }).run(fetchDirectoryCmd($.props.workspaceId)),
  update: {
    DirectoryLoaded: ($, { ok, items, error, denial }) => {
      if (ok) {
        return $.evolve({ directory: items });
      }
      if (denial !== null) {
        return $.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return error === null ? $.model : $.send(ToastProvider, toastError("settings-error", error));
    },

    SearchChanged: ($, { value }) => $.evolve({ searchQuery: value }),

    RoleFilterChanged: ($, { filter }) => $.evolve({ roleFilter: filter, openSelectKey: null }),

    OpenedInviteDialog: ($) =>
      $.evolve({ inviteOpen: true, inviteEmail: "", inviteRole: "editor", openSelectKey: null }),

    ClosedInviteDialog: ($) =>
      $.model.inviting ? $.model : $.evolve({ inviteOpen: false, openSelectKey: null }),

    InviteEmailChanged: ($, { value }) => $.evolve({ inviteEmail: value }),

    InviteRoleChanged: ($, { role }) => $.evolve({ inviteRole: role, openSelectKey: null }),

    SetOpenSelect: ($, { key, open }) => {
      if (open) {
        return $.model.openSelectKey === key ? $.model : $.evolve({ openSelectKey: key });
      }
      return $.model.openSelectKey === key ? $.evolve({ openSelectKey: null }) : $.model;
    },

    SubmittedInvite: ($) => {
      if ($.model.inviting) {
        return $.model;
      }
      const email = normalizeEmail($.model.inviteEmail);
      const valid = Schema.decodeOption(InviteEmailSchema)(email);
      if (Option.isNone(valid)) {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.members.invalidEmail")),
        );
      }
      return $.evolve({ inviting: true }).run(
        NewInvitationIdCommand.make({}).pipe(
          Command.map((invitationId) => MembersTabMsg.PreparedInvitationId({ invitationId })),
        ),
      );
    },

    PreparedInvitationId: ($, { invitationId }) => {
      const email = normalizeEmail($.model.inviteEmail);
      return $.run(
        matchSettingsCommand(
          AccessUI.Invite.make({
            input: {
              workspaceId: $.props.workspaceId,
              invitationId,
              invitee: Invitee.plain(inviteeSubject(invitationId), email),
              role: $.model.inviteRole,
            },
          }),
          (outcome) =>
            MembersTabMsg.MutationSettled({
              ...outcome,
              fromInvite: true,
              refreshDirectory: false,
              clearedInvite: outcome.ok,
            }),
        ),
      );
    },

    CancelledInvitation: ($, { invitationId }) =>
      $.run(
        matchSettingsCommand(
          AccessUI.CancelInvitation.make({
            input: { workspaceId: $.props.workspaceId, invitationId },
          }),
          (outcome) =>
            MembersTabMsg.MutationSettled({
              ...outcome,
              fromInvite: false,
              refreshDirectory: false,
              clearedInvite: false,
            }),
        ),
      ),

    ChangedMemberRole: ($, { userId, role }) =>
      $.evolve({ openSelectKey: null }).run(
        matchSettingsCommand(
          AccessUI.ChangeRole.make({
            input: { workspaceId: $.props.workspaceId, userId, role },
          }),
          (outcome) =>
            MembersTabMsg.MutationSettled({
              ...outcome,
              fromInvite: false,
              refreshDirectory: outcome.ok,
              clearedInvite: false,
            }),
        ),
      ),

    RequestedRemoveMember: ($, { userId }) => $.evolve({ confirmRemoveUserId: userId }),

    CancelledRemoveMember: ($) => $.evolve({ confirmRemoveUserId: null }),

    ConfirmedRemoveMember: ($, { userId }) =>
      $.evolve({ confirmRemoveUserId: null }).run(
        matchSettingsCommand(
          AccessUI.RemoveMember.make({
            input: { workspaceId: $.props.workspaceId, userId },
          }),
          (outcome) =>
            MembersTabMsg.MutationSettled({
              ...outcome,
              fromInvite: false,
              refreshDirectory: outcome.ok,
              clearedInvite: false,
            }),
        ),
      ),

    MutationSettled: (
      $,
      { ok, fromInvite, refreshDirectory, clearedInvite, status, error, denial },
    ) => {
      const base = $.evolve({
        inviting: fromInvite ? false : $.model.inviting,
        inviteOpen: fromInvite && ok ? false : $.model.inviteOpen,
        inviteEmail: ok && clearedInvite ? "" : $.model.inviteEmail,
      });
      const toastMsg = outcomeToastMessage({ ok, status, error, denial });
      const withToast = toastMsg === null ? base : base.send(ToastProvider, toastMsg);
      if (denial !== null) {
        return withToast.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return ok && refreshDirectory
        ? withToast.run(fetchDirectoryCmd($.props.workspaceId))
        : withToast;
    },

    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const membersSnap = Option.getOrUndefined(AsyncResult.value(h.queries.members));
    const roster = membersSnap === undefined ? undefined : Option.getOrUndefined(membersSnap.state);
    const pendingVal = Option.getOrUndefined(AsyncResult.value(h.queries.invitations));
    const directoryById = new Map(model.directory.map((item) => [item.userId, item]));
    const allMembers = Object.entries(roster?.members ?? {}).toSorted(([a], [b]) =>
      a.localeCompare(b),
    );
    const needle = model.searchQuery.trim().toLowerCase();
    const filteredMembers = allMembers.filter(([rawUserId, memberRole]) => {
      if (model.roleFilter !== "all" && memberRole !== model.roleFilter) {
        return false;
      }
      if (needle === "") {
        return true;
      }
      const dir = directoryById.get(rawUserId);
      const haystack = `${dir?.name ?? ""} ${dir?.email ?? ""} ${rawUserId}`.toLowerCase();
      return haystack.includes(needle);
    });
    const pendingList = pendingVal?.invitations ?? [];
    const roleItems = roles.map((r) => ({ value: r, label: t(roleLabelKey[r]) }));
    const filterRoleItems: ReadonlyArray<{ readonly value: RoleFilter; readonly label: string }> = [
      { value: "all", label: t("settings.members.allRoles") },
      ...roleItems,
    ];

    const renderRoleSelect = (options: {
      readonly selectKey: string;
      readonly id?: string | undefined;
      readonly value: Role;
      readonly label: string;
      readonly visibleLabel?: string | undefined;
      readonly size: "sm" | "default";
      readonly align: "start" | "end";
      readonly minWidthClass: string;
      readonly disabled?: boolean | undefined;
      readonly onPick: (role: Role) => typeof MembersTabMsg.Type;
    }) =>
      Select(h, {
        key: `role-select-${options.selectKey}`,
        props: {
          ...(options.id === undefined ? {} : { id: options.id }),
          open: model.openSelectKey === options.selectKey,
          modal: false,
          alignItemWithTrigger: false,
          value: options.value,
          disabled: options.disabled,
          items: roleItems,
          ...withPealPositioning({ side: "bottom", align: options.align, sideOffset: 4 }),
        },
        onEmit: (event) =>
          Match.value(event).pipe(
            Match.tags({
              RequestedOpen: () =>
                MembersTabMsg.SetOpenSelect({ key: options.selectKey, open: true }),
              RequestedClose: () =>
                MembersTabMsg.SetOpenSelect({ key: options.selectKey, open: false }),
              Picked: (picked) => {
                const decoded = Schema.decodeUnknownOption(Role)(picked.value);
                return Option.isSome(decoded) ? options.onPick(decoded.value) : undefined;
              },
            }),
            Match.orElse(() => undefined),
          ),
        view: (select) =>
          h.div
            .class(options.visibleLabel === undefined ? "inline-flex" : "flex flex-col gap-1.5")
            .children(
              options.visibleLabel !== undefined &&
                SelectLabel(h, select).children(options.visibleLabel),
              SelectTrigger(h, select, {
                variant: "field",
                size: options.size,
                label: options.visibleLabel === undefined ? options.label : undefined,
                class: options.minWidthClass,
              }),
              select.mounted &&
                SelectPositioner(h, select).children(
                  SelectPopup(h, select, {
                    label: options.visibleLabel === undefined ? options.label : undefined,
                  }).children(
                    ...roleItems.map((item) =>
                      SelectItem(h, select, { value: item.value, label: item.label }),
                    ),
                  ),
                ),
            ),
      });

    const renderPendingCard = () => {
      if (isMissingPermissionResult(h.queries.invitations)) {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
            .children(t("settings.error.permission")),
        );
      }
      if (pendingList.length === 0) {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
            .children(t("settings.members.pendingEmpty")),
        );
      }
      return settingsCard(
        h,
        ...pendingList.map((inv) =>
          h.div
            .key(`inv-${inv.invitationId}`)
            .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
            .children(
              h.div
                .class("flex min-w-0 flex-1 items-center gap-2")
                .children(
                  h.span
                    .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                    .children(inv.email ?? inv.invitationId),
                  Badge(h).children(t(roleLabelKey[inv.role])),
                ),
              Button(h, {
                variant: "ghost",
                size: "pill-compact",
                onPress: MembersTabMsg.CancelledInvitation({ invitationId: inv.invitationId }),
              }).children(t("settings.members.cancelInvite")),
            ),
        ),
      );
    };

    return h.div.class("flex flex-col gap-6").children(
      // Top filter + invite bar
      h.div.class("flex flex-wrap items-center justify-between gap-2.5").children(
        h.div.class("flex min-w-0 flex-1 flex-wrap items-center gap-2").children(
          h.div.class("relative min-w-[200px] flex-1 max-w-[340px]").children(
            icon(h, Search, {
              class:
                "pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-tertiary",
            }),
            Input(h, {
              class: "pl-8",
              element: h.input.attrs({
                type: "search",
                placeholder: t("settings.members.searchPlaceholder"),
                "aria-label": t("settings.members.searchPlaceholder"),
              }),
              props: { value: model.searchQuery },
              onUpdate: ({ value }) => MembersTabMsg.SearchChanged({ value }),
            }),
          ),
          Select(h, {
            key: "members-role-filter",
            props: {
              open: model.openSelectKey === "role-filter",
              modal: false,
              alignItemWithTrigger: false,
              value: model.roleFilter,
              items: filterRoleItems,
              ...withPealPositioning({ side: "bottom", align: "start", sideOffset: 4 }),
            },
            onEmit: (event) =>
              Match.value(event).pipe(
                Match.tags({
                  RequestedOpen: () =>
                    MembersTabMsg.SetOpenSelect({ key: "role-filter", open: true }),
                  RequestedClose: () =>
                    MembersTabMsg.SetOpenSelect({ key: "role-filter", open: false }),
                  Picked: (picked) => {
                    const decoded = Schema.decodeUnknownOption(RoleFilterSchema)(picked.value);
                    return Option.isSome(decoded)
                      ? MembersTabMsg.RoleFilterChanged({ filter: decoded.value })
                      : undefined;
                  },
                }),
                Match.orElse(() => undefined),
              ),
            view: (select) =>
              h.div.class("inline-flex").children(
                SelectTrigger(h, select, {
                  variant: "field",
                  size: "default",
                  label: t("settings.members.roleLabel"),
                  class: "min-w-[132px]",
                }),
                select.mounted &&
                  SelectPositioner(h, select).children(
                    SelectPopup(h, select, { label: t("settings.members.roleLabel") }).children(
                      ...filterRoleItems.map((item) =>
                        SelectItem(h, select, { value: item.value, label: item.label }),
                      ),
                    ),
                  ),
              ),
          }),
        ),
        Button(h, {
          variant: "default",
          size: "default",
          onPress: MembersTabMsg.OpenedInviteDialog(),
        }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.members.inviteAction")),
      ),

      // Active members table
      settingsSection(
        h,
        `${t("settings.members.heading")} (${filteredMembers.length})`,
        undefined,
        filteredMembers.length === 0
          ? settingsCard(
              h,
              h.p
                .class("m-0 px-4 py-4 text-xs text-ink-tertiary")
                .children(t("settings.members.emptySearch")),
            )
          : TableContainer(h, { label: t("settings.members.heading") }).children(
              Table(h).children(
                TableHeader(h).children(
                  TableRow(h, { class: "hover:bg-transparent" }).children(
                    TableHead(h).children(t("settings.members.colMember")),
                    TableHead(h).children(t("settings.members.colSecurity")),
                    TableHead(h).children(t("settings.members.colRole")),
                    TableHead(h, { class: "text-right" }).children(
                      t("settings.members.colActions"),
                    ),
                  ),
                ),
                TableBody(h).children(
                  ...filteredMembers.map(([rawUserId, memberRole]) => {
                    const dir = directoryById.get(rawUserId);
                    const displayName = dir?.name ?? dir?.email ?? rawUserId;
                    const typedUserId = UserId.make(rawUserId);
                    const confirming = model.confirmRemoveUserId === rawUserId;
                    return TableRow(h)
                      .key(`member-${rawUserId}`)
                      .children(
                        TableCell(h).children(
                          h.div.class("flex min-w-0 items-center gap-2.5").children(
                            Avatar(h, {
                              key: `member-avatar-${rawUserId}`,
                              name: displayName,
                              size: "sm",
                            }),
                            h.div
                              .class("flex min-w-0 flex-col")
                              .children(
                                h.span
                                  .class("truncate text-[13px] font-medium text-ink-primary")
                                  .children(displayName),
                                dir?.email !== undefined &&
                                  dir.email !== null &&
                                  dir.name !== null &&
                                  h.span
                                    .class("truncate text-xs text-ink-tertiary")
                                    .children(dir.email),
                              ),
                          ),
                        ),
                        TableCell(h, { class: "whitespace-nowrap" }).children(
                          dir?.twoFactor
                            ? Badge(h).children(
                                icon(h, ShieldCheck, { class: "size-3 text-success-text" }),
                                t("settings.members.twoFactorOn"),
                              )
                            : h.span.class("text-xs text-ink-tertiary").children("—"),
                        ),
                        TableCell(h, { class: "whitespace-nowrap" }).children(
                          renderRoleSelect({
                            selectKey: `member:${rawUserId}`,
                            value: memberRole,
                            label: `${t("settings.members.roleLabel")} ${displayName}`,
                            size: "sm",
                            align: "end",
                            minWidthClass: "min-w-[124px]",
                            onPick: (role) =>
                              role === memberRole
                                ? MembersTabMsg.SetOpenSelect({
                                    key: `member:${rawUserId}`,
                                    open: false,
                                  })
                                : MembersTabMsg.ChangedMemberRole({ userId: typedUserId, role }),
                          }),
                        ),
                        TableCell(h, { class: "text-right whitespace-nowrap" }).children(
                          confirming
                            ? h.div.class("inline-flex items-center justify-end gap-1").children(
                                Button(h, {
                                  variant: "destructive",
                                  size: "pill-compact",
                                  onPress: MembersTabMsg.ConfirmedRemoveMember({
                                    userId: typedUserId,
                                  }),
                                }).children(t("settings.members.confirmRemove")),
                                Button(h, {
                                  variant: "ghost",
                                  size: "pill-compact",
                                  onPress: MembersTabMsg.CancelledRemoveMember(),
                                }).children(t("common.cancel")),
                              )
                            : Button(h, {
                                variant: "ghost",
                                size: "pill-compact",
                                onPress: MembersTabMsg.RequestedRemoveMember({
                                  userId: rawUserId,
                                }),
                              }).children(t("settings.members.remove")),
                        ),
                      );
                  }),
                ),
              ),
            ),
      ),

      // Pending invitations
      settingsSection(h, t("settings.members.pendingHeading"), undefined, renderPendingCard()),

      // Invite member modal Dialog
      Dialog(h, {
        key: "invite-member-dialog",
        props: { open: model.inviteOpen },
        onEmit: {
          RequestedOpen: () => MembersTabMsg.OpenedInviteDialog(),
          RequestedClose: () => MembersTabMsg.ClosedInviteDialog(),
          Settled: () => undefined,
        },
        view: (dialog) =>
          DialogPortal(h, dialog)?.children(
            DialogBackdrop(h, dialog),
            DialogViewport(h, dialog).children(
              DialogPopup(h, dialog, { class: "max-w-[440px] p-0" }).children(
                h.div
                  .class(
                    "flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-5 py-3.5",
                  )
                  .children(
                    h.div
                      .class("min-w-0")
                      .children(
                        DialogTitle(h, dialog).children(t("settings.members.inviteHeading")),
                        DialogDescription(h, dialog, { class: "mt-0.5 text-xs" }).children(
                          t("settings.members.inviteDialogDescription"),
                        ),
                      ),
                    dialog
                      .close(Button(h, { variant: "pill-ghost", size: "icon-xs" }))
                      .attr("aria-label", t("common.close"))
                      .children(icon(h, X, { class: "size-3.5" })),
                  ),
                h.form
                  .attrs({ novalidate: "" })
                  .class("flex flex-col gap-4 px-5 py-4")
                  .on("submit", MembersTabMsg.SubmittedInvite(), { preventDefault: true })
                  .children(
                    h.div.class("flex flex-col gap-1.5").children(
                      h.label
                        .attrs({ for: "settings-invite-email" })
                        .class("text-xs font-medium text-ink-secondary")
                        .children(t("settings.members.emailLabel")),
                      Input(h, {
                        element: h.input.attrs({
                          id: "settings-invite-email",
                          type: "email",
                          placeholder: t("settings.members.emailPlaceholder"),
                          autofocus: "",
                        }),
                        props: { value: model.inviteEmail, disabled: model.inviting },
                        onUpdate: ({ value }) => MembersTabMsg.InviteEmailChanged({ value }),
                      }),
                    ),
                    renderRoleSelect({
                      selectKey: "invite",
                      id: "settings-invite-role",
                      value: model.inviteRole,
                      label: t("settings.members.roleLabel"),
                      visibleLabel: t("settings.members.roleLabel"),
                      size: "default",
                      align: "start",
                      minWidthClass: "w-full",
                      disabled: model.inviting,
                      onPick: (role) => MembersTabMsg.InviteRoleChanged({ role }),
                    }),
                    DialogFooter(h, { class: "mt-1" }).children(
                      Button(h, {
                        variant: "ghost",
                        size: "default",
                        props: { disabled: model.inviting },
                        onPress: MembersTabMsg.ClosedInviteDialog(),
                      }).children(t("common.cancel")),
                      Button(h, {
                        variant: "default",
                        size: "default",
                        loading: model.inviting,
                        props: { type: "submit" },
                      }).children(
                        icon(h, Plus, { class: "size-3.5" }),
                        t("settings.members.inviteButton"),
                      ),
                    ),
                  ),
              ),
            ),
          ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
      }),
    );
  },
});
