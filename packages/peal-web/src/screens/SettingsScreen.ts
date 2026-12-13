import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { makeTabs } from "effect/ui/kit";
import { Check, KeyRound, Moon, Plus, Send, ShieldCheck, Sun, Trash2, Webhook, X } from "lucide";
import {
  Email as InviteEmailSchema,
  InvitationId,
  normalized as normalizeEmail,
} from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { readAnalytics } from "peal-domain-analytics/Permissions";
import type { Standing as BillingStanding } from "peal-domain-billing/Customer/Entitlements";
import type { Plan as BillingPlan } from "peal-domain-billing/Plan";
import { readMedia, uploadMedia } from "peal-domain-media/Grants";
import {
  defaultEmail,
  type Email as NotificationEmail,
} from "peal-domain-notifications/Preferences/Email";
import {
  createPosts,
  readPosts,
  schedulePosts,
  updatePosts,
} from "peal-domain-publishing/Permissions";
import { Role, roles } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readSocialAccounts } from "peal-domain-social-accounts/Permissions";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { ThemeModeSchema } from "#lib/theme";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute } from "#routes";
import { SidebarDrawerTrigger } from "#shell/Navigation";
import { ThemeMessage, ThemeProvider } from "#shell/providers";
import { AccessUI, BillingUI, NotificationsUI, WebhooksUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
  type DenialTag,
} from "#sync/refusals";
import {
  CreateApiKeyCommand,
  CreateWebhookEndpointCommand,
  DirectoryMemberSchema,
  FetchMemberDirectoryCommand,
} from "#sync/rest";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import { AlertBanner, ToggleSwitchRow } from "#ui/feedback";
import { Input } from "#ui/input";
import { Separator } from "#ui/separator";

const SettingsTabSchema = Schema.Literals([
  "general",
  "members",
  "keys",
  "webhooks",
  "notifications",
  "billing",
]);
type SettingsTab = typeof SettingsTabSchema.Type;

const SettingsTabs = makeTabs({ value: SettingsTabSchema });

const settingsTabs: ReadonlyArray<{ readonly id: SettingsTab; readonly label: string }> = [
  { id: "general", label: t("settings.tab.general") },
  { id: "members", label: t("settings.tab.members") },
  { id: "keys", label: t("settings.tab.keys") },
  { id: "webhooks", label: t("settings.tab.webhooks") },
  { id: "notifications", label: t("settings.tab.notifications") },
  { id: "billing", label: t("settings.tab.billing") },
];

const settingsTabItems = settingsTabs.map((tab) => ({ value: tab.id }));

const normalizeSettingsTab = (raw: string | null | undefined): SettingsTab =>
  raw === "general" ||
  raw === "members" ||
  raw === "keys" ||
  raw === "webhooks" ||
  raw === "notifications" ||
  raw === "billing"
    ? raw
    : "general";

const roleLabelKey: Readonly<Record<Role, MessageKey>> = {
  owner: "settings.role.owner",
  admin: "settings.role.admin",
  editor: "settings.role.editor",
  contributor: "settings.role.contributor",
  viewer: "settings.role.viewer",
};

const billingPlanLabelKey: Readonly<Record<BillingPlan, MessageKey>> = {
  free: "settings.billing.plan.free",
  starter: "settings.billing.plan.starter",
  pro: "settings.billing.plan.pro",
  business: "settings.billing.plan.business",
  agency: "settings.billing.plan.agency",
  payAsYouGo: "settings.billing.plan.payAsYouGo",
};

const billingStandingLabelKey: Readonly<Record<BillingStanding, MessageKey>> = {
  free: "settings.billing.standing.free",
  legacy: "settings.billing.standing.legacy",
  pastDue: "settings.billing.standing.pastDue",
  payAsYouGo: "settings.billing.standing.payAsYouGo",
};

const commonWebhookEvents: ReadonlyArray<SubscribableType> = [
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.finished",
  "social_account.connected",
  "social_account.reconnect_needed",
  "media.ready",
  "comment.received",
  "message.received",
];

const NotificationCategorySchema = Schema.Literals([
  "automations",
  "socialAccountReconnect",
  "comments",
  "feedStopped",
  "postFailed",
  "postPublished",
  "postReview",
  "postUnconfirmed",
  "recyclingEnded",
  "webhookFailing",
  "weeklyDigest",
]);

const notificationItems: ReadonlyArray<{
  readonly key: keyof NotificationEmail;
  readonly labelKey: MessageKey;
}> = [
  { key: "postFailed", labelKey: "settings.notifications.postFailed" },
  { key: "postUnconfirmed", labelKey: "settings.notifications.postUnconfirmed" },
  { key: "postPublished", labelKey: "settings.notifications.postPublished" },
  { key: "postReview", labelKey: "settings.notifications.postReview" },
  { key: "socialAccountReconnect", labelKey: "settings.notifications.socialAccountReconnect" },
  { key: "comments", labelKey: "settings.notifications.comments" },
  { key: "automations", labelKey: "settings.notifications.automations" },
  { key: "feedStopped", labelKey: "settings.notifications.feedStopped" },
  { key: "recyclingEnded", labelKey: "settings.notifications.recyclingEnded" },
  { key: "webhookFailing", labelKey: "settings.notifications.webhookFailing" },
  { key: "weeklyDigest", labelKey: "settings.notifications.weeklyDigest" },
];

const defaultApiKeyPermissions: ReadonlyArray<string> = [
  readPosts,
  createPosts,
  updatePosts,
  schedulePosts,
  readMedia,
  uploadMedia,
  readSocialAccounts,
  readAnalytics,
];

const isValidHttpsWebhookUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && parsed.hostname !== "";
  } catch {
    return false;
  }
};

const formatSettingsError = (failure: unknown): string => {
  if (extractDenialTagFromFailure(failure) === "SecondStepRequired") {
    return t("common.secondStepRequired");
  }
  if (typeof failure !== "object" || failure === null || !("_tag" in failure)) {
    return t("settings.error.action");
  }
  const tagged = failure as {
    readonly _tag: unknown;
    readonly rejection?: { readonly _tag?: unknown } | undefined;
  };
  if (tagged._tag === "Denied") {
    return t("settings.error.permission");
  }
  if (tagged._tag === "Rejected") {
    switch (tagged.rejection?._tag) {
      case "MissingPermission":
      case "PersonRequired":
        return t("settings.error.permission");
      case "SecondFactorRequired":
        return t("settings.general.twoStepOwnerNeeded");
      case "LastOwner":
        return t("settings.members.lastOwner");
      case "NoRoom":
        return t("settings.members.noRoom");
      default:
        return t("settings.error.action");
    }
  }
  return t("settings.error.action");
};

const isMissingPermissionResult = (result: AsyncResult.AsyncResult<unknown, unknown>): boolean =>
  AsyncResult.isFailure(result) && isRejectionQueryCause(result.cause, "MissingPermission");

const queryDenialMsg = <M>(
  result: AsyncResult.AsyncResult<unknown, unknown>,
  make: (tag: DenialTag) => M,
): M | undefined => {
  if (!AsyncResult.isFailure(result)) {
    return undefined;
  }
  const denial = extractQueryDenialTag(result.cause);
  return denial === null ? undefined : make(denial);
};

interface SettledOutcome {
  readonly ok: boolean;
  readonly status: string | null;
  readonly error: string | null;
  readonly denial: DenialTag | null;
}

const matchSettingsCommand = <A, E, R, K extends Command.Kind, M>(
  cmd: Command.Unmatched<A, E, R, K>,
  toMsg: (outcome: SettledOutcome) => M,
  successStatus: string = t("settings.saved"),
) =>
  cmd.pipe(
    Command.match({
      onSuccess: () =>
        toMsg({
          ok: true,
          status: successStatus,
          error: null,
          denial: null,
        }),
      onFailure: (failure) =>
        toMsg({
          ok: false,
          status: null,
          error: formatSettingsError(failure),
          denial: extractDenialTagFromFailure(failure),
        }),
    }),
  );

const NewInvitationIdCommand = Command.make("peal/settings/NewInvitationId", {}, () =>
  Effect.sync(() => InvitationId.make(`inv_${SecureRandom.uuidV4Unsafe().replaceAll("-", "")}`)),
);

const NewWebhookTestEventIdCommand = Command.make("peal/settings/NewTestEventId", {}, () =>
  Effect.sync(() => EventId.make(SecureRandom.uuidV4Unsafe())),
);

const InvalidateKeysCommand = Command.make("peal/settings/InvalidateKeys", {}, () =>
  AccessUI.Keys.invalidate(),
);

const InvalidateWebhooksCommand = Command.make("peal/settings/InvalidateWebhooks", {}, () =>
  WebhooksUI.Endpoints.invalidate(),
);

const SettingsTabEvents = UiSchema.TaggedEnum({
  BannerChanged: {
    status: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
  },
  WorkspaceUpdated: {},
  DenialDetected: { tag: DenialTagSchema },
});

const SettledFields = {
  ok: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  denial: Schema.NullOr(DenialTagSchema),
};

// ---------------------------------------------------------------------------
// General tab (`AccessUI.Members` only)
// ---------------------------------------------------------------------------

const GeneralTabMsg = UiSchema.TaggedEnum({
  NameChanged: { value: Schema.String },
  SavedName: {},
  SelectedTheme: { theme: ThemeModeSchema },
  ToggledTwoStep: { nextRequired: Schema.Boolean },
  MutationSettled: {
    ...SettledFields,
    action: Schema.Literals(["name", "twoStep"]),
  },
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsGeneralTab = Html.component({
  name: "SettingsGeneralTab",
  restore: false,
  props: Schema.Struct({
    workspace: Schema.String,
    workspaceId: WorkspaceId,
    workspaceName: Schema.String,
  }),
  model: Schema.Struct({
    nameDraft: Schema.String,
    nameDirty: Schema.Boolean,
    savingName: Schema.Boolean,
    savingTwoStep: Schema.Boolean,
  }),
  message: GeneralTabMsg,
  events: SettingsTabEvents,
  reads: {
    theme: ThemeProvider,
  },
  queries: {
    members: {
      query: AccessUI.Members,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => GeneralTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: ({ props }) => ({
    nameDraft: props.workspaceName,
    nameDirty: false,
    savingName: false,
    savingTwoStep: false,
  }),
  update: {
    NameChanged: ($, { value }) =>
      $.evolve({ nameDraft: value, nameDirty: true }).emit(
        SettingsTabEvents.BannerChanged({ status: null, error: null }),
      ),
    SavedName: ($) => {
      if ($.model.savingName) {
        return $.model;
      }
      const decoded = Schema.decodeOption(WorkspaceName)($.model.nameDraft);
      if (Option.isNone(decoded)) {
        return $.emit(
          SettingsTabEvents.BannerChanged({
            status: null,
            error: t("settings.general.invalidName"),
          }),
        );
      }
      return $.evolve({ savingName: true })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
          matchSettingsCommand(
            AccessUI.RenameWorkspace.make({
              input: { workspaceId: $.props.workspaceId, name: decoded.value },
            }),
            (outcome) => GeneralTabMsg.MutationSettled({ ...outcome, action: "name" }),
          ),
        );
    },
    SelectedTheme: ($, { theme }) => $.send(ThemeProvider, ThemeMessage.Set({ theme })),
    ToggledTwoStep: ($, { nextRequired }) => {
      if ($.model.savingTwoStep) {
        return $.model;
      }
      return $.evolve({ savingTwoStep: true })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
          matchSettingsCommand(
            AccessUI.RequireTwoStep.make({
              input: { workspaceId: $.props.workspaceId, required: nextRequired },
            }),
            (outcome) => GeneralTabMsg.MutationSettled({ ...outcome, action: "twoStep" }),
          ),
        );
    },
    MutationSettled: ($, { action, ok, status, error, denial }) => {
      const next = $.evolve({
        savingName: action === "name" ? false : $.model.savingName,
        savingTwoStep: action === "twoStep" ? false : $.model.savingTwoStep,
        nameDirty: action === "name" && ok ? false : $.model.nameDirty,
      }).emit(
        SettingsTabEvents.BannerChanged({
          status: ok ? status : null,
          error: ok ? null : error,
        }),
      );
      if (denial !== null) {
        return next.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return ok ? next.emit(SettingsTabEvents.WorkspaceUpdated()) : next;
    },
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const membersSnap = Option.getOrUndefined(AsyncResult.value(h.queries.members));
    const roster = membersSnap === undefined ? undefined : Option.getOrUndefined(membersSnap.state);
    const workspaceNameValue = model.nameDirty
      ? model.nameDraft
      : roster !== undefined && roster.name !== ""
        ? roster.name
        : h.props.workspaceName;
    const twoStepRequired = roster?.twoStepRequired ?? false;

    return h.div.class("flex max-w-xl flex-col gap-5").children(
      h.section.class("flex flex-col gap-3").children(
        h.h2
          .class("m-0 text-[13px] font-medium text-ink-primary")
          .children(t("settings.general.heading")),
        h.form
          .attrs({ novalidate: "" })
          .class("flex flex-col gap-3 rounded-control border-[0.5px] border-hairline bg-canvas p-4")
          .on("submit", GeneralTabMsg.SavedName(), { preventDefault: true })
          .children(
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attrs({ for: "settings-workspace-name" })
                .class("text-xs font-medium text-ink-secondary")
                .children(t("settings.general.nameLabel")),
              Input(h, {
                element: h.input.attrs({ id: "settings-workspace-name", type: "text" }),
                props: { value: workspaceNameValue, disabled: model.savingName },
                onUpdate: ({ value }) => GeneralTabMsg.NameChanged({ value }),
              }),
            ),
            h.div
              .class("flex flex-col gap-1")
              .children(
                h.span
                  .class("text-xs font-medium text-ink-secondary")
                  .children(t("settings.general.slugLabel")),
                h.span
                  .class("text-xs text-ink-tertiary")
                  .children(t("settings.general.slugHint", { slug: h.props.workspace })),
              ),
            Button(h, {
              variant: "default",
              size: "sm",
              class: "self-start",
              loading: model.savingName,
              props: { type: "submit" },
            }).children(t("settings.general.saveName")),
          ),
      ),
      h.section.class("flex flex-col gap-3").children(
        h.h2
          .class("m-0 text-[13px] font-medium text-ink-primary")
          .children(t("settings.general.appearanceHeading")),
        h.div
          .class(
            "flex flex-wrap items-center justify-between gap-3 rounded-control " +
              "border-[0.5px] border-hairline bg-canvas p-4",
          )
          .children(
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.span
                  .id("settings-theme-label")
                  .class("text-[13px] font-medium text-ink-primary")
                  .children(t("settings.general.themeLabel")),
                h.span
                  .id("settings-theme-hint")
                  .class("text-xs text-ink-tertiary")
                  .children(t("settings.general.appearanceHint")),
              ),
            h.div
              .attrs({
                role: "group",
                "aria-labelledby": "settings-theme-label",
                "aria-describedby": "settings-theme-hint",
              })
              .class("inline-flex items-center gap-1 rounded-full bg-surface-subtle p-0.5")
              .children(
                Button(h, {
                  variant: h.reads.theme === "light" ? "pill-active" : "pill-ghost",
                  size: "pill",
                  onPress: GeneralTabMsg.SelectedTheme({ theme: "light" }),
                })
                  .attr("aria-pressed", h.reads.theme === "light" ? "true" : "false")
                  .children(icon(h, Sun, { class: "size-3.5" }), t("theme.light")),
                Button(h, {
                  variant: h.reads.theme === "dark" ? "pill-active" : "pill-ghost",
                  size: "pill",
                  onPress: GeneralTabMsg.SelectedTheme({ theme: "dark" }),
                })
                  .attr("aria-pressed", h.reads.theme === "dark" ? "true" : "false")
                  .children(icon(h, Moon, { class: "size-3.5" }), t("theme.dark")),
              ),
          ),
      ),
      h.section.class("flex flex-col gap-3").children(
        h.h2
          .class("m-0 text-[13px] font-medium text-ink-primary")
          .children(t("settings.general.securityHeading")),
        ToggleSwitchRow(h, {
          label: t("settings.general.twoStepLabel"),
          hint: t("settings.general.twoStepHint"),
          checked: twoStepRequired,
          disabled: model.savingTwoStep,
          onToggle: GeneralTabMsg.ToggledTwoStep({ nextRequired: !twoStepRequired }),
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Members tab (`AccessUI.Members` + `AccessUI.PendingInvitations` + directory)
// ---------------------------------------------------------------------------

const MembersTabMsg = UiSchema.TaggedEnum({
  DirectoryLoaded: {
    ok: Schema.Boolean,
    items: Schema.Array(DirectoryMemberSchema),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  InviteEmailChanged: { value: Schema.String },
  InviteRoleChanged: { role: Role },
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

const SettingsMembersTab = Html.component({
  name: "SettingsMembersTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({
    directory: Schema.Array(DirectoryMemberSchema),
    inviteEmail: Schema.String,
    inviteRole: Role,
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
      inviteEmail: "",
      inviteRole: "editor",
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
      return error === null
        ? $.model
        : $.emit(SettingsTabEvents.BannerChanged({ status: null, error }));
    },
    InviteEmailChanged: ($, { value }) =>
      $.evolve({ inviteEmail: value }).emit(
        SettingsTabEvents.BannerChanged({ status: null, error: null }),
      ),
    InviteRoleChanged: ($, { role }) => $.evolve({ inviteRole: role }),
    SubmittedInvite: ($) => {
      if ($.model.inviting) {
        return $.model;
      }
      const email = normalizeEmail($.model.inviteEmail);
      const valid = Schema.decodeOption(InviteEmailSchema)(email);
      if (Option.isNone(valid)) {
        return $.emit(
          SettingsTabEvents.BannerChanged({
            status: null,
            error: t("settings.members.invalidEmail"),
          }),
        );
      }
      return $.evolve({ inviting: true })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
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
      $.emit(SettingsTabEvents.BannerChanged({ status: null, error: null })).run(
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
      $.emit(SettingsTabEvents.BannerChanged({ status: null, error: null })).run(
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
      $.evolve({ confirmRemoveUserId: null })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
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
      const next = $.evolve({
        inviting: fromInvite ? false : $.model.inviting,
        inviteEmail: ok && clearedInvite ? "" : $.model.inviteEmail,
      }).emit(
        SettingsTabEvents.BannerChanged({
          status: ok ? status : null,
          error: ok ? null : error,
        }),
      );
      if (denial !== null) {
        return next.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return ok && refreshDirectory ? next.run(fetchDirectoryCmd($.props.workspaceId)) : next;
    },
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const membersSnap = Option.getOrUndefined(AsyncResult.value(h.queries.members));
    const roster = membersSnap === undefined ? undefined : Option.getOrUndefined(membersSnap.state);
    const pendingVal = Option.getOrUndefined(AsyncResult.value(h.queries.invitations));
    const directoryById = new Map(model.directory.map((item) => [item.userId, item]));
    const memberEntries = Object.entries(roster?.members ?? {}).toSorted(([a], [b]) =>
      a.localeCompare(b),
    );
    const pendingList = pendingVal?.invitations ?? [];

    return h.div.class("flex max-w-2xl flex-col gap-5").children(
      h.section.class("flex flex-col gap-3").children(
        h.h2
          .class("m-0 text-[13px] font-medium text-ink-primary")
          .children(t("settings.members.inviteHeading")),
        h.form
          .attrs({ novalidate: "" })
          .class(
            "flex flex-col gap-2.5 rounded-control border-[0.5px] border-hairline bg-canvas p-4 tablet:flex-row tablet:items-end",
          )
          .on("submit", MembersTabMsg.SubmittedInvite(), { preventDefault: true })
          .children(
            h.div.class("flex min-w-0 flex-1 flex-col gap-1").children(
              h.label
                .attrs({ for: "settings-invite-email" })
                .class("text-xs font-medium text-ink-secondary")
                .children(t("settings.members.emailLabel")),
              Input(h, {
                element: h.input.attrs({
                  id: "settings-invite-email",
                  type: "email",
                  placeholder: t("settings.members.emailPlaceholder"),
                }),
                props: { value: model.inviteEmail, disabled: model.inviting },
                onUpdate: ({ value }) => MembersTabMsg.InviteEmailChanged({ value }),
              }),
            ),
            h.div.class("flex flex-col gap-1").children(
              h.label
                .attrs({ for: "settings-invite-role" })
                .class("text-xs font-medium text-ink-secondary")
                .children(t("settings.members.roleLabel")),
              h.select
                .attrs({ id: "settings-invite-role", disabled: model.inviting ? "" : undefined })
                .value(model.inviteRole)
                .class(
                  "h-8 rounded-control border border-control bg-canvas px-2 text-xs text-ink-primary",
                )
                .on("change", ({ value }) => {
                  const decoded = Schema.decodeUnknownOption(Role)(value);
                  return Option.isSome(decoded)
                    ? MembersTabMsg.InviteRoleChanged({ role: decoded.value })
                    : undefined;
                })
                .children(
                  ...roles.map((r) =>
                    h.option.key(`inv-role-${r}`).attrs({ value: r }).children(t(roleLabelKey[r])),
                  ),
                ),
            ),
            Button(h, {
              variant: "default",
              size: "sm",
              loading: model.inviting,
              props: { type: "submit" },
            }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.members.inviteButton")),
          ),
      ),
      h.section.class("flex flex-col gap-2").children(
        h.h2
          .class("m-0 text-[13px] font-medium text-ink-primary")
          .children(t("settings.members.heading")),
        h.div
          .class(
            "flex flex-col divide-y divide-hairline rounded-control border-[0.5px] border-hairline bg-canvas",
          )
          .children(
            ...memberEntries.map(([rawUserId, memberRole]) => {
              const dir = directoryById.get(rawUserId);
              const typedUserId = UserId.make(rawUserId);
              const confirming = model.confirmRemoveUserId === rawUserId;
              return h.div
                .key(`member-${rawUserId}`)
                .class("flex flex-wrap items-center justify-between gap-2 px-3 py-2.5")
                .children(
                  h.div
                    .class("flex min-w-0 flex-1 flex-col gap-0.5")
                    .children(
                      h.div
                        .class("flex min-w-0 items-center gap-1.5")
                        .children(
                          h.span
                            .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                            .children(dir?.name ?? dir?.email ?? rawUserId),
                          dir?.twoFactor
                            ? Badge(h).children(
                                icon(h, ShieldCheck, { class: "size-3 text-success-text" }),
                                t("settings.members.twoFactorOn"),
                              )
                            : undefined,
                        ),
                      dir?.email !== undefined && dir.email !== null && dir.name !== null
                        ? h.span.class("truncate text-xs text-ink-tertiary").children(dir.email)
                        : undefined,
                    ),
                  h.div.class("flex shrink-0 items-center gap-2").children(
                    h.select
                      .attrs({
                        "aria-label": `${t("settings.members.roleLabel")} ${dir?.name ?? rawUserId}`,
                      })
                      .value(memberRole)
                      .class(
                        "h-7 rounded-control border border-control bg-surface-subtle px-2 text-xs text-ink-primary",
                      )
                      .on("change", ({ value }) => {
                        const decoded = Schema.decodeUnknownOption(Role)(value);
                        return Option.isSome(decoded)
                          ? MembersTabMsg.ChangedMemberRole({
                              userId: typedUserId,
                              role: decoded.value,
                            })
                          : undefined;
                      })
                      .children(
                        ...roles.map((r) =>
                          h.option
                            .key(`role-${rawUserId}-${r}`)
                            .attrs({ value: r })
                            .children(t(roleLabelKey[r])),
                        ),
                      ),
                    confirming
                      ? h.div.class("flex items-center gap-1").children(
                          Button(h, {
                            variant: "destructive",
                            size: "pill-compact",
                            onPress: MembersTabMsg.ConfirmedRemoveMember({ userId: typedUserId }),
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
                          onPress: MembersTabMsg.RequestedRemoveMember({ userId: rawUserId }),
                        }).children(t("settings.members.remove")),
                  ),
                );
            }),
          ),
      ),
      h.section.class("flex flex-col gap-2").children(
        h.h2
          .class("m-0 text-[13px] font-medium text-ink-primary")
          .children(t("settings.members.pendingHeading")),
        isMissingPermissionResult(h.queries.invitations)
          ? h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.error.permission"))
          : pendingList.length === 0
            ? h.p
                .class("m-0 text-xs text-ink-tertiary")
                .children(t("settings.members.pendingEmpty"))
            : h.div
                .class(
                  "flex flex-col divide-y divide-hairline rounded-control border-[0.5px] border-hairline bg-canvas",
                )
                .children(
                  ...pendingList.map((inv) =>
                    h.div
                      .key(`inv-${inv.invitationId}`)
                      .class("flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs")
                      .children(
                        h.div
                          .class("flex min-w-0 flex-1 items-center gap-2")
                          .children(
                            h.span
                              .class("min-w-0 truncate font-medium text-ink-primary")
                              .children(inv.email ?? inv.invitationId),
                            Badge(h).children(t(roleLabelKey[inv.role])),
                          ),
                        Button(h, {
                          variant: "ghost",
                          size: "pill-compact",
                          onPress: MembersTabMsg.CancelledInvitation({
                            invitationId: inv.invitationId,
                          }),
                        }).children(t("settings.members.cancelInvite")),
                      ),
                  ),
                ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// API keys tab (`AccessUI.Keys` only)
// ---------------------------------------------------------------------------

const KeysTabMsg = UiSchema.TaggedEnum({
  KeyNameChanged: { value: Schema.String },
  SubmittedCreateKey: {},
  KeyCreated: {
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedKeySecret: {},
  RequestedRevokeKey: { keyId: Schema.String },
  CancelledRevokeKey: {},
  ConfirmedRevokeKey: { keyId: KeyId },
  MutationSettled: SettledFields,
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsKeysTab = Html.component({
  name: "SettingsKeysTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({
    keyNameDraft: Schema.String,
    creatingKey: Schema.Boolean,
    revealedKeySecret: Schema.NullOr(Schema.Redacted(Schema.String)),
    confirmRevokeKeyId: Schema.NullOr(Schema.String),
  }),
  message: KeysTabMsg,
  events: SettingsTabEvents,
  queries: {
    keys: {
      query: AccessUI.Keys,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => KeysTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({
    keyNameDraft: "",
    creatingKey: false,
    revealedKeySecret: null,
    confirmRevokeKeyId: null,
  }),
  update: {
    KeyNameChanged: ($, { value }) =>
      $.evolve({ keyNameDraft: value }).emit(
        SettingsTabEvents.BannerChanged({ status: null, error: null }),
      ),
    SubmittedCreateKey: ($) => {
      if ($.model.creatingKey) {
        return $.model;
      }
      const name = $.model.keyNameDraft.trim();
      if (name === "") {
        return $.emit(
          SettingsTabEvents.BannerChanged({ status: null, error: t("settings.keys.invalidName") }),
        );
      }
      return $.evolve({ creatingKey: true })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
          CreateApiKeyCommand.make({
            workspaceId: $.props.workspaceId,
            name,
            permissions: [...defaultApiKeyPermissions],
            expiresAt: null,
          }).pipe(
            Command.map((res) =>
              res._tag === "Created"
                ? KeysTabMsg.KeyCreated({ secret: res.secret, error: null, denial: null })
                : KeysTabMsg.KeyCreated({
                    secret: null,
                    error: res.message,
                    denial: res.denial,
                  }),
            ),
          ),
        );
    },
    KeyCreated: ($, { secret, error, denial }) => {
      if (secret !== null) {
        return $.evolve({
          creatingKey: false,
          keyNameDraft: "",
          revealedKeySecret: secret,
        })
          .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
          .run(InvalidateKeysCommand.make({}).pipe(Command.asNoop));
      }
      const next = $.evolve({ creatingKey: false }).emit(
        SettingsTabEvents.BannerChanged({ status: null, error }),
      );
      return denial !== null ? next.emit(SettingsTabEvents.DenialDetected({ tag: denial })) : next;
    },
    DismissedKeySecret: ($) => $.evolve({ revealedKeySecret: null }),
    RequestedRevokeKey: ($, { keyId }) => $.evolve({ confirmRevokeKeyId: keyId }),
    CancelledRevokeKey: ($) => $.evolve({ confirmRevokeKeyId: null }),
    ConfirmedRevokeKey: ($, { keyId }) =>
      $.evolve({ confirmRevokeKeyId: null })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
          matchSettingsCommand(AccessUI.RevokeKey.make({ input: { keyId } }), (outcome) =>
            KeysTabMsg.MutationSettled(outcome),
          ),
        ),
    MutationSettled: ($, { ok, status, error, denial }) => {
      const next = $.emit(
        SettingsTabEvents.BannerChanged({
          status: ok ? status : null,
          error: ok ? null : error,
        }),
      );
      return denial !== null ? next.emit(SettingsTabEvents.DenialDetected({ tag: denial })) : next;
    },
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const forbidden = isMissingPermissionResult(h.queries.keys);
    const keysSnap = Option.getOrUndefined(AsyncResult.value(h.queries.keys));
    const keysMap =
      keysSnap === undefined ? {} : Option.getOrElse(keysSnap.state, () => ({ keys: {} })).keys;
    const entries = Object.entries(keysMap).toSorted(
      ([, a], [, b]) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
    );

    return h.div.class("flex max-w-2xl flex-col gap-4").children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class("m-0 text-[13px] font-medium text-ink-primary")
            .children(t("settings.keys.heading")),
          h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.keys.description")),
        ),
      forbidden
        ? h.p
            .class(
              "m-0 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3 text-xs text-ink-secondary",
            )
            .children(t("settings.error.permission"))
        : undefined,
      model.revealedKeySecret === null
        ? undefined
        : h.div
            .class(
              "flex flex-col gap-2 rounded-control border border-brand bg-brand-soft p-3 text-xs",
            )
            .children(
              h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("font-medium text-brand-soft-foreground")
                .children(t("settings.keys.secretBanner")),
              h.code
                .class(
                  "break-all rounded-kbd bg-canvas px-2 py-1.5 font-mono text-xs text-ink-primary",
                )
                .children(Redacted.value(model.revealedKeySecret)),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "self-start",
                onPress: KeysTabMsg.DismissedKeySecret(),
              }).children(t("settings.keys.dismissSecret")),
            ),
      forbidden
        ? undefined
        : h.form
            .attrs({ novalidate: "" })
            .class(
              "flex flex-col gap-2 rounded-control border-[0.5px] border-hairline bg-canvas p-4 tablet:flex-row tablet:items-end",
            )
            .on("submit", KeysTabMsg.SubmittedCreateKey(), { preventDefault: true })
            .children(
              h.div.class("flex min-w-0 flex-1 flex-col gap-1").children(
                h.label
                  .attrs({ for: "settings-key-name" })
                  .class("text-xs font-medium text-ink-secondary")
                  .children(t("settings.keys.nameLabel")),
                Input(h, {
                  element: h.input.attrs({
                    id: "settings-key-name",
                    type: "text",
                    placeholder: t("settings.keys.namePlaceholder"),
                  }),
                  props: { value: model.keyNameDraft, disabled: model.creatingKey },
                  onUpdate: ({ value }) => KeysTabMsg.KeyNameChanged({ value }),
                }),
              ),
              Button(h, {
                variant: "default",
                size: "sm",
                loading: model.creatingKey,
                props: { type: "submit" },
              }).children(
                icon(h, KeyRound, { class: "size-3.5" }),
                t("settings.keys.createButton"),
              ),
            ),
      forbidden
        ? undefined
        : entries.length === 0
          ? h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.keys.empty"))
          : h.div
              .class(
                "flex flex-col divide-y divide-hairline rounded-control border-[0.5px] border-hairline bg-canvas",
              )
              .children(
                ...entries.map(([rawKeyId, item]) => {
                  const revoked = item.revokedAt !== null;
                  const confirming = model.confirmRevokeKeyId === rawKeyId;
                  return h.div
                    .key(`key-${rawKeyId}`)
                    .class("flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs")
                    .children(
                      h.div
                        .class("flex min-w-0 flex-1 flex-col gap-0.5")
                        .children(
                          h.div
                            .class("flex min-w-0 items-center gap-2")
                            .children(
                              h.span
                                .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                                .children(item.name),
                              Badge(h).children(
                                revoked ? t("settings.keys.revoked") : t("settings.keys.active"),
                              ),
                            ),
                          h.span
                            .class("font-mono text-[11px] text-ink-tertiary")
                            .children(
                              `${item.start}… · ${formatShortDate(DateTime.toEpochMillis(item.createdAt))}`,
                            ),
                        ),
                      revoked
                        ? undefined
                        : confirming
                          ? h.div.class("flex shrink-0 items-center gap-1").children(
                              Button(h, {
                                variant: "destructive",
                                size: "pill-compact",
                                onPress: KeysTabMsg.ConfirmedRevokeKey({
                                  keyId: KeyId.make(rawKeyId),
                                }),
                              }).children(t("settings.keys.confirmRevoke")),
                              Button(h, {
                                variant: "ghost",
                                size: "pill-compact",
                                onPress: KeysTabMsg.CancelledRevokeKey(),
                              }).children(t("common.cancel")),
                            )
                          : Button(h, {
                              variant: "ghost",
                              size: "pill-compact",
                              onPress: KeysTabMsg.RequestedRevokeKey({ keyId: rawKeyId }),
                            }).children(t("settings.keys.revoke")),
                    );
                }),
              ),
    );
  },
});

// ---------------------------------------------------------------------------
// Webhooks tab (`WebhooksUI.Endpoints` only)
// ---------------------------------------------------------------------------

const WebhooksTabMsg = UiSchema.TaggedEnum({
  WebhookUrlChanged: { value: Schema.String },
  WebhookDescChanged: { value: Schema.String },
  ToggledWebhookEvent: { eventType: SubscribableType },
  SubmittedCreateWebhook: {},
  WebhookCreated: {
    secret: Schema.NullOr(Schema.Redacted(Schema.String)),
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedWebhookSecret: {},
  RequestedSendTestWebhook: { endpointId: EndpointId },
  PreparedTestEventId: { endpointId: EndpointId, eventId: EventId },
  RequestedDeleteWebhook: { endpointId: Schema.String },
  CancelledDeleteWebhook: {},
  ConfirmedDeleteWebhook: { endpointId: EndpointId },
  MutationSettled: SettledFields,
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsWebhooksTab = Html.component({
  name: "SettingsWebhooksTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({
    webhookUrlDraft: Schema.String,
    webhookDescDraft: Schema.String,
    webhookEventsDraft: Schema.Array(SubscribableType),
    creatingWebhook: Schema.Boolean,
    revealedWebhookSecret: Schema.NullOr(Schema.Redacted(Schema.String)),
    confirmDeleteWebhookId: Schema.NullOr(Schema.String),
  }),
  message: WebhooksTabMsg,
  events: SettingsTabEvents,
  queries: {
    endpoints: {
      query: WebhooksUI.Endpoints,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => WebhooksTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({
    webhookUrlDraft: "",
    webhookDescDraft: "",
    webhookEventsDraft: ["post.published", "post.failed"],
    creatingWebhook: false,
    revealedWebhookSecret: null,
    confirmDeleteWebhookId: null,
  }),
  update: {
    WebhookUrlChanged: ($, { value }) =>
      $.evolve({ webhookUrlDraft: value }).emit(
        SettingsTabEvents.BannerChanged({ status: null, error: null }),
      ),
    WebhookDescChanged: ($, { value }) => $.evolve({ webhookDescDraft: value }),
    ToggledWebhookEvent: ($, { eventType }) =>
      $.evolve({
        webhookEventsDraft: (cur) =>
          cur.includes(eventType) ? cur.filter((item) => item !== eventType) : [...cur, eventType],
      }).emit(SettingsTabEvents.BannerChanged({ status: null, error: null })),
    SubmittedCreateWebhook: ($) => {
      if ($.model.creatingWebhook) {
        return $.model;
      }
      const url = $.model.webhookUrlDraft.trim();
      if (!isValidHttpsWebhookUrl(url)) {
        return $.emit(
          SettingsTabEvents.BannerChanged({
            status: null,
            error: t("settings.webhooks.invalidUrl"),
          }),
        );
      }
      if ($.model.webhookEventsDraft.length === 0) {
        return $.emit(
          SettingsTabEvents.BannerChanged({
            status: null,
            error: t("settings.webhooks.missingEvents"),
          }),
        );
      }
      return $.evolve({ creatingWebhook: true })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
          CreateWebhookEndpointCommand.make({
            workspaceId: $.props.workspaceId,
            url,
            description: $.model.webhookDescDraft.trim(),
            eventTypes: [...$.model.webhookEventsDraft],
            enabled: true,
          }).pipe(
            Command.map((res) =>
              res._tag === "Created"
                ? WebhooksTabMsg.WebhookCreated({ secret: res.secret, error: null, denial: null })
                : WebhooksTabMsg.WebhookCreated({
                    secret: null,
                    error: res.message,
                    denial: res.denial,
                  }),
            ),
          ),
        );
    },
    WebhookCreated: ($, { secret, error, denial }) => {
      if (secret !== null) {
        return $.evolve({
          creatingWebhook: false,
          webhookUrlDraft: "",
          webhookDescDraft: "",
          revealedWebhookSecret: secret,
        })
          .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
          .run(InvalidateWebhooksCommand.make({}).pipe(Command.asNoop));
      }
      const next = $.evolve({ creatingWebhook: false }).emit(
        SettingsTabEvents.BannerChanged({ status: null, error }),
      );
      return denial !== null ? next.emit(SettingsTabEvents.DenialDetected({ tag: denial })) : next;
    },
    DismissedWebhookSecret: ($) => $.evolve({ revealedWebhookSecret: null }),
    RequestedSendTestWebhook: ($, { endpointId }) =>
      $.emit(SettingsTabEvents.BannerChanged({ status: null, error: null })).run(
        NewWebhookTestEventIdCommand.make({}).pipe(
          Command.map((eventId) => WebhooksTabMsg.PreparedTestEventId({ endpointId, eventId })),
        ),
      ),
    PreparedTestEventId: ($, { endpointId, eventId }) =>
      $.run(
        matchSettingsCommand(
          WebhooksUI.SendTest.make({
            input: { endpointId, workspaceId: $.props.workspaceId, eventId },
          }),
          (outcome) => WebhooksTabMsg.MutationSettled(outcome),
          t("settings.webhooks.testSent"),
        ),
      ),
    RequestedDeleteWebhook: ($, { endpointId }) => $.evolve({ confirmDeleteWebhookId: endpointId }),
    CancelledDeleteWebhook: ($) => $.evolve({ confirmDeleteWebhookId: null }),
    ConfirmedDeleteWebhook: ($, { endpointId }) =>
      $.evolve({ confirmDeleteWebhookId: null })
        .emit(SettingsTabEvents.BannerChanged({ status: null, error: null }))
        .run(
          matchSettingsCommand(
            WebhooksUI.DeleteEndpoint.make({
              input: { endpointId, workspaceId: $.props.workspaceId },
            }),
            (outcome) => WebhooksTabMsg.MutationSettled(outcome),
          ),
        ),
    MutationSettled: ($, { ok, status, error, denial }) => {
      const next = $.emit(
        SettingsTabEvents.BannerChanged({
          status: ok ? status : null,
          error: ok ? null : error,
        }),
      );
      return denial !== null ? next.emit(SettingsTabEvents.DenialDetected({ tag: denial })) : next;
    },
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const forbidden = isMissingPermissionResult(h.queries.endpoints);
    const endpointsSnap = Option.getOrUndefined(AsyncResult.value(h.queries.endpoints));
    const endpointsMap =
      endpointsSnap === undefined
        ? {}
        : Option.getOrElse(endpointsSnap.state, () => ({ endpoints: {} })).endpoints;
    const entries = Object.values(endpointsMap).toSorted(
      (a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
    );

    return h.div.class("flex max-w-2xl flex-col gap-4").children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class("m-0 text-[13px] font-medium text-ink-primary")
            .children(t("settings.webhooks.heading")),
          h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.webhooks.description")),
        ),
      forbidden
        ? h.p
            .class(
              "m-0 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3 text-xs text-ink-secondary",
            )
            .children(t("settings.error.permission"))
        : undefined,
      model.revealedWebhookSecret === null
        ? undefined
        : h.div
            .class(
              "flex flex-col gap-2 rounded-control border border-brand bg-brand-soft p-3 text-xs",
            )
            .children(
              h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("font-medium text-brand-soft-foreground")
                .children(t("settings.webhooks.secretBanner")),
              h.code
                .class(
                  "break-all rounded-kbd bg-canvas px-2 py-1.5 font-mono text-xs text-ink-primary",
                )
                .children(Redacted.value(model.revealedWebhookSecret)),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "self-start",
                onPress: WebhooksTabMsg.DismissedWebhookSecret(),
              }).children(t("settings.keys.dismissSecret")),
            ),
      forbidden
        ? undefined
        : h.form
            .attrs({ novalidate: "" })
            .class(
              "flex flex-col gap-3 rounded-control border-[0.5px] border-hairline bg-canvas p-4",
            )
            .on("submit", WebhooksTabMsg.SubmittedCreateWebhook(), { preventDefault: true })
            .children(
              h.div.class("flex flex-col gap-1").children(
                h.label
                  .attrs({ for: "settings-webhook-url" })
                  .class("text-xs font-medium text-ink-secondary")
                  .children(t("settings.webhooks.urlLabel")),
                Input(h, {
                  element: h.input.attrs({
                    id: "settings-webhook-url",
                    type: "url",
                    placeholder: t("settings.webhooks.urlPlaceholder"),
                  }),
                  props: { value: model.webhookUrlDraft, disabled: model.creatingWebhook },
                  onUpdate: ({ value }) => WebhooksTabMsg.WebhookUrlChanged({ value }),
                }),
              ),
              h.div.class("flex flex-col gap-1").children(
                h.label
                  .attrs({ for: "settings-webhook-desc" })
                  .class("text-xs font-medium text-ink-secondary")
                  .children(t("settings.webhooks.descriptionLabel")),
                Input(h, {
                  element: h.input.attrs({
                    id: "settings-webhook-desc",
                    type: "text",
                    placeholder: t("settings.webhooks.descriptionPlaceholder"),
                  }),
                  props: { value: model.webhookDescDraft, disabled: model.creatingWebhook },
                  onUpdate: ({ value }) => WebhooksTabMsg.WebhookDescChanged({ value }),
                }),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.span
                  .id("settings-webhook-events-label")
                  .class("text-xs font-medium text-ink-secondary")
                  .children(t("settings.webhooks.eventsLabel")),
                h.div
                  .attrs({
                    role: "group",
                    "aria-labelledby": "settings-webhook-events-label",
                  })
                  .class("flex flex-wrap gap-1.5")
                  .children(
                    ...commonWebhookEvents.map((ev) => {
                      const active = model.webhookEventsDraft.includes(ev);
                      return h.button
                        .key(`wh-ev-${ev}`)
                        .attrs({
                          type: "button",
                          "aria-pressed": active ? "true" : "false",
                          disabled: model.creatingWebhook ? "" : undefined,
                        })
                        .class(
                          cn(
                            "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-medium transition-colors",
                            active
                              ? "bg-surface-tab-active text-ink-primary shadow-pill-ring-active"
                              : "bg-surface-control text-ink-secondary shadow-pill-ring hover:text-ink-primary",
                          ),
                        )
                        .on("click", WebhooksTabMsg.ToggledWebhookEvent({ eventType: ev }))
                        .children(
                          active ? icon(h, Check, { class: "size-3 text-brand" }) : undefined,
                          ev,
                        );
                    }),
                  ),
              ),
              Button(h, {
                variant: "default",
                size: "sm",
                class: "self-start",
                loading: model.creatingWebhook,
                props: { type: "submit" },
              }).children(
                icon(h, Webhook, { class: "size-3.5" }),
                t("settings.webhooks.createButton"),
              ),
            ),
      forbidden
        ? undefined
        : entries.length === 0
          ? h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.webhooks.empty"))
          : h.div
              .class(
                "flex flex-col divide-y divide-hairline rounded-control border-[0.5px] border-hairline bg-canvas",
              )
              .children(
                ...entries.map((ep) => {
                  const confirming = model.confirmDeleteWebhookId === ep.endpointId;
                  return h.div
                    .key(`ep-${ep.endpointId}`)
                    .class("flex flex-col gap-2 px-3 py-3 text-xs")
                    .children(
                      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                        h.div
                          .class("flex min-w-0 flex-1 flex-col gap-0.5")
                          .children(
                            h.div
                              .class("flex min-w-0 items-center gap-2")
                              .children(
                                h.span
                                  .class(
                                    "min-w-0 truncate font-mono text-xs font-medium text-ink-primary",
                                  )
                                  .children(ep.url),
                                Badge(h).children(
                                  ep.status._tag === "Enabled"
                                    ? t("settings.webhooks.enabled")
                                    : t("settings.webhooks.disabled", { reason: ep.status.reason }),
                                ),
                              ),
                            ep.description === ""
                              ? undefined
                              : h.span
                                  .class("break-words text-ink-tertiary")
                                  .children(ep.description),
                          ),
                        h.div.class("flex shrink-0 items-center gap-1.5").children(
                          Button(h, {
                            variant: "pill",
                            size: "pill",
                            props: { disabled: ep.status._tag !== "Enabled" },
                            onPress: WebhooksTabMsg.RequestedSendTestWebhook({
                              endpointId: ep.endpointId,
                            }),
                          }).children(
                            icon(h, Send, { class: "size-3" }),
                            t("settings.webhooks.sendTest"),
                          ),
                          confirming
                            ? h.div.class("flex items-center gap-1").children(
                                Button(h, {
                                  variant: "destructive",
                                  size: "pill-compact",
                                  onPress: WebhooksTabMsg.ConfirmedDeleteWebhook({
                                    endpointId: ep.endpointId,
                                  }),
                                }).children(t("settings.webhooks.confirmDelete")),
                                Button(h, {
                                  variant: "ghost",
                                  size: "pill-compact",
                                  onPress: WebhooksTabMsg.CancelledDeleteWebhook(),
                                }).children(t("common.cancel")),
                              )
                            : Button(h, {
                                variant: "ghost",
                                size: "icon-xs",
                                onPress: WebhooksTabMsg.RequestedDeleteWebhook({
                                  endpointId: ep.endpointId,
                                }),
                              })
                                .attr("aria-label", t("settings.webhooks.delete"))
                                .children(icon(h, Trash2, { class: "size-3.5" })),
                        ),
                      ),
                      h.div
                        .class("flex flex-wrap gap-1")
                        .children(
                          ...ep.eventTypes.map((ev) =>
                            Badge(h).key(`${ep.endpointId}-${ev}`).children(ev),
                          ),
                        ),
                    );
                }),
              ),
    );
  },
});

// ---------------------------------------------------------------------------
// Notifications tab (`NotificationsUI.Choices` only)
// ---------------------------------------------------------------------------

const NotificationsTabMsg = UiSchema.TaggedEnum({
  ToggledEveryPost: { nextValue: Schema.Boolean },
  ToggledEmail: { category: NotificationCategorySchema, nextValue: Schema.Boolean },
  MutationSettled: SettledFields,
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsNotificationsTab = Html.component({
  name: "SettingsNotificationsTab",
  restore: false,
  props: Schema.Struct({ userId: UserId }),
  model: Schema.Struct({}),
  message: NotificationsTabMsg,
  events: SettingsTabEvents,
  queries: {
    choices: {
      query: NotificationsUI.Choices,
      args: ({ props }) => ({ key: props.userId }),
      restore: false,
      onChange: (result) =>
        queryDenialMsg(result, (tag) => NotificationsTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({}),
  update: {
    ToggledEveryPost: ($, { nextValue }) =>
      $.emit(SettingsTabEvents.BannerChanged({ status: null, error: null })).run(
        matchSettingsCommand(
          NotificationsUI.ChoosePreferences.make({
            input: { userId: $.props.userId, everyPost: nextValue },
          }),
          (outcome) => NotificationsTabMsg.MutationSettled(outcome),
        ),
      ),
    ToggledEmail: ($, { category, nextValue }) =>
      $.emit(SettingsTabEvents.BannerChanged({ status: null, error: null })).run(
        matchSettingsCommand(
          NotificationsUI.ChoosePreferences.make({
            input: { userId: $.props.userId, email: { [category]: nextValue } },
          }),
          (outcome) => NotificationsTabMsg.MutationSettled(outcome),
        ),
      ),
    MutationSettled: ($, { ok, status, error, denial }) => {
      const next = $.emit(
        SettingsTabEvents.BannerChanged({
          status: ok ? status : null,
          error: ok ? null : error,
        }),
      );
      return denial !== null ? next.emit(SettingsTabEvents.DenialDetected({ tag: denial })) : next;
    },
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h) => {
    const choicesSnap = Option.getOrUndefined(AsyncResult.value(h.queries.choices));
    const choices =
      choicesSnap === undefined
        ? { email: defaultEmail, everyPost: false }
        : Option.getOrElse(choicesSnap.state, () => ({ email: defaultEmail, everyPost: false }));

    return h.div.class("flex max-w-xl flex-col gap-3").children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class("m-0 text-[13px] font-medium text-ink-primary")
            .children(t("settings.notifications.heading")),
          h.p
            .class("m-0 text-xs text-ink-tertiary")
            .children(t("settings.notifications.description")),
        ),
      ToggleSwitchRow(h, {
        label: t("settings.notifications.everyPost"),
        checked: choices.everyPost,
        onToggle: NotificationsTabMsg.ToggledEveryPost({ nextValue: !choices.everyPost }),
      }),
      Separator(h),
      h.div.class("flex flex-col gap-2").children(
        ...notificationItems.map((item) =>
          ToggleSwitchRow(h, {
            label: t(item.labelKey),
            checked: choices.email[item.key],
            onToggle: NotificationsTabMsg.ToggledEmail({
              category: item.key,
              nextValue: !choices.email[item.key],
            }),
          }),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Billing tab (`BillingUI.Prices` + `BillingUI.Billed` -> `BillingUI.Standing`)
// ---------------------------------------------------------------------------

const BillingTabMsg = UiSchema.TaggedEnum({
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsBillingStanding = Html.component({
  name: "SettingsBillingStanding",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({}),
  message: BillingTabMsg,
  events: SettingsTabEvents,
  queries: {
    standing: {
      query: BillingUI.Standing,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => BillingTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({}),
  update: {
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h) => {
    if (isMissingPermissionResult(h.queries.standing)) {
      return h.p
        .class(
          "m-0 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3 text-xs text-ink-secondary",
        )
        .children(t("settings.error.permission"));
    }
    const standingSnap = Option.getOrUndefined(AsyncResult.value(h.queries.standing));
    if (AsyncResult.isFailure(h.queries.standing) && standingSnap === undefined) {
      return h.p
        .attrs({ role: "alert" })
        .class("m-0 rounded-control bg-danger-soft p-3 text-xs text-danger-text")
        .children(t("settings.billing.loadError"));
    }
    if (standingSnap === undefined) {
      return h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.billing.loading"));
    }
    const standing = Option.getOrElse(standingSnap.state, () => ({
      plan: "free" as const,
      standing: "free" as const,
      freeTier: true,
      connected: 0,
      workspaces: 1,
    }));

    const metricCard = (label: string, value: string) =>
      h.div
        .class(
          "flex flex-col gap-1 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3",
        )
        .children(
          h.span.class("text-[11px] text-ink-tertiary").children(label),
          h.span.class("text-sm font-medium text-ink-primary tabular-nums").children(value),
        );

    return h.div
      .class("grid grid-cols-2 gap-2.5 tablet:grid-cols-3")
      .children(
        metricCard(t("settings.billing.plan"), t(billingPlanLabelKey[standing.plan])),
        metricCard(t("settings.billing.standing"), t(billingStandingLabelKey[standing.standing])),
        metricCard(
          t("settings.billing.freeTier"),
          standing.freeTier ? t("settings.billing.freeTierYes") : t("settings.billing.freeTierNo"),
        ),
        metricCard(t("settings.billing.connected"), String(standing.connected)),
        metricCard(t("settings.billing.workspaces"), String(standing.workspaces)),
      );
  },
});

const SettingsBillingTab = Html.component({
  name: "SettingsBillingTab",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Struct({}),
  message: BillingTabMsg,
  events: SettingsTabEvents,
  queries: {
    prices: {
      query: BillingUI.Prices,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => BillingTabMsg.DetectedDenial({ tag })),
    },
    billed: {
      query: BillingUI.Billed,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => queryDenialMsg(result, (tag) => BillingTabMsg.DetectedDenial({ tag })),
    },
  },
}).make({
  init: () => ({}),
  update: {
    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h) => {
    const prices = Option.getOrUndefined(AsyncResult.value(h.queries.prices));
    const forbidden = isMissingPermissionResult(h.queries.billed);
    const billedSnap = Option.getOrUndefined(AsyncResult.value(h.queries.billed));
    const loadFailed =
      !forbidden &&
      ((AsyncResult.isFailure(h.queries.prices) && prices === undefined) ||
        (AsyncResult.isFailure(h.queries.billed) && billedSnap === undefined));
    const billed = billedSnap === undefined ? undefined : Option.getOrUndefined(billedSnap.state);
    const billedElsewhere =
      billed !== undefined &&
      billed.customerId !== null &&
      billed.customerId !== h.props.workspaceId;

    return h.div.class("flex max-w-xl flex-col gap-4").children(
      h.h2
        .class("m-0 text-[13px] font-medium text-ink-primary")
        .children(t("settings.billing.heading")),
      prices?._tag === "Unmetered"
        ? h.p
            .class(
              "m-0 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3 text-xs text-ink-secondary",
            )
            .children(t("settings.billing.unmetered"))
        : forbidden
          ? h.p
              .class(
                "m-0 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3 text-xs text-ink-secondary",
              )
              .children(t("settings.error.permission"))
          : loadFailed
            ? h.p
                .attrs({ role: "alert" })
                .class("m-0 rounded-control bg-danger-soft p-3 text-xs text-danger-text")
                .children(t("settings.billing.loadError"))
            : billedElsewhere
              ? h.p
                  .class(
                    "m-0 rounded-control border-[0.5px] border-hairline bg-surface-subtle p-3 text-xs text-ink-secondary",
                  )
                  .children(t("settings.billing.billedToOther"))
              : prices === undefined || billedSnap === undefined
                ? h.p.class("m-0 text-xs text-ink-tertiary").children(t("settings.billing.loading"))
                : SettingsBillingStanding(h, {
                    key: `billing-standing-${h.props.workspaceId}`,
                    props: { workspaceId: h.props.workspaceId },
                    onEmit: {
                      BannerChanged: () => undefined,
                      WorkspaceUpdated: () => undefined,
                      DenialDetected: ({ tag }) => BillingTabMsg.DetectedDenial({ tag }),
                    },
                  }),
    );
  },
});

// ---------------------------------------------------------------------------
// Settings screen shell (full WAI-ARIA APG Tabs + per-tab stream isolation)
// ---------------------------------------------------------------------------

const SettingsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  workspaceName: Schema.String,
  userId: UserId,
  initialView: Schema.optionalKey(Schema.String),
});

const SettingsScreenModel = Schema.Struct({
  activeTab: SettingsTabSchema,
  statusBanner: Schema.NullOr(Schema.String),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const SettingsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: { view: Schema.NullOr(Schema.String) },
  SelectedTab: { tab: SettingsTabSchema },
  BannerChanged: {
    status: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
  },
  WorkspaceUpdated: {},
  DetectedDenial: { tag: DenialTagSchema },
  DismissedBanners: {},
});

const SettingsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
  WorkspaceUpdated: {},
});

/**
 * Live tabbed workspace Settings screen covering General, Members, API keys,
 * Webhooks, Notifications, and Billing. Uses `effect/ui/kit` `makeTabs` for
 * full WAI-ARIA APG semantics + arrow-key navigation while mounting only the
 * active tab's isolated `restore: false` component and Domain stream(s).
 */
export const SettingsScreen = Html.component({
  name: "SettingsScreen",
  restore: false,
  props: SettingsScreenProps,
  model: SettingsScreenModel,
  message: SettingsScreenMsg,
  events: SettingsScreenEvents,
}).make({
  init: ({ props }) => ({
    activeTab: normalizeSettingsTab(props.initialView),
    statusBanner: null,
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    SyncedExternalSearch: ($, { view }) => {
      const nextTab = normalizeSettingsTab(view);
      return $.model.activeTab === nextTab
        ? $.model
        : $.evolve({
            activeTab: nextTab,
            errorBanner: null,
            statusBanner: null,
          });
    },
    SelectedTab: ($, { tab }) =>
      $.evolve({
        activeTab: tab,
        errorBanner: null,
        statusBanner: null,
      }).run(
        Router.replace(
          AppRoute,
          AppRoute.WorkspaceSettings({
            params: { workspace: $.props.workspace },
            search: tab === "general" ? {} : { view: tab },
          }),
        ).pipe(Command.asNoop),
      ),
    BannerChanged: ($, { status, error }) => $.evolve({ statusBanner: status, errorBanner: error }),
    WorkspaceUpdated: ($) => $.emit(SettingsScreenEvents.WorkspaceUpdated()),
    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.evolve({ errorBanner: t("common.secondStepRequired") });
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      return tag === "Unauthorized"
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next.emit(SettingsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },
    DismissedBanners: ($) => $.evolve({ errorBanner: null, statusBanner: null }),
  },
  view: (h, model) => {
    const tabEvents = {
      BannerChanged: ({
        status,
        error,
      }: {
        readonly status: string | null;
        readonly error: string | null;
      }) => SettingsScreenMsg.BannerChanged({ status, error }),
      WorkspaceUpdated: () => SettingsScreenMsg.WorkspaceUpdated(),
      DenialDetected: ({ tag }: { readonly tag: DenialTag }) =>
        SettingsScreenMsg.DetectedDenial({ tag }),
    };

    const renderTabBody = (tabId: SettingsTab) => {
      switch (tabId) {
        case "general":
          return SettingsGeneralTab(h, {
            key: `settings-general-${h.props.workspaceId}`,
            props: {
              workspace: h.props.workspace,
              workspaceId: h.props.workspaceId,
              workspaceName: h.props.workspaceName,
            },
            onEmit: tabEvents,
          });
        case "members":
          return SettingsMembersTab(h, {
            key: `settings-members-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          });
        case "keys":
          return SettingsKeysTab(h, {
            key: `settings-keys-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          });
        case "webhooks":
          return SettingsWebhooksTab(h, {
            key: `settings-webhooks-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          });
        case "notifications":
          return SettingsNotificationsTab(h, {
            key: `settings-notifications-${h.props.userId}`,
            props: { userId: h.props.userId },
            onEmit: tabEvents,
          });
        case "billing":
          return SettingsBillingTab(h, {
            key: `settings-billing-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          });
      }
    };

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      UrlSearchSync(h, {
        key: `settings-url-sync-${h.props.initialView ?? ""}`,
        props: { view: h.props.initialView ?? null },
        onEmit: {
          Changed: ({ view }) => SettingsScreenMsg.SyncedExternalSearch({ view }),
        },
      }),
      SettingsTabs(h, {
        key: `settings-tabs-${h.props.workspaceId}`,
        props: {
          value: model.activeTab,
          tabs: settingsTabItems,
        },
        onEmit: {
          Selected: ({ value }) => SettingsScreenMsg.SelectedTab({ tab: value }),
        },
        view: (tabParts) =>
          tabParts.root(h.div.class("flex min-h-0 flex-1 flex-col")).children(
            h.header.class("flex shrink-0 flex-col bg-canvas").children(
              h.div
                .class(
                  "flex h-[44px] items-center justify-between gap-2 border-b-[0.5px] border-hairline px-2",
                )
                .children(
                  h.div
                    .class("flex min-w-0 items-center gap-1.5")
                    .children(
                      SidebarDrawerTrigger(h, { key: "settings-sidebar-trigger", props: {} }),
                      h.h1
                        .class("m-0 truncate pl-1.5 text-[13px] font-medium text-ink-primary")
                        .children(t("settings.title")),
                    ),
                ),
              tabParts
                .list(
                  h.div
                    .attr("aria-label", t("settings.title"))
                    .class(
                      "flex items-center gap-1 overflow-x-auto border-b-[0.5px] border-hairline px-2 py-2",
                    ),
                )
                .children(
                  ...settingsTabs.map((tab) =>
                    tabParts
                      .tab({
                        value: tab.id,
                        element: h.button
                          .key(`settings-tab-${tab.id}`)
                          .attrs({ type: "button" })
                          .class(
                            "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full px-2.5 " +
                              "text-xs font-medium whitespace-nowrap text-ink-tertiary select-none " +
                              "transition-[background-color,color,box-shadow] duration-120 " +
                              "hover:bg-surface-active hover:text-ink-primary " +
                              "data-[active]:bg-surface-tab-active data-[active]:text-ink-primary " +
                              "data-[active]:shadow-pill-ring-active",
                          ),
                      })
                      .children(tab.label),
                  ),
                ),
            ),
            AlertBanner(h, {
              message: model.errorBanner,
              onDismiss: SettingsScreenMsg.DismissedBanners(),
            }),
            h.div.attrs({ "aria-live": "polite", "aria-atomic": "true" }).children(
              model.statusBanner === null
                ? undefined
                : h.div
                    .attrs({ role: "status" })
                    .class(
                      "mx-3 mt-2 flex items-center justify-between gap-2 rounded-control " +
                        "bg-success-soft px-3 py-1.5 text-xs text-success-text",
                    )
                    .children(
                      h.span.children(model.statusBanner),
                      Button(h, {
                        variant: "ghost",
                        size: "icon-xs",
                        onPress: SettingsScreenMsg.DismissedBanners(),
                      })
                        .attr("aria-label", t("common.close"))
                        .children(icon(h, X, { class: "size-3" })),
                    ),
            ),
            tabParts
              .panel({
                value: model.activeTab,
                element: h.div
                  .key(`settings-panel-${model.activeTab}`)
                  .class(
                    "flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 " +
                      "pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
                  ),
              })
              ?.children(renderTabBody(model.activeTab)),
          ),
      }),
    );
  },
});
