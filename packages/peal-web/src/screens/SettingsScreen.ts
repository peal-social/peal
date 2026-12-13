import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";
import {
  ChevronLeft,
  CreditCard,
  KeyRound,
  ScrollText,
  Search,
  Send,
  Settings,
  Users,
  X,
} from "lucide";
import { WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import type { Standing as BillingStanding } from "peal-domain-billing/Customer/Entitlements";
import type { Plan as BillingPlan } from "peal-domain-billing/Plan";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { UrlSearchSync } from "#lib/url-search-sync";
import { AppRoute, sectionHref, sectionRoute } from "#routes";
import { ApiSettingsTab } from "#screens/settings/ApiSettingsTab";
import { AuditLogSettingsTab } from "#screens/settings/AuditLogSettingsTab";
import { MembersSettingsTab } from "#screens/settings/MembersSettingsTab";
import { PublishingSettingsTab } from "#screens/settings/PublishingSettingsTab";
import {
  isMissingPermissionResult,
  matchSettingsCommand,
  outcomeToastMessage,
  queryDenialMsg,
  SettledFields,
  settingsCard,
  settingsRow,
  settingsSection,
  SettingsTabEvents,
} from "#screens/settings/shared";
import { skipToContentLink } from "#shell/AppShell";
import { DESKTOP_SIDEBAR_QUERY } from "#shell/Navigation";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { AccessUI, BillingUI, ShortLinksUI } from "#sync/domain";
import { DenialTagSchema, type DenialTag } from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Button } from "#ui/button";
import { ToggleSwitchRow } from "#ui/feedback";
import { Input } from "#ui/input";
import { makeTabs, TabsRoot } from "#ui/tabs";
import { ToastProvider, toastError } from "#ui/toast";

const SettingsTabSchema = Schema.Literals([
  "general",
  "publishing",
  "members",
  "api",
  "billing",
  "auditLog",
]);
type SettingsTab = typeof SettingsTabSchema.Type;
type SettingsPageWidth = "narrow" | "wide";

interface SettingsTabSpec {
  readonly id: SettingsTab;
  readonly width: SettingsPageWidth;
  readonly labelKey: MessageKey;
  readonly descriptionKey: MessageKey;
  readonly iconNode: typeof Settings;
  readonly keywords: string;
}

const SettingsTabs = makeTabs({ value: SettingsTabSchema });

const settingsTabs: ReadonlyArray<SettingsTabSpec> = [
  {
    id: "general",
    width: "narrow",
    labelKey: "settings.tab.general",
    descriptionKey: "settings.general.description",
    iconNode: Settings,
    keywords:
      "general workspace profile name slug url security two-step 2fa verification short links default",
  },
  {
    id: "publishing",
    width: "narrow",
    labelKey: "settings.tab.publishing",
    descriptionKey: "settings.publishing.description",
    iconNode: Send,
    keywords:
      "publishing approvals labels tags queues schedule timetable signatures connection sets",
  },
  {
    id: "members",
    width: "wide",
    labelKey: "settings.tab.members",
    descriptionKey: "settings.members.description",
    iconNode: Users,
    keywords: "members team invite role owner admin editor contributor viewer 2fa",
  },
  {
    id: "api",
    width: "narrow",
    labelKey: "settings.tab.api",
    descriptionKey: "settings.api.description",
    iconNode: KeyRound,
    keywords:
      "api keys tokens credentials secrets programmatic permissions revoke webhooks endpoints events signing secret test delivery",
  },
  {
    id: "billing",
    width: "narrow",
    labelKey: "settings.tab.billing",
    descriptionKey: "settings.billing.description",
    iconNode: CreditCard,
    keywords: "billing plan subscription usage meters pricing free tier pro",
  },
  {
    id: "auditLog",
    width: "wide",
    labelKey: "settings.tab.auditLog",
    descriptionKey: "settings.auditLog.description",
    iconNode: ScrollText,
    keywords: "audit log activity history commands actor compliance security events",
  },
];

const settingsTabById: Readonly<Record<SettingsTab, SettingsTabSpec>> = Object.fromEntries(
  settingsTabs.map((spec) => [spec.id, spec]),
) as Readonly<Record<SettingsTab, SettingsTabSpec>>;

const settingsTabItems = settingsTabs.map((tab) => ({ value: tab.id }));

/**
 * Normalizes `?view=` query params for Workspace Settings.
 * Keeps legacy `?view=keys` and `?view=webhooks` deep-links routing cleanly into `api`.
 */
const normalizeSettingsTab = (raw: string | null | undefined): SettingsTab => {
  if (raw === "keys" || raw === "webhooks" || raw === "api") {
    return "api";
  }
  if (
    raw === "general" ||
    raw === "publishing" ||
    raw === "members" ||
    raw === "billing" ||
    raw === "auditLog"
  ) {
    return raw;
  }
  return "general";
};

const filterSettingsTabs = (query: string): ReadonlyArray<SettingsTabSpec> => {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/[\s-]+/u)
    .filter((token) => token !== "");
  if (tokens.length === 0) {
    return settingsTabs;
  }
  return settingsTabs.filter((tab) => {
    const haystack = `${t(tab.labelKey)} ${t(tab.descriptionKey)} ${tab.keywords}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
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

// ---------------------------------------------------------------------------
// General tab (`AccessUI.Members` + `ShortLinksUI.Default`)
// ---------------------------------------------------------------------------

const GeneralTabMsg = UiSchema.TaggedEnum({
  NameChanged: { value: Schema.String },
  SavedName: {},
  ToggledTwoStep: { nextRequired: Schema.Boolean },
  ToggledShortLinks: { nextByDefault: Schema.Boolean },
  MutationSettled: {
    ...SettledFields,
    action: Schema.Literals(["name", "twoStep", "shortLinks"]),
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
    savingShortLinks: Schema.Boolean,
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
    shortLinksDefault: {
      query: ShortLinksUI.Default,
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
    savingShortLinks: false,
  }),
  update: {
    NameChanged: ($, { value }) => $.evolve({ nameDraft: value, nameDirty: true }),

    SavedName: ($) => {
      if ($.model.savingName) {
        return $.model;
      }
      const decoded = Schema.decodeOption(WorkspaceName)($.model.nameDraft);
      if (Option.isNone(decoded)) {
        return $.send(
          ToastProvider,
          toastError("settings-error", t("settings.general.invalidName")),
        );
      }
      return $.evolve({ savingName: true }).run(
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
      return $.evolve({ savingTwoStep: true }).run(
        matchSettingsCommand(
          AccessUI.RequireTwoStep.make({
            input: { workspaceId: $.props.workspaceId, required: nextRequired },
          }),
          (outcome) => GeneralTabMsg.MutationSettled({ ...outcome, action: "twoStep" }),
        ),
      );
    },

    ToggledShortLinks: ($, { nextByDefault }) => {
      if ($.model.savingShortLinks) {
        return $.model;
      }
      return $.evolve({ savingShortLinks: true }).run(
        matchSettingsCommand(
          ShortLinksUI.ChooseDefault.make({
            input: { workspaceId: $.props.workspaceId, byDefault: nextByDefault },
          }),
          (outcome) => GeneralTabMsg.MutationSettled({ ...outcome, action: "shortLinks" }),
        ),
      );
    },

    MutationSettled: ($, { action, ok, status, error, denial }) => {
      const base = $.evolve({
        savingName: action === "name" ? false : $.model.savingName,
        savingTwoStep: action === "twoStep" ? false : $.model.savingTwoStep,
        savingShortLinks: action === "shortLinks" ? false : $.model.savingShortLinks,
        nameDirty: action === "name" && ok ? false : $.model.nameDirty,
      });
      const toastMsg = outcomeToastMessage({ ok, status, error, denial });
      const withToast = toastMsg === null ? base : base.send(ToastProvider, toastMsg);
      if (denial !== null) {
        return withToast.emit(SettingsTabEvents.DenialDetected({ tag: denial }));
      }
      return ok && action !== "shortLinks"
        ? withToast.emit(SettingsTabEvents.WorkspaceUpdated())
        : withToast;
    },

    DetectedDenial: ($, { tag }) => $.emit(SettingsTabEvents.DenialDetected({ tag })),
  },
  view: (h, model) => {
    const membersSnap = Option.getOrUndefined(AsyncResult.value(h.queries.members));
    const roster = membersSnap === undefined ? undefined : Option.getOrUndefined(membersSnap.state);
    const savedName =
      roster !== undefined && roster.name !== "" ? roster.name : h.props.workspaceName;
    const workspaceNameValue = model.nameDirty ? model.nameDraft : savedName;
    const hasNameChange = model.nameDirty && model.nameDraft.trim() !== savedName.trim();
    const twoStepRequired = roster?.twoStepRequired ?? false;

    const shortLinksSnap = Option.getOrUndefined(AsyncResult.value(h.queries.shortLinksDefault));
    const shortLinksState =
      shortLinksSnap === undefined ? undefined : Option.getOrUndefined(shortLinksSnap.state);
    const shortLinksByDefault = shortLinksState?.byDefault ?? false;

    return h.div.class("flex flex-col gap-7").children(
      settingsSection(
        h,
        t("settings.general.heading"),
        undefined,
        settingsCard(
          h,
          h.form
            .attrs({ novalidate: "" })
            .on("submit", GeneralTabMsg.SavedName(), { preventDefault: true })
            .children(
              settingsRow(h, {
                label: t("settings.general.nameLabel"),
                htmlFor: "settings-workspace-name",
                control: h.div.class("flex min-w-0 items-center gap-2 tablet:w-[280px]").children(
                  Input(h, {
                    element: h.input.attrs({ id: "settings-workspace-name", type: "text" }),
                    props: { value: workspaceNameValue, disabled: model.savingName },
                    onUpdate: ({ value }) => GeneralTabMsg.NameChanged({ value }),
                  }),
                  Button(h, {
                    variant: hasNameChange ? "default" : "pill",
                    size: "default",
                    loading: model.savingName,
                    props: { type: "submit" },
                  }).children(t("settings.general.saveName")),
                ),
              }),
            ),
          settingsRow(h, {
            label: t("settings.general.slugLabel"),
            hint: t("settings.general.slugHint", { slug: h.props.workspace }),
            control: h.code
              .class(
                "rounded-control border-[0.5px] border-hairline bg-canvas px-2.5 py-1 " +
                  "font-mono text-xs text-ink-secondary",
              )
              .children(`/${h.props.workspace}`),
          }),
        ),
      ),
      settingsSection(
        h,
        t("settings.general.shortLinksHeading"),
        undefined,
        settingsCard(
          h,
          ToggleSwitchRow(h, {
            id: "settings-short-links-default",
            label: t("settings.general.shortLinksLabel"),
            hint: t("settings.general.shortLinksHint"),
            checked: shortLinksByDefault,
            disabled: model.savingShortLinks,
            variant: "row",
            onToggle: GeneralTabMsg.ToggledShortLinks({ nextByDefault: !shortLinksByDefault }),
          }),
        ),
      ),
      settingsSection(
        h,
        t("settings.general.securityHeading"),
        undefined,
        settingsCard(
          h,
          ToggleSwitchRow(h, {
            id: "settings-two-step",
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
// Billing tab (`BillingUI.Prices` + `BillingUI.Billed` -> `BillingUI.Standing`)
// ---------------------------------------------------------------------------

const BillingTabMsg = UiSchema.TaggedEnum({
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsBillingStanding = Html.component({
  name: "SettingsBillingStanding",
  restore: false,
  props: Schema.Struct({ workspaceId: WorkspaceId }),
  model: Schema.Null,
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
  init: () => null,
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
      return Alert(h, {
        variant: "danger",
        role: "alert",
        class: "rounded-canvas border-0 px-4 py-3.5 text-xs",
      }).children(t("settings.billing.loadError"));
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
      settingsRow(h, {
        label,
        control: h.span.class("text-[13px] text-ink-secondary tabular-nums").children(value),
      });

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
  model: Schema.Null,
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
  init: () => null,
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

    const renderBillingContent = () => {
      if (prices?._tag === "Unmetered") {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
            .children(t("settings.billing.unmetered")),
        );
      }
      if (forbidden) {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
            .children(t("settings.error.permission")),
        );
      }
      if (loadFailed) {
        return Alert(h, {
          variant: "danger",
          role: "alert",
          class: "rounded-canvas border-0 px-4 py-3.5 text-xs",
        }).children(t("settings.billing.loadError"));
      }
      if (billedElsewhere) {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-secondary")
            .children(t("settings.billing.billedToOther")),
        );
      }
      if (prices === undefined || billedSnap === undefined) {
        return settingsCard(
          h,
          h.p
            .class("m-0 px-4 py-3.5 text-xs text-ink-tertiary")
            .children(t("settings.billing.loading")),
        );
      }
      return SettingsBillingStanding(h, {
        key: `billing-standing-${h.props.workspaceId}`,
        props: { workspaceId: h.props.workspaceId },
        onEmit: {
          WorkspaceUpdated: () => undefined,
          DenialDetected: ({ tag }) => BillingTabMsg.DetectedDenial({ tag }),
        },
      });
    };

    return h.div.class("flex flex-col gap-6").children(renderBillingContent());
  },
});

// ---------------------------------------------------------------------------
// Settings screen shell (Workspace Administration, narrow/wide per-tab width)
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
  WorkspaceUpdated: {},
  DetectedDenial: { tag: DenialTagSchema },
});

const SettingsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
  WorkspaceUpdated: {},
});

/**
 * Dedicated full-focus Workspace Administration shell (`200px` chrome sidebar
 * with `< Back to app`, live `"Search settings…"` filter, and Workspace sections
 * beside an inset rounded `<main>` canvas sized `680px` for calm forms or
 * `1040px` for table views like Members and Audit Log). Mounts only the active
 * tab's isolated `restore: false` component and Domain stream(s).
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
      if ($.model.activeTab === tab && (!clearSearch || $.model.searchQuery === "")) {
        return $.model;
      }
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

    WorkspaceUpdated: ($) => $.emit(SettingsScreenEvents.WorkspaceUpdated()),

    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.send(ToastProvider, toastError("settings-2fa", t("common.secondStepRequired")));
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      return tag === "Unauthorized"
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next.emit(SettingsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },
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
      WorkspaceUpdated: () => SettingsScreenMsg.WorkspaceUpdated(),
      DenialDetected: ({ tag }: { readonly tag: DenialTag }) =>
        SettingsScreenMsg.DetectedDenial({ tag }),
    };

    const renderTabBody = (tabId: SettingsTab) =>
      Match.value(tabId).pipe(
        Match.when("general", () =>
          SettingsGeneralTab(h, {
            key: `settings-general-${h.props.workspaceId}`,
            props: {
              workspace: h.props.workspace,
              workspaceId: h.props.workspaceId,
              workspaceName: h.props.workspaceName,
            },
            onEmit: tabEvents,
          }),
        ),
        Match.when("publishing", () =>
          PublishingSettingsTab(h, {
            key: `settings-publishing-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          }),
        ),
        Match.when("members", () =>
          MembersSettingsTab(h, {
            key: `settings-members-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          }),
        ),
        Match.when("api", () =>
          ApiSettingsTab(h, {
            key: `settings-api-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          }),
        ),
        Match.when("billing", () =>
          SettingsBillingTab(h, {
            key: `settings-billing-${h.props.workspaceId}`,
            props: { workspaceId: h.props.workspaceId },
            onEmit: tabEvents,
          }),
        ),
        Match.when("auditLog", () =>
          AuditLogSettingsTab(h, {
            key: `settings-audit-log-${h.props.workspaceId}`,
            onEmit: tabEvents,
          }),
        ),
        Match.exhaustive,
      );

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
          TabsRoot(h, tabParts, {
            class: "flex min-h-0 flex-1 flex-col sidebar:flex-row",
          }).children(
            // Dedicated Workspace Settings navigation (`200px` sidebar on desktop, compact top header on narrow viewports)
            h.nav
              .attr("aria-label", t("settings.title"))
              .class(
                "flex shrink-0 flex-col bg-chrome select-none " +
                  "border-b-[0.5px] border-hairline sidebar:w-[200px] sidebar:border-b-0",
              )
              .children(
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
                        Input(h, {
                          element: h.input
                            .ref(SettingsSearchInputRef)
                            .attrs({
                              type: "search",
                              name: "settings-search",
                              placeholder: t("settings.searchPlaceholder"),
                              "aria-label": t("settings.searchPlaceholder"),
                            })
                            .on(
                              "keydown",
                              (event) =>
                                event.key === "Escape" && hasSearchInput
                                  ? SettingsScreenMsg.SearchCleared()
                                  : undefined,
                              { preventDefault: true },
                            ),
                          props: { value: model.searchQuery },
                          onUpdate: ({ value }) => SettingsScreenMsg.SearchChanged({ value }),
                          class:
                            "rounded-full pr-7 pl-7 text-[13px] sidebar:h-7 [&::-webkit-search-cancel-button]:hidden",
                        }),
                        hasSearchInput &&
                          Button(h, {
                            variant: "pill-ghost",
                            size: "icon-xs",
                            class: "absolute right-0.5",
                            onPress: SettingsScreenMsg.SearchCleared(),
                          })
                            .attr("aria-label", t("settings.searchClear"))
                            .children(icon(h, X, { class: "size-3" })),
                      ),
                  ),
                h.p
                  .attrs({ role: "status", "aria-live": "polite", "aria-atomic": "true" })
                  .class(
                    cn(
                      "text-ink-tertiary m-0 text-xs",
                      isSearchEmpty ? "sidebar:px-4 sidebar:py-2 px-5 pb-2.5" : "sr-only",
                    ),
                  )
                  .children(isSearchEmpty && t("settings.searchEmpty")),
                isSearching &&
                  matchedTabs.length > 0 &&
                  h.div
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
                              "rounded-control flex h-8 shrink-0 cursor-pointer items-center gap-2 px-2 py-1.5 text-left " +
                                "sidebar:h-auto sidebar:w-full transition-[background-color,color] duration-120",
                              model.activeTab === spec.id
                                ? "bg-surface-active text-ink-primary font-medium"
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
                    ),
                tabParts
                  .list(
                    h.div
                      .attr("aria-label", t("settings.title"))
                      .class(
                        cn(
                          "flex items-center gap-1 overflow-x-auto px-3 pt-1 pb-2.5 " +
                            "sidebar:flex-1 sidebar:flex-col sidebar:items-stretch sidebar:gap-1 sidebar:overflow-y-auto sidebar:px-2 sidebar:py-2",
                          isSearching && "hidden",
                        ),
                      ),
                  )
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "hidden px-2 pb-1 text-[11px] font-medium text-ink-tertiary sidebar:block",
                      )
                      .children(t("nav.workspace")),
                    ...settingsTabs.map((tab) =>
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
                              "sidebar:inline-block hidden size-3.5 shrink-0",
                              model.activeTab === tab.id ? "text-ink-primary" : "text-ink-tertiary",
                            ),
                          }),
                          h.span.class("truncate").children(t(tab.labelKey)),
                        ),
                    ),
                  ),
              ),
            // Right inset rounded Settings `<main>` canvas (680px narrow calm forms, 1040px wide tables)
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
                        cn(
                          "sidebar:px-8 sidebar:py-10 mx-auto flex w-full flex-col gap-6 px-5 py-6",
                          activeSpec.width === "wide" ? "max-w-[1040px]" : "max-w-[680px]",
                        ),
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
                        renderTabBody(model.activeTab),
                      ),
                  ),
              ),
          ),
      }),
    );
  },
});
