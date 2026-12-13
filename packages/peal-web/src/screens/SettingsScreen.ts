import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Router, Subscription, UiSchema, type View } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";
import { makeTabs } from "effect/ui/kit";
import {
  Bell,
  Check,
  ChevronLeft,
  CreditCard,
  KeyRound,
  Moon,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Users,
  Webhook,
  X,
} from "lucide";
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
import { AppRoute, sectionHref, sectionRoute } from "#routes";
import { skipToContentLink } from "#shell/AppShell";
import { DESKTOP_SIDEBAR_QUERY } from "#shell/Navigation";
import { ShellUiMessage, ShellUiProvider, ThemeMessage, ThemeProvider } from "#shell/providers";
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
import { Avatar } from "#ui/avatar";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import { AlertBanner, ToggleSwitchRow } from "#ui/feedback";
import { Input } from "#ui/input";
import { Kbd } from "#ui/kbd";

const SettingsTabSchema = Schema.Literals([
  "preferences",
  "notifications",
  "general",
  "members",
  "keys",
  "webhooks",
  "billing",
]);
type SettingsTab = typeof SettingsTabSchema.Type;
type SettingsGroupId = "account" | "workspace";

interface SettingsTabSpec {
  readonly id: SettingsTab;
  readonly group: SettingsGroupId;
  readonly labelKey: MessageKey;
  readonly descriptionKey: MessageKey;
  readonly iconNode: typeof Settings;
  readonly keywords: string;
}

const SettingsTabs = makeTabs({ value: SettingsTabSchema });

const settingsTabs: ReadonlyArray<SettingsTabSpec> = [
  {
    id: "preferences",
    group: "account",
    labelKey: "settings.tab.preferences",
    descriptionKey: "settings.preferences.description",
    iconNode: SlidersHorizontal,
    keywords:
      "preferences appearance theme light dark interface navigation sidebar customize shortcuts",
  },
  {
    id: "notifications",
    group: "account",
    labelKey: "settings.tab.notifications",
    descriptionKey: "settings.notifications.description",
    iconNode: Bell,
    keywords: "notifications email alerts digest comments posts webhooks automations",
  },
  {
    id: "general",
    group: "workspace",
    labelKey: "settings.tab.general",
    descriptionKey: "settings.general.description",
    iconNode: Settings,
    keywords: "general workspace profile name slug url security two-step 2fa verification",
  },
  {
    id: "members",
    group: "workspace",
    labelKey: "settings.tab.members",
    descriptionKey: "settings.members.description",
    iconNode: Users,
    keywords: "members team invite role owner admin editor contributor viewer 2fa",
  },
  {
    id: "keys",
    group: "workspace",
    labelKey: "settings.tab.keys",
    descriptionKey: "settings.keys.description",
    iconNode: KeyRound,
    keywords: "api keys tokens credentials secrets programmatic permissions revoke",
  },
  {
    id: "webhooks",
    group: "workspace",
    labelKey: "settings.tab.webhooks",
    descriptionKey: "settings.webhooks.description",
    iconNode: Webhook,
    keywords: "webhooks endpoints events signing secret test delivery",
  },
  {
    id: "billing",
    group: "workspace",
    labelKey: "settings.tab.billing",
    descriptionKey: "settings.billing.description",
    iconNode: CreditCard,
    keywords: "billing plan subscription usage meters pricing free tier pro",
  },
];

const settingsTabById: Readonly<Record<SettingsTab, SettingsTabSpec>> = Object.fromEntries(
  settingsTabs.map((spec) => [spec.id, spec]),
) as Readonly<Record<SettingsTab, SettingsTabSpec>>;

const settingsTabItems = settingsTabs.map((tab) => ({ value: tab.id }));

const settingsGroups: ReadonlyArray<{
  readonly id: SettingsGroupId;
  readonly labelKey: MessageKey;
  readonly items: ReadonlyArray<SettingsTabSpec>;
}> = [
  {
    id: "account",
    labelKey: "settings.group.account",
    items: settingsTabs.filter((tab) => tab.group === "account"),
  },
  {
    id: "workspace",
    labelKey: "nav.workspace",
    items: settingsTabs.filter((tab) => tab.group === "workspace"),
  },
];

const normalizeSettingsTab = (raw: string | null | undefined): SettingsTab =>
  raw === "preferences" ||
  raw === "general" ||
  raw === "members" ||
  raw === "keys" ||
  raw === "webhooks" ||
  raw === "notifications" ||
  raw === "billing"
    ? raw
    : "general";

const filterSettingsTabs = (query: string): ReadonlyArray<SettingsTabSpec> => {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token !== "");
  if (tokens.length === 0) {
    return settingsTabs;
  }
  return settingsTabs.filter((tab) => {
    const rawHaystack = `${t(tab.labelKey)} ${t(tab.descriptionKey)} ${tab.keywords}`.toLowerCase();
    const haystack = `${rawHaystack} ${rawHaystack.replaceAll("-", " ")}`;
    return tokens.every((token) => haystack.includes(token));
  });
};

/** Shared elevated Settings card surface (`bg-surface-subtle` with 0.5px hairlines). */
const settingsCard = <Msg>(h: Html.H<Msg>, ...children: ReadonlyArray<View.Content<Msg>>) =>
  h.div
    .class(
      "overflow-hidden rounded-canvas border-[0.5px] border-hairline bg-surface-subtle divide-y-[0.5px] divide-hairline",
    )
    .children(...children);

const settingsSection = <Msg>(
  h: Html.H<Msg>,
  heading: string,
  description: string | undefined,
  ...children: ReadonlyArray<View.Content<Msg>>
) =>
  h.section
    .class("flex flex-col gap-2.5")
    .children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class("m-0 text-[15px] font-medium tracking-[-0.01em] text-ink-primary")
            .children(heading),
          description === undefined
            ? undefined
            : h.p.class("m-0 text-xs text-ink-tertiary").children(description),
        ),
      ...children,
    );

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
// Preferences tab (zero domain streams — Appearance & interface controls)
// ---------------------------------------------------------------------------

const PreferencesTabMsg = UiSchema.TaggedEnum({
  SelectedTheme: { theme: ThemeModeSchema },
  OpenedCustomizeSidebar: {},
  OpenedShortcuts: {},
});

const SettingsPreferencesTab = Html.component({
  name: "SettingsPreferencesTab",
  restore: false,
  model: Schema.Struct({}),
  message: PreferencesTabMsg,
  reads: {
    theme: ThemeProvider,
  },
}).make({
  init: () => ({}),
  update: {
    SelectedTheme: ($, { theme }) => $.send(ThemeProvider, ThemeMessage.Set({ theme })),
    OpenedCustomizeSidebar: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenCustomizeSidebar()),
    OpenedShortcuts: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenShortcuts()),
  },
  view: (h) => {
    const isLight = h.reads.theme === "light";
    const isDark = h.reads.theme === "dark";

    const themeCard = (options: {
      readonly mode: "light" | "dark";
      readonly active: boolean;
      readonly label: string;
      readonly iconNode: typeof Sun;
      readonly chromeBg: string;
      readonly canvasBg: string;
      readonly barBg: string;
      readonly lineBg: string;
    }) =>
      h.button
        .key(`theme-card-${options.mode}`)
        .attrs({
          type: "button",
          "aria-pressed": options.active ? "true" : "false",
        })
        .class(
          cn(
            "group flex flex-1 cursor-pointer flex-col gap-2.5 rounded-control border p-3 text-left " +
              "transition-[background-color,border-color,box-shadow] duration-150 ease-[var(--peal-ease-out)]",
            options.active
              ? "border-brand bg-canvas shadow-xs"
              : "border-subtle bg-canvas hover:border-control",
          ),
        )
        .on("click", PreferencesTabMsg.SelectedTheme({ theme: options.mode }))
        .children(
          // Iconic mini-workspace preview
          h.div
            .attr("aria-hidden", "true")
            .class(
              cn(
                "flex h-16 w-full overflow-hidden rounded-[6px] border-[0.5px] border-subtle p-1.5",
                options.chromeBg,
              ),
            )
            .children(
              h.div
                .class("flex w-6 shrink-0 flex-col gap-1 pr-1.5 pt-0.5")
                .children(
                  h.span.class(cn("h-1.5 w-3 rounded-full", options.barBg)),
                  h.span.class(cn("h-1 w-4 rounded-full", options.lineBg)),
                  h.span.class(cn("h-1 w-3.5 rounded-full", options.lineBg)),
                ),
              h.div
                .class(
                  cn(
                    "flex flex-1 flex-col gap-1.5 rounded-[4px] border-[0.5px] border-subtle p-1.5",
                    options.canvasBg,
                  ),
                )
                .children(
                  h.span.class(cn("h-2 w-full rounded-[2px]", options.barBg)),
                  h.span.class(cn("h-1.5 w-3/4 rounded-full", options.lineBg)),
                  h.span.class(cn("h-1.5 w-1/2 rounded-full", options.lineBg)),
                ),
            ),
          h.div.class("flex items-center justify-between gap-2").children(
            h.span
              .class("inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-primary")
              .children(
                icon(h, options.iconNode, { class: "size-3.5 text-ink-tertiary" }),
                options.label,
              ),
            options.active
              ? h.span
                  .attr("aria-hidden", "true")
                  .class(
                    "inline-flex size-4 items-center justify-center rounded-full bg-brand-soft text-brand-soft-foreground",
                  )
                  .children(icon(h, Check, { class: "size-2.5", strokeWidth: 2.5 }))
              : undefined,
          ),
        );

    return h.div.class("flex flex-col gap-6").children(
      settingsSection(
        h,
        t("settings.general.appearanceHeading"),
        t("settings.general.appearanceHint"),
        settingsCard(
          h,
          h.div.class("flex flex-col gap-3 p-4").children(
            h.span
              .id("settings-theme-label")
              .class("text-[13px] font-medium text-ink-primary")
              .children(t("settings.general.themeLabel")),
            h.div
              .attrs({
                role: "group",
                "aria-labelledby": "settings-theme-label",
              })
              .class("grid grid-cols-2 gap-3")
              .children(
                themeCard({
                  mode: "light",
                  active: isLight,
                  label: t("theme.light"),
                  iconNode: Sun,
                  chromeBg: "bg-[#f6f7f9]",
                  canvasBg: "bg-[#ffffff]",
                  barBg: "bg-[#eceef2]",
                  lineBg: "bg-[#d5d8e0]",
                }),
                themeCard({
                  mode: "dark",
                  active: isDark,
                  label: t("theme.dark"),
                  iconNode: Moon,
                  chromeBg: "bg-[#0d0e14]",
                  canvasBg: "bg-[#151722]",
                  barBg: "bg-[#222536]",
                  lineBg: "bg-[#31364c]",
                }),
              ),
          ),
        ),
      ),
      settingsSection(
        h,
        t("settings.preferences.interfaceHeading"),
        undefined,
        settingsCard(
          h,
          h.div
            .class(
              "flex flex-col gap-2.5 px-4 py-3.5 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4",
            )
            .children(
              h.div
                .class("flex min-w-0 flex-col gap-0.5")
                .children(
                  h.span
                    .class("text-[13px] font-medium text-ink-primary")
                    .children(t("settings.preferences.sidebarLabel")),
                  h.span
                    .class("text-xs text-ink-tertiary")
                    .children(t("settings.preferences.sidebarHint")),
                ),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "self-start text-ink-primary tablet:self-auto",
                onPress: PreferencesTabMsg.OpenedCustomizeSidebar(),
              }).children(t("settings.preferences.customizeSidebarButton")),
            ),
          h.div
            .class(
              "flex flex-col gap-2.5 px-4 py-3.5 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4",
            )
            .children(
              h.div
                .class("flex min-w-0 flex-col gap-0.5")
                .children(
                  h.span
                    .class("text-[13px] font-medium text-ink-primary")
                    .children(t("shortcuts.title")),
                  h.span
                    .class("text-xs text-ink-tertiary")
                    .children(t("settings.preferences.shortcutsHint")),
                ),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "self-start text-ink-primary tablet:self-auto",
                onPress: PreferencesTabMsg.OpenedShortcuts(),
              }).children(
                t("settings.preferences.viewShortcutsButton"),
                h.span
                  .attr("aria-hidden", "true")
                  .class("ml-1 inline-flex items-center gap-0.5")
                  .children(
                    Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("⌘"),
                    Kbd(h, { class: "h-[18px] min-w-[18px] text-[10px]" }).children("/"),
                  ),
              ),
            ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// General tab (`AccessUI.Members` only)
// ---------------------------------------------------------------------------

const GeneralTabMsg = UiSchema.TaggedEnum({
  NameChanged: { value: Schema.String },
  SavedName: {},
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

    return h.div.class("flex flex-col gap-6").children(
      settingsSection(
        h,
        t("settings.general.heading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .class(
              "flex flex-col gap-2.5 px-4 py-3.5 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4",
            )
            .on("submit", GeneralTabMsg.SavedName(), { preventDefault: true })
            .children(
              h.label
                .attrs({ for: "settings-workspace-name" })
                .class("text-[13px] font-medium text-ink-primary")
                .children(t("settings.general.nameLabel")),
              h.div.class("flex min-w-0 items-center gap-2 tablet:w-[300px]").children(
                Input(h, {
                  element: h.input.attrs({ id: "settings-workspace-name", type: "text" }),
                  props: { value: workspaceNameValue, disabled: model.savingName },
                  onUpdate: ({ value }) => GeneralTabMsg.NameChanged({ value }),
                }),
                Button(h, {
                  variant: "default",
                  size: "default",
                  loading: model.savingName,
                  props: { type: "submit" },
                }).children(t("settings.general.saveName")),
              ),
            ),
          h.div
            .class(
              "flex flex-col gap-1.5 px-4 py-3.5 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4",
            )
            .children(
              h.div
                .class("flex flex-col gap-0.5")
                .children(
                  h.span
                    .class("text-[13px] font-medium text-ink-primary")
                    .children(t("settings.general.slugLabel")),
                  h.span
                    .class("text-xs text-ink-tertiary")
                    .children(t("settings.general.slugHint", { slug: h.props.workspace })),
                ),
              h.code
                .class(
                  "self-start rounded-control border-[0.5px] border-hairline bg-canvas px-2.5 py-1 " +
                    "font-mono text-xs text-ink-secondary tablet:self-auto",
                )
                .children(`/${h.props.workspace}`),
            ),
        ),
      ),
      settingsSection(
        h,
        t("settings.general.securityHeading"),
        undefined,
        settingsCard(
          h,
          ToggleSwitchRow(h, {
            label: t("settings.general.twoStepLabel"),
            hint: t("settings.general.twoStepHint"),
            checked: twoStepRequired,
            disabled: model.savingTwoStep,
            variant: "row",
            onToggle: GeneralTabMsg.ToggledTwoStep({ nextRequired: !twoStepRequired }),
          }),
        ),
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

    return h.div.class("flex flex-col gap-6").children(
      settingsSection(
        h,
        t("settings.members.inviteHeading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .class("flex flex-col gap-2.5 p-4 tablet:flex-row tablet:items-end")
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
                      h.option
                        .key(`inv-role-${r}`)
                        .attrs({ value: r })
                        .children(t(roleLabelKey[r])),
                    ),
                  ),
              ),
              Button(h, {
                variant: "default",
                size: "default",
                loading: model.inviting,
                props: { type: "submit" },
              }).children(icon(h, Plus, { class: "size-3.5" }), t("settings.members.inviteButton")),
            ),
        ),
      ),
      settingsSection(
        h,
        t("settings.members.heading"),
        undefined,
        settingsCard(
          h,
          ...memberEntries.map(([rawUserId, memberRole]) => {
            const dir = directoryById.get(rawUserId);
            const displayName = dir?.name ?? dir?.email ?? rawUserId;
            const typedUserId = UserId.make(rawUserId);
            const confirming = model.confirmRemoveUserId === rawUserId;
            return h.div
              .key(`member-${rawUserId}`)
              .class("flex flex-wrap items-center justify-between gap-3 px-4 py-3")
              .children(
                h.div.class("flex min-w-0 flex-1 items-center gap-2.5").children(
                  Avatar(h, {
                    key: `member-avatar-${rawUserId}`,
                    name: displayName,
                    size: "sm",
                  }),
                  h.div
                    .class("flex min-w-0 flex-1 flex-col gap-0.5")
                    .children(
                      h.div
                        .class("flex min-w-0 items-center gap-1.5")
                        .children(
                          h.span
                            .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                            .children(displayName),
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
                ),
                h.div.class("flex shrink-0 items-center gap-2").children(
                  h.select
                    .attrs({
                      "aria-label": `${t("settings.members.roleLabel")} ${displayName}`,
                    })
                    .value(memberRole)
                    .class(
                      "h-7 rounded-control border border-control bg-canvas px-2 text-xs text-ink-primary",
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
      settingsSection(
        h,
        t("settings.members.pendingHeading"),
        undefined,
        isMissingPermissionResult(h.queries.invitations)
          ? settingsCard(
              h,
              h.p
                .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
                .children(t("settings.error.permission")),
            )
          : pendingList.length === 0
            ? settingsCard(
                h,
                h.p
                  .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
                  .children(t("settings.members.pendingEmpty")),
              )
            : settingsCard(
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

    return h.div.class("flex flex-col gap-6").children(
      forbidden
        ? settingsCard(
            h,
            h.p
              .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
              .children(t("settings.error.permission")),
          )
        : undefined,
      model.revealedKeySecret === null
        ? undefined
        : h.div
            .class(
              "flex flex-col gap-2 rounded-canvas border border-brand bg-brand-soft p-4 text-xs",
            )
            .children(
              h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("font-medium text-brand-soft-foreground")
                .children(t("settings.keys.secretBanner")),
              h.code
                .class(
                  "break-all rounded-control bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink-primary",
                )
                .children(Redacted.value(model.revealedKeySecret)),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "self-start text-ink-primary",
                onPress: KeysTabMsg.DismissedKeySecret(),
              }).children(t("settings.keys.dismissSecret")),
            ),
      forbidden
        ? undefined
        : settingsCard(
            h,
            h.form
              .attrs({ novalidate: "" })
              .class("flex flex-col gap-2.5 p-4 tablet:flex-row tablet:items-end")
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
                  size: "default",
                  loading: model.creatingKey,
                  props: { type: "submit" },
                }).children(
                  icon(h, KeyRound, { class: "size-3.5" }),
                  t("settings.keys.createButton"),
                ),
              ),
          ),
      forbidden
        ? undefined
        : entries.length === 0
          ? settingsCard(
              h,
              h.p
                .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
                .children(t("settings.keys.empty")),
            )
          : settingsCard(
              h,
              ...entries.map(([rawKeyId, item]) => {
                const revoked = item.revokedAt !== null;
                const confirming = model.confirmRevokeKeyId === rawKeyId;
                return h.div
                  .key(`key-${rawKeyId}`)
                  .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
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

    return h.div.class("flex flex-col gap-6").children(
      forbidden
        ? settingsCard(
            h,
            h.p
              .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
              .children(t("settings.error.permission")),
          )
        : undefined,
      model.revealedWebhookSecret === null
        ? undefined
        : h.div
            .class(
              "flex flex-col gap-2 rounded-canvas border border-brand bg-brand-soft p-4 text-xs",
            )
            .children(
              h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("font-medium text-brand-soft-foreground")
                .children(t("settings.webhooks.secretBanner")),
              h.code
                .class(
                  "break-all rounded-control bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink-primary",
                )
                .children(Redacted.value(model.revealedWebhookSecret)),
              Button(h, {
                variant: "pill",
                size: "pill",
                class: "self-start text-ink-primary",
                onPress: WebhooksTabMsg.DismissedWebhookSecret(),
              }).children(t("settings.keys.dismissSecret")),
            ),
      forbidden
        ? undefined
        : settingsCard(
            h,
            h.form
              .attrs({ novalidate: "" })
              .class("flex flex-col gap-3.5 p-4")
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
                            active
                              ? icon(h, Check, { class: "size-3 text-brand-soft-foreground" })
                              : undefined,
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
          ),
      forbidden
        ? undefined
        : entries.length === 0
          ? settingsCard(
              h,
              h.p
                .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
                .children(t("settings.webhooks.empty")),
            )
          : settingsCard(
              h,
              ...entries.map((ep) => {
                const confirming = model.confirmDeleteWebhookId === ep.endpointId;
                return h.div
                  .key(`ep-${ep.endpointId}`)
                  .class("flex flex-col gap-2 px-4 py-3.5 text-xs")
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

    return h.div.class("flex flex-col gap-6").children(
      settingsCard(
        h,
        ToggleSwitchRow(h, {
          label: t("settings.notifications.everyPost"),
          checked: choices.everyPost,
          variant: "row",
          onToggle: NotificationsTabMsg.ToggledEveryPost({ nextValue: !choices.everyPost }),
        }),
      ),
      settingsSection(
        h,
        t("settings.notifications.heading"),
        undefined,
        settingsCard(
          h,
          ...notificationItems.map((item) =>
            ToggleSwitchRow(h, {
              label: t(item.labelKey),
              checked: choices.email[item.key],
              variant: "row",
              onToggle: NotificationsTabMsg.ToggledEmail({
                category: item.key,
                nextValue: !choices.email[item.key],
              }),
            }),
          ),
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
      return settingsCard(
        h,
        h.p
          .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
          .children(t("settings.error.permission")),
      );
    }
    const standingSnap = Option.getOrUndefined(AsyncResult.value(h.queries.standing));
    if (AsyncResult.isFailure(h.queries.standing) && standingSnap === undefined) {
      return h.p
        .attrs({ role: "alert" })
        .class("m-0 rounded-canvas bg-danger-soft px-4 py-3.5 text-xs text-danger-text")
        .children(t("settings.billing.loadError"));
    }
    if (standingSnap === undefined) {
      return settingsCard(
        h,
        h.p
          .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
          .children(t("settings.billing.loading")),
      );
    }
    const standing = Option.getOrElse(standingSnap.state, () => ({
      plan: "free" as const,
      standing: "free" as const,
      freeTier: true,
      connected: 0,
      workspaces: 1,
    }));

    const metricRow = (label: string, value: string) =>
      h.div
        .class("flex items-center justify-between gap-4 px-4 py-3.5")
        .children(
          h.span.class("text-[13px] font-medium text-ink-primary").children(label),
          h.span.class("text-[13px] text-ink-secondary tabular-nums").children(value),
        );

    return settingsCard(
      h,
      metricRow(t("settings.billing.plan"), t(billingPlanLabelKey[standing.plan])),
      metricRow(t("settings.billing.standing"), t(billingStandingLabelKey[standing.standing])),
      metricRow(
        t("settings.billing.freeTier"),
        standing.freeTier ? t("settings.billing.freeTierYes") : t("settings.billing.freeTierNo"),
      ),
      metricRow(t("settings.billing.connected"), String(standing.connected)),
      metricRow(t("settings.billing.workspaces"), String(standing.workspaces)),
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

    return h.div.class("flex flex-col gap-6").children(
      prices?._tag === "Unmetered"
        ? settingsCard(
            h,
            h.p
              .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
              .children(t("settings.billing.unmetered")),
          )
        : forbidden
          ? settingsCard(
              h,
              h.p
                .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
                .children(t("settings.error.permission")),
            )
          : loadFailed
            ? h.p
                .attrs({ role: "alert" })
                .class("m-0 rounded-canvas bg-danger-soft px-4 py-3.5 text-xs text-danger-text")
                .children(t("settings.billing.loadError"))
            : billedElsewhere
              ? settingsCard(
                  h,
                  h.p
                    .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
                    .children(t("settings.billing.billedToOther")),
                )
              : prices === undefined || billedSnap === undefined
                ? settingsCard(
                    h,
                    h.p
                      .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
                      .children(t("settings.billing.loading")),
                  )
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

const SettingsMainRef = Html.ref("SettingsMain", "main");
const SettingsSearchInputRef = Html.ref("SettingsSearchInput", "input");

const SettingsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  workspaceName: Schema.String,
  userId: UserId,
  initialView: Schema.optionalKey(Schema.String),
});

const SettingsScreenModel = Schema.Struct({
  activeTab: SettingsTabSchema,
  searchQuery: Schema.String,
  isDesktop: Schema.Boolean,
  statusBanner: Schema.NullOr(Schema.String),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const SettingsScreenMsg = UiSchema.TaggedEnum({
  SyncedExternalSearch: { view: Schema.NullOr(Schema.String) },
  MediaChanged: { isDesktop: Schema.Boolean },
  DismissedShellChrome: {},
  SkippedToMain: {},
  BackToApp: {},
  SelectedTab: { tab: SettingsTabSchema, clearSearch: Schema.Boolean },
  SearchChanged: { value: Schema.String },
  SearchSubmitted: {},
  SearchCleared: {},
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
 * Dedicated full-focus Settings shell (`200px` chrome sidebar with `< Back to app`,
 * live `"Search settings…"` filter, and grouped Account / Workspace navigation
 * beside a centered `640px` inset rounded settings `<main>` canvas). Mounts only
 * the active page's isolated `restore: false` component and Domain stream(s).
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
    searchQuery: "",
    isDesktop: true,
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
            searchQuery: "",
            errorBanner: null,
            statusBanner: null,
          });
    },
    MediaChanged: ($, { isDesktop }) =>
      $.model.isDesktop === isDesktop ? $.model : $.evolve({ isDesktop }),
    DismissedShellChrome: ($) =>
      $.send(ShellUiProvider, ShellUiMessage.PeekSidebarDismissed()).send(
        ShellUiProvider,
        ShellUiMessage.SetMobileDrawerOpen({ open: false }),
      ),
    SkippedToMain: ($) =>
      $.run(HtmlCommand.Focus.make({ ref: SettingsMainRef }).pipe(Command.asNoop)),
    BackToApp: ($) =>
      $.run(Router.push(AppRoute, sectionRoute($.props.workspace, "posts")).pipe(Command.asNoop)),
    SelectedTab: ($, { tab, clearSearch }) => {
      const navCmd = Router.replace(
        AppRoute,
        AppRoute.WorkspaceSettings({
          params: { workspace: $.props.workspace },
          search: tab === "general" ? {} : { view: tab },
        }),
      ).pipe(Command.asNoop);
      const next = $.evolve({
        activeTab: tab,
        searchQuery: clearSearch ? "" : $.model.searchQuery,
        errorBanner: null,
        statusBanner: null,
      });
      return clearSearch
        ? next.run(navCmd, HtmlCommand.Focus.make({ ref: SettingsMainRef }).pipe(Command.asNoop))
        : next.run(navCmd);
    },
    SearchChanged: ($, { value }) => $.evolve({ searchQuery: value }),
    SearchSubmitted: ($) => {
      if ($.model.searchQuery.trim() === "") {
        return $.model;
      }
      const first = filterSettingsTabs($.model.searchQuery)[0];
      if (first === undefined) {
        return $.model;
      }
      return $.evolve({
        activeTab: first.id,
        searchQuery: "",
        errorBanner: null,
        statusBanner: null,
      }).run(
        Router.replace(
          AppRoute,
          AppRoute.WorkspaceSettings({
            params: { workspace: $.props.workspace },
            search: first.id === "general" ? {} : { view: first.id },
          }),
        ).pipe(Command.asNoop),
        HtmlCommand.Focus.make({ ref: SettingsMainRef }).pipe(Command.asNoop),
      );
    },
    SearchCleared: ($) =>
      $.model.searchQuery === ""
        ? $.model
        : $.evolve({ searchQuery: "" }).run(
            HtmlCommand.Focus.make({ ref: SettingsSearchInputRef }).pipe(Command.asNoop),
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
  subscriptions: () => [
    Subscription.make(
      "dismiss-shell-chrome-on-settings",
      Stream.make(SettingsScreenMsg.DismissedShellChrome()),
    ),
    HtmlSubscription.onMediaQuery(DESKTOP_SIDEBAR_QUERY, (isDesktop) =>
      SettingsScreenMsg.MediaChanged({ isDesktop }),
    ),
  ],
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
        case "preferences":
          return SettingsPreferencesTab(h, {
            key: `settings-preferences-${h.props.workspaceId}`,
          });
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

    const activeSpec = settingsTabById[model.activeTab];
    const hasSearchInput = model.searchQuery !== "";
    const trimmedSearch = model.searchQuery.trim();
    const isSearching = trimmedSearch !== "";
    const matchedTabs = isSearching ? filterSettingsTabs(trimmedSearch) : settingsTabs;
    const isSearchEmpty = isSearching && matchedTabs.length === 0;
    const backHref = sectionHref(h.props.workspace, "posts");

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      skipToContentLink(h, SettingsScreenMsg.SkippedToMain()),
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
          orientation: model.isDesktop ? "vertical" : "horizontal",
          tabs: settingsTabItems,
        },
        onEmit: {
          Selected: ({ value }) =>
            SettingsScreenMsg.SelectedTab({ tab: value, clearSearch: false }),
        },
        view: (tabParts) =>
          tabParts.root(h.div.class("flex min-h-0 flex-1 flex-col sidebar:flex-row")).children(
            // Dedicated Settings navigation (`200px` sidebar on desktop, compact top header on narrow viewports)
            h.nav
              .attr("aria-label", t("settings.title"))
              .class(
                "flex shrink-0 flex-col bg-chrome select-none " +
                  "border-b-[0.5px] border-hairline sidebar:w-[200px] sidebar:border-b-0",
              )
              .children(
                // Back to app link + search input
                h.div
                  .class(
                    "flex items-center justify-between gap-2 px-3 pt-3 pb-2 sidebar:flex-col sidebar:items-stretch sidebar:gap-2.5 sidebar:pt-4",
                  )
                  .children(
                    h.a
                      .attrs({ href: backHref })
                      .class(
                        "inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-control px-1.5 " +
                          "text-[13px] font-medium whitespace-nowrap text-ink-secondary no-underline " +
                          "transition-[background-color,color] duration-150 ease-[var(--peal-ease-out)] " +
                          "hover:bg-surface-active/60 hover:text-ink-primary sidebar:h-7",
                      )
                      .on(
                        "click",
                        (event) =>
                          event.button === 0 &&
                          !event.meta &&
                          !event.ctrl &&
                          !event.shift &&
                          !event.alt
                            ? SettingsScreenMsg.BackToApp()
                            : undefined,
                        { preventDefault: true },
                      )
                      .children(
                        icon(h, ChevronLeft, { class: "size-3.5 text-ink-tertiary" }),
                        t("settings.backToApp"),
                      ),
                    h.form
                      .class("relative flex min-w-0 flex-1 items-center sidebar:flex-none")
                      .on("submit", SettingsScreenMsg.SearchSubmitted(), { preventDefault: true })
                      .children(
                        icon(h, Search, {
                          class: "pointer-events-none absolute left-2.5 size-3.5 text-ink-tertiary",
                        }),
                        h.input
                          .ref(SettingsSearchInputRef)
                          .attrs({
                            type: "search",
                            name: "settings-search",
                            placeholder: t("settings.searchPlaceholder"),
                            "aria-label": t("settings.searchPlaceholder"),
                          })
                          .value(model.searchQuery)
                          .class(
                            "h-8 w-full min-w-0 rounded-full border border-control bg-canvas " +
                              "pr-8 pl-7 text-xs text-ink-primary placeholder:text-ink-tertiary " +
                              "transition-[border-color,background-color] duration-120 " +
                              "focus-visible:border-brand focus-visible:outline-[1.5px] focus-visible:outline-offset-0 " +
                              "focus-visible:outline-[var(--peal-focus-ring)] sidebar:h-7 [&::-webkit-search-cancel-button]:hidden",
                          )
                          .on("input", ({ value }) => SettingsScreenMsg.SearchChanged({ value }))
                          .on(
                            "keydown",
                            (event) =>
                              event.key === "Escape" && hasSearchInput
                                ? SettingsScreenMsg.SearchCleared()
                                : undefined,
                            { preventDefault: true },
                          ),
                        hasSearchInput
                          ? h.button
                              .attrs({
                                type: "button",
                                "aria-label": t("settings.searchClear"),
                              })
                              .class(
                                "absolute right-0.5 inline-flex size-6 cursor-pointer items-center justify-center " +
                                  "rounded-full text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                              )
                              .on("click", SettingsScreenMsg.SearchCleared())
                              .children(icon(h, X, { class: "size-3" }))
                          : undefined,
                      ),
                  ),
                // Keep live status node mounted so screen readers reliably announce empty search results
                h.p
                  .attrs({ role: "status", "aria-live": "polite", "aria-atomic": "true" })
                  .class(
                    cn(
                      "m-0 text-xs text-ink-tertiary",
                      isSearchEmpty ? "px-5 pb-2.5 sidebar:px-4 sidebar:py-2" : "sr-only",
                    ),
                  )
                  .children(isSearchEmpty ? t("settings.searchEmpty") : undefined),
                // Search results view (when filtering with matches)
                isSearching && matchedTabs.length > 0
                  ? h.div
                      .attrs({
                        role: "region",
                        "aria-label": t("settings.searchResults"),
                      })
                      .class(
                        "flex flex-row gap-1 overflow-x-auto px-3 pt-1 pb-2.5 " +
                          "sidebar:flex-1 sidebar:flex-col sidebar:overflow-y-auto sidebar:px-2 sidebar:py-1",
                      )
                      .children(
                        ...matchedTabs.map((spec) =>
                          h.button
                            .key(`settings-search-${spec.id}`)
                            .attrs({
                              type: "button",
                              "aria-current": model.activeTab === spec.id ? "page" : undefined,
                            })
                            .class(
                              cn(
                                "flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 text-left " +
                                  "transition-[background-color,color] duration-120 sidebar:h-auto sidebar:w-full",
                                model.activeTab === spec.id
                                  ? "bg-surface-active font-medium text-ink-primary"
                                  : "text-ink-secondary hover:bg-surface-active/60 hover:text-ink-primary",
                              ),
                            )
                            .on(
                              "click",
                              SettingsScreenMsg.SelectedTab({
                                tab: spec.id,
                                clearSearch: true,
                              }),
                            )
                            .children(
                              icon(h, spec.iconNode, {
                                class: "size-3.5 shrink-0 text-ink-tertiary",
                              }),
                              h.div
                                .class("flex min-w-0 flex-col")
                                .children(
                                  h.span
                                    .class("truncate text-[13px] leading-tight")
                                    .children(t(spec.labelKey)),
                                  h.span
                                    .class(
                                      "hidden truncate text-[11px] leading-tight text-ink-tertiary sidebar:block",
                                    )
                                    .children(t(spec.descriptionKey)),
                                ),
                            ),
                        ),
                      )
                  : undefined,
                // Full grouped Settings tablist (kept in DOM while searching so panel aria-labelledby stays valid)
                tabParts
                  .list(
                    h.div
                      .attr("aria-label", t("settings.title"))
                      .class(
                        cn(
                          "flex items-center gap-1 overflow-x-auto px-3 pt-1 pb-2.5 " +
                            "sidebar:flex-1 sidebar:flex-col sidebar:items-stretch sidebar:gap-4 sidebar:overflow-y-auto sidebar:px-2 sidebar:py-2",
                          isSearching && "hidden",
                        ),
                      ),
                  )
                  .children(
                    ...settingsGroups.map((group) =>
                      h.div
                        .key(`settings-group-${group.id}`)
                        .attr("role", "presentation")
                        .class(
                          "flex items-center gap-1 sidebar:flex-col sidebar:items-stretch sidebar:gap-0.5",
                        )
                        .children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class(
                              "hidden px-2 pb-1 text-[11px] font-medium text-ink-tertiary sidebar:block",
                            )
                            .children(t(group.labelKey)),
                          ...group.items.map((tab) =>
                            tabParts
                              .tab({
                                value: tab.id,
                                element: h.button
                                  .key(`settings-tab-${tab.id}`)
                                  .attrs({ type: "button" })
                                  .class(
                                    "inline-flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-full px-2.5 " +
                                      "text-xs font-medium whitespace-nowrap text-ink-secondary select-none " +
                                      "transition-[background-color,color,box-shadow] duration-120 " +
                                      "hover:bg-surface-active/60 hover:text-ink-primary " +
                                      "data-[active]:bg-surface-tab-active data-[active]:text-ink-primary " +
                                      "data-[active]:shadow-pill-ring-active " +
                                      "sidebar:h-7 sidebar:w-full sidebar:rounded-control sidebar:px-2 sidebar:text-[13px] " +
                                      "sidebar:font-normal sidebar:data-[active]:bg-surface-active " +
                                      "sidebar:data-[active]:font-medium sidebar:data-[active]:shadow-none",
                                  ),
                              })
                              .children(
                                icon(h, tab.iconNode, {
                                  class: cn(
                                    "hidden size-3.5 shrink-0 sidebar:inline-block",
                                    model.activeTab === tab.id
                                      ? "text-ink-primary"
                                      : "text-ink-tertiary",
                                  ),
                                }),
                                h.span.class("truncate").children(t(tab.labelKey)),
                              ),
                          ),
                        ),
                    ),
                  ),
              ),
            // Right inset rounded Settings `<main>` canvas with centered 640px column
            h.main
              .ref(SettingsMainRef)
              .id("main-content")
              .attrs({ tabindex: "-1" })
              .class(
                "flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas outline-none " +
                  "sidebar:my-2 sidebar:mr-2 sidebar:rounded-canvas sidebar:border-[0.5px] " +
                  "sidebar:border-hairline sidebar:shadow-canvas",
              )
              .children(
                tabParts
                  .panel({
                    value: model.activeTab,
                    element: h.div
                      .key(`settings-panel-${model.activeTab}`)
                      .class(
                        "flex min-h-0 flex-1 flex-col overflow-y-auto " +
                          "focus-visible:outline-offset-[-1.5px] sidebar:rounded-canvas",
                      ),
                  })
                  ?.children(
                    h.div
                      .class(
                        "mx-auto flex w-full max-w-[640px] flex-col gap-6 px-5 py-6 sidebar:px-6 sidebar:py-10",
                      )
                      .children(
                        h.header
                          .class("flex flex-col gap-1 border-b-[0.5px] border-hairline pb-4")
                          .children(
                            h.h1
                              .class(
                                "m-0 text-[22px] font-medium tracking-[-0.02em] text-ink-primary",
                              )
                              .children(t(activeSpec.labelKey)),
                            h.p
                              .class("m-0 text-[13px] text-ink-tertiary")
                              .children(t(activeSpec.descriptionKey)),
                          ),
                        AlertBanner(h, {
                          message: model.errorBanner,
                          class: "mx-0 mt-0",
                          onDismiss: SettingsScreenMsg.DismissedBanners(),
                        }),
                        h.div.attrs({ "aria-live": "polite", "aria-atomic": "true" }).children(
                          model.statusBanner === null
                            ? undefined
                            : h.div
                                .attrs({ role: "status" })
                                .class(
                                  "flex items-center justify-between gap-2 rounded-control " +
                                    "bg-success-soft px-3 py-2 text-xs text-success-text",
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
                        renderTabBody(model.activeTab),
                      ),
                  ),
              ),
          ),
      }),
    );
  },
});
