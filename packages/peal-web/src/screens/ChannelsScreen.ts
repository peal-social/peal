import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, type Component, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  KeyRound,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Trash2,
  X,
} from "lucide";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { DetailsState } from "peal-domain-social-accounts/Account/Details.view";
import { Label } from "peal-domain-social-accounts/Account/Profile";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import type { Status as AccountStatus } from "peal-domain-social-accounts/Account/Standing";
import { Login, Platform } from "peal-domain-social-accounts/Platform";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import {
  CollectionList,
  flattenGroupedRows,
  SelectionBar,
  stepActiveItemId,
  type ContextAction,
} from "#collection/CollectionList";
import { DisplayPopover } from "#collection/DisplayPopover";
import {
  ActiveFilterCard,
  buildFacetViews,
  FilteredFooter,
  FilterMenuPopover,
} from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  parseFilters,
  pruneSelection,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type FilterRule,
  type GroupSpec,
  type SortSpec,
} from "#collection/model";
import { SplitInspector } from "#collection/SplitInspector";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import {
  channelTitleOfEntry,
  formatHandle,
  loginDisplayLabel,
  platformMeta,
  platformOrder,
} from "#lib/platforms";
import { AppRoute } from "#routes";
import { renderChooseAccountsList } from "#screens/connect-choose";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import {
  ChooseConnectAccountsCommand,
  ConnectablePlatformSchema,
  ConnectChoiceOptionSchema,
  ConnectEndResultSchema,
  ConnectSecretAccountCommand,
  ListConnectablePlatformsCommand,
  ListConnectableResultSchema,
  StartOAuthConnectCommand,
  StartOAuthResultSchema,
  type ConnectablePlatform,
} from "#sync/connect";
import { ChannelPreviewMessage, ChannelPreviewProvider, SocialAccountsUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import { Badge, BadgeDot, type BadgeVariant } from "#ui/badge";
import { Button } from "#ui/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Empty } from "#ui/empty";
import { EmptyChannelsIllustration } from "#ui/empty-illustrations";
import { Input } from "#ui/input";
import { Separator } from "#ui/separator";

interface ChannelRow {
  readonly accountId: SocialAccountId;
  readonly entry: RosterEntry;
}

const statusOrder: ReadonlyArray<AccountStatus> = [
  "reconnectNeeded",
  "active",
  "pending",
  "disabled",
];

const statusMeta: Readonly<
  Record<
    AccountStatus,
    { readonly label: string; readonly color: string; readonly badgeVariant: BadgeVariant }
  >
> = {
  reconnectNeeded: {
    label: t("channels.status.reconnectNeeded"),
    color: "#e5a93c",
    badgeVariant: "warning",
  },
  active: {
    label: t("channels.status.active"),
    color: "#36b37e",
    badgeVariant: "success",
  },
  pending: {
    label: t("channels.status.pending"),
    color: "#5874ff",
    badgeVariant: "brand",
  },
  disabled: {
    label: t("channels.status.disabled"),
    color: "#9699a3",
    badgeVariant: "neutral",
  },
};

const viewTabs = [
  { id: "all", label: t("channels.tab.all") },
  { id: "active", label: t("channels.tab.active") },
  { id: "reconnect", label: t("channels.tab.reconnect") },
  { id: "disabled", label: t("channels.tab.disabled") },
] as const;

const layoutOptions = [
  { id: "list", label: t("posts.layout.list"), icon: "list" as const },
  { id: "board", label: t("posts.layout.board"), icon: "board" as const },
];

const propertyOptions = [
  { id: "handle", label: t("channels.prop.handle") },
  { id: "platform", label: t("channels.prop.platform") },
  { id: "date", label: t("channels.prop.date") },
];

const rowContextActions: ReadonlyArray<ContextAction> = [
  { value: "inspect", label: t("channels.action.inspect") },
  { value: "reconnect", label: t("channels.action.reconnect") },
  { value: "disable", label: t("channels.action.disable") },
  { value: "enable", label: t("channels.action.enable") },
  {
    value: "disconnect",
    label: t("channels.action.disconnect"),
    destructive: true,
    separatorBefore: true,
  },
];

const statusFacetSpec: FacetSpec<ChannelRow> & { readonly icon: CollectionIcon } = {
  id: "status",
  label: t("channels.facet.status"),
  icon: "status",
  options: statusOrder.map((key) => ({
    value: key,
    label: statusMeta[key].label,
    color: statusMeta[key].color,
  })),
  extract: (row) => [row.entry.status],
};

const platformFacetSpec: FacetSpec<ChannelRow> & { readonly icon: CollectionIcon } = {
  id: "platform",
  label: t("channels.facet.platform"),
  icon: "channel",
  options: platformOrder.map((key) => ({
    value: key,
    label: platformMeta[key].label,
    color: platformMeta[key].color,
  })),
  extract: (row) => [row.entry.platform],
};

const channelFacets: ReadonlyArray<FacetSpec<ChannelRow> & { readonly icon: CollectionIcon }> = [
  statusFacetSpec,
  platformFacetSpec,
];

const channelGroups: ReadonlyArray<GroupSpec<ChannelRow>> = [
  {
    id: "status",
    label: t("channels.facet.status"),
    buckets: statusOrder.map((key) => ({
      id: key,
      label: statusMeta[key].label,
      color: statusMeta[key].color,
    })),
    bucketOf: (row) => row.entry.status,
  },
  {
    id: "platform",
    label: t("channels.facet.platform"),
    buckets: platformOrder.map((key) => ({
      id: key,
      label: platformMeta[key].label,
      color: platformMeta[key].color,
    })),
    bucketOf: (row) => row.entry.platform,
  },
];

const channelSorts: ReadonlyArray<SortSpec<ChannelRow>> = [
  {
    id: "name",
    label: t("channels.sort.name"),
    compare: (a, b) => channelTitleOfEntry(a.entry).localeCompare(channelTitleOfEntry(b.entry)),
  },
  {
    id: "connectedAt",
    label: t("channels.sort.connectedAt"),
    compare: (a, b) => {
      const aMs = a.entry.connectedAt === null ? 0 : DateTime.toEpochMillis(a.entry.connectedAt);
      const bMs = b.entry.connectedAt === null ? 0 : DateTime.toEpochMillis(b.entry.connectedAt);
      return aMs - bMs;
    },
  },
  {
    id: "platform",
    label: t("channels.sort.platform"),
    compare: (a, b) =>
      platformMeta[a.entry.platform].label.localeCompare(platformMeta[b.entry.platform].label) ||
      channelTitleOfEntry(a.entry).localeCompare(channelTitleOfEntry(b.entry)),
  },
];

const formatChannelDomainError = (failure: unknown): string => {
  if (typeof failure !== "object" || failure === null || !("_tag" in failure)) {
    return t("channels.error.action");
  }
  if (extractDenialTagFromFailure(failure) === "SecondStepRequired") {
    return t("connect.error.secondStep");
  }
  const tagged = failure as {
    readonly _tag: unknown;
    readonly rejection?: { readonly _tag?: unknown } | undefined;
  };
  if (tagged._tag === "Denied") {
    return t("channels.error.permission");
  }
  if (tagged._tag === "Rejected") {
    switch (tagged.rejection?._tag) {
      case "MissingPermission":
        return t("channels.error.permission");
      case "AccountNotFound":
        return t("channels.inspector.disconnected");
      default:
        return t("channels.error.action");
    }
  }
  return t("channels.error.action");
};

const InvalidateRosterCommand = Command.make("peal/channels/InvalidateRoster", {}, () =>
  SocialAccountsUI.Roster.invalidate(),
);

const ReconnectTargetSchema = Schema.Struct({
  accountId: SocialAccountId,
  platform: Platform,
  label: Schema.String,
  login: Schema.NullOr(Login),
});
type ReconnectTarget = typeof ReconnectTargetSchema.Type;

const ConnectDialogProps = Schema.Struct({
  open: Schema.Boolean,
  openSeq: Schema.Finite,
  workspaceId: WorkspaceId,
  workspaceSlug: Schema.String,
  reconnectTarget: Schema.NullOr(ReconnectTargetSchema),
});

const ConnectDialogErrorFieldSchema = Schema.Literals(["server", "secret", "choose", "general"]);

const ConnectDialogModel = Schema.Struct({
  loadingPlatforms: Schema.Boolean,
  platformsLoaded: Schema.Boolean,
  platforms: Schema.Array(ConnectablePlatformSchema),
  search: Schema.String,
  selectedPlatform: Schema.NullOr(Platform),
  selectedLogin: Schema.NullOr(Login),
  server: Schema.String,
  identifier: Schema.String,
  secret: Schema.Redacted(Schema.String),
  submitting: Schema.Boolean,
  chooseSelection: Schema.NullOr(Schema.Redacted(Schema.String)),
  chooseOptions: Schema.Array(ConnectChoiceOptionSchema),
  pickedIds: Schema.Array(Schema.String),
  error: Schema.NullOr(Schema.String),
  errorField: Schema.NullOr(ConnectDialogErrorFieldSchema),
});

const ConnectDialogMsg = UiSchema.TaggedEnum({
  Closed: {},
  OpenedTrigger: {},
  PlatformsLoaded: { openSeq: Schema.Finite, result: ListConnectableResultSchema },
  SearchChanged: { value: Schema.String },
  PickedPlatform: { platform: Platform },
  ClearedPlatform: {},
  PickedLogin: { login: Login },
  ServerChanged: { value: Schema.String },
  IdentifierChanged: { value: Schema.String },
  SecretChanged: { value: Schema.Redacted(Schema.String) },
  SubmittedConnect: {},
  StartOAuthSettled: { result: StartOAuthResultSchema },
  ConnectEndSettled: { result: ConnectEndResultSchema },
  ToggledChoice: { platformAccountId: Schema.String },
  SubmittedChoice: {},
});

const ConnectDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  ConnectedChannels: { count: Schema.Finite },
  DomainDenied: { tag: DenialTagSchema },
});

const ConnectOpenObserverEvents = UiSchema.TaggedEnum({
  Opened: {},
});

/** Headless keyed trigger that loads connectable platforms on each fresh dialog open. */
const ConnectOpenObserver = Html.component({
  name: "ConnectOpenObserver",
  restore: false,
  model: Schema.Null,
  message: Schema.Never,
  events: ConnectOpenObserverEvents,
}).make({
  init: ($) => $.set(null).emit(ConnectOpenObserverEvents.Opened()),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const preferredLoginFor = (
  spec: ConnectablePlatform | undefined,
  reconnectLogin: Login | null | undefined,
): Login | null => {
  if (spec === undefined) {
    return null;
  }
  if (
    reconnectLogin !== null &&
    reconnectLogin !== undefined &&
    spec.logins.includes(reconnectLogin)
  ) {
    return reconnectLogin;
  }
  return spec.logins[0] ?? null;
};

const emptyConnectDialogState = (
  platforms: ReadonlyArray<ConnectablePlatform>,
  platformsLoaded: boolean,
  reconnectTarget: ReconnectTarget | null,
) => {
  const preselected = reconnectTarget?.platform ?? null;
  const spec =
    preselected === null ? undefined : platforms.find((item) => item.platform === preselected);
  return {
    loadingPlatforms: false,
    platformsLoaded,
    platforms: [...platforms],
    search: "",
    selectedPlatform: preselected,
    selectedLogin: preferredLoginFor(spec, reconnectTarget?.login),
    server: "",
    identifier: "",
    secret: Redacted.make(""),
    submitting: false,
    chooseSelection: null,
    chooseOptions: [],
    pickedIds: [],
    error: null,
    errorField: null,
  };
};

const ConnectChannelDialog = Html.component({
  name: "ConnectChannelDialog",
  restore: false,
  props: ConnectDialogProps,
  model: ConnectDialogModel,
  message: ConnectDialogMsg,
  events: ConnectDialogEvents,
}).make({
  init: ({ props }) => emptyConnectDialogState([], false, props.reconnectTarget),
  update: {
    Closed: ($) =>
      $.set(emptyConnectDialogState($.model.platforms, $.model.platformsLoaded, null)).emit(
        ConnectDialogEvents.RequestedClose(),
      ),
    OpenedTrigger: ($) => {
      const reset = emptyConnectDialogState(
        $.model.platforms,
        $.model.platformsLoaded,
        $.props.reconnectTarget,
      );
      if ($.model.platformsLoaded) {
        return $.set(reset);
      }
      const openSeq = $.props.openSeq;
      return $.set({ ...reset, loadingPlatforms: true }).run(
        ListConnectablePlatformsCommand.make({}).pipe(
          Command.map((result) => ConnectDialogMsg.PlatformsLoaded({ openSeq, result })),
        ),
      );
    },
    PlatformsLoaded: ($, { openSeq, result }) => {
      if (openSeq !== $.props.openSeq) {
        return $.model;
      }
      if (result._tag === "Error") {
        return $.evolve({
          loadingPlatforms: false,
          error: result.message,
          errorField: "general",
        });
      }
      const platforms = [...result.platforms];
      const currentPlatform = $.model.selectedPlatform ?? $.props.reconnectTarget?.platform ?? null;
      const spec =
        currentPlatform === null
          ? undefined
          : platforms.find((item) => item.platform === currentPlatform);
      return $.evolve({
        loadingPlatforms: false,
        platformsLoaded: true,
        platforms,
        selectedPlatform: currentPlatform,
        selectedLogin:
          $.model.selectedLogin ?? preferredLoginFor(spec, $.props.reconnectTarget?.login),
        error: null,
        errorField: null,
      });
    },
    SearchChanged: ($, { value }) => $.evolve({ search: value }),
    PickedPlatform: ($, { platform }) => {
      if ($.props.reconnectTarget !== null) {
        return $.model;
      }
      const spec = $.model.platforms.find((item) => item.platform === platform);
      return $.evolve({
        selectedPlatform: platform,
        selectedLogin: spec?.logins[0] ?? null,
        server: "",
        identifier: "",
        secret: Redacted.make(""),
        chooseSelection: null,
        chooseOptions: [],
        pickedIds: [],
        error: null,
        errorField: null,
      });
    },
    ClearedPlatform: ($) =>
      $.props.reconnectTarget !== null
        ? $.model
        : $.evolve({
            selectedPlatform: null,
            selectedLogin: null,
            server: "",
            identifier: "",
            secret: Redacted.make(""),
            chooseSelection: null,
            chooseOptions: [],
            pickedIds: [],
            error: null,
            errorField: null,
          }),
    PickedLogin: ($, { login }) =>
      $.evolve({ selectedLogin: login, error: null, errorField: null }),
    ServerChanged: ($, { value }) => $.evolve({ server: value, error: null, errorField: null }),
    IdentifierChanged: ($, { value }) =>
      $.evolve({ identifier: value, error: null, errorField: null }),
    SecretChanged: ($, { value }) => $.evolve({ secret: value, error: null, errorField: null }),
    SubmittedConnect: ($) => {
      if ($.model.submitting || $.model.selectedPlatform === null) {
        return $.model;
      }
      const spec = $.model.platforms.find((item) => item.platform === $.model.selectedPlatform);
      if (spec === undefined) {
        return $.evolve({ error: t("connect.error.notConnectable"), errorField: "general" });
      }
      const serverTrimmed = $.model.server.trim();
      if (spec.server && serverTrimmed === "") {
        return $.evolve({ error: t("connect.dialog.serverMissing"), errorField: "server" });
      }
      const socialAccountId = $.props.reconnectTarget?.accountId ?? null;
      if (spec.signIn === "page") {
        return $.evolve({ submitting: true, error: null, errorField: null }).run(
          StartOAuthConnectCommand.make({
            workspaceId: $.props.workspaceId,
            workspaceSlug: $.props.workspaceSlug,
            platform: spec.platform,
            server: serverTrimmed === "" ? null : serverTrimmed,
            socialAccountId,
            login: $.model.selectedLogin,
          }).pipe(Command.map((result) => ConnectDialogMsg.StartOAuthSettled({ result }))),
        );
      }
      const secretTrimmed = Redacted.value($.model.secret).trim();
      if (secretTrimmed === "") {
        return $.evolve({ error: t("connect.dialog.secretMissing"), errorField: "secret" });
      }
      const identifierTrimmed = $.model.identifier.trim();
      return $.evolve({ submitting: true, error: null, errorField: null }).run(
        ConnectSecretAccountCommand.make({
          workspaceId: $.props.workspaceId,
          platform: spec.platform,
          identifier: identifierTrimmed === "" ? null : identifierTrimmed,
          server: serverTrimmed === "" ? null : serverTrimmed,
          secret: Redacted.make(secretTrimmed),
          socialAccountId,
          login: $.model.selectedLogin,
        }).pipe(Command.map((result) => ConnectDialogMsg.ConnectEndSettled({ result }))),
      );
    },
    StartOAuthSettled: ($, { result }) => {
      if (result._tag === "Redirected") {
        // Reset submitting so Cancel/Escape and browser BFCache back-navigation never wedge open.
        return $.evolve({ submitting: false, error: null, errorField: null });
      }
      const next = $.evolve({
        submitting: false,
        error: result.message,
        errorField: "general",
      });
      return result.denial === null
        ? next
        : next.emit(ConnectDialogEvents.DomainDenied({ tag: result.denial }));
    },
    ConnectEndSettled: ($, { result }) => {
      if (result._tag === "Connected") {
        return $.set(emptyConnectDialogState($.model.platforms, $.model.platformsLoaded, null))
          .emit(ConnectDialogEvents.ConnectedChannels({ count: result.socialAccountIds.length }))
          .emit(ConnectDialogEvents.RequestedClose());
      }
      if (result._tag === "Choose") {
        return $.evolve({
          submitting: false,
          secret: Redacted.make(""),
          chooseSelection: result.selection,
          chooseOptions: [...result.options],
          pickedIds: result.options.map((opt) => opt.platformAccountId),
          error: null,
          errorField: null,
        });
      }
      const next = $.evolve({
        submitting: false,
        error: result.message,
        errorField: "general",
      });
      return result.denial === null
        ? next
        : next.emit(ConnectDialogEvents.DomainDenied({ tag: result.denial }));
    },
    ToggledChoice: ($, { platformAccountId }) => {
      if ($.model.submitting) {
        return $.model;
      }
      const exists = $.model.pickedIds.includes(platformAccountId);
      return $.evolve({
        pickedIds: exists
          ? $.model.pickedIds.filter((id) => id !== platformAccountId)
          : [...$.model.pickedIds, platformAccountId],
        error: null,
        errorField: null,
      });
    },
    SubmittedChoice: ($) => {
      if (
        $.model.submitting ||
        $.model.selectedPlatform === null ||
        $.model.chooseSelection === null
      ) {
        return $.model;
      }
      if ($.model.pickedIds.length === 0) {
        return $.evolve({ error: t("connect.dialog.chooseMissing"), errorField: "choose" });
      }
      return $.evolve({ submitting: true, error: null, errorField: null }).run(
        ChooseConnectAccountsCommand.make({
          workspaceId: $.props.workspaceId,
          platform: $.model.selectedPlatform,
          selection: $.model.chooseSelection,
          picked: [...$.model.pickedIds],
        }).pipe(Command.map((result) => ConnectDialogMsg.ConnectEndSettled({ result }))),
      );
    },
  },
  view: (h, model) => {
    const reconnect = h.props.reconnectTarget;
    const selectedSpec =
      model.selectedPlatform === null
        ? null
        : (model.platforms.find((item) => item.platform === model.selectedPlatform) ?? null);
    const searchNorm = model.search.trim().toLowerCase();
    const filteredPlatforms =
      searchNorm === ""
        ? model.platforms
        : model.platforms.filter(
            (item) =>
              platformMeta[item.platform].label.toLowerCase().includes(searchNorm) ||
              item.platform.toLowerCase().includes(searchNorm),
          );
    const serverInvalid =
      model.error !== null && (model.errorField === "server" || model.errorField === "general");
    const secretInvalid =
      model.error !== null && (model.errorField === "secret" || model.errorField === "general");
    const chooseInvalid =
      model.error !== null && (model.errorField === "choose" || model.errorField === "general");

    const alertRegion = h.div
      .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
      .class(model.error === null ? "sr-only" : undefined)
      .children(
        model.error === null
          ? undefined
          : h.div
              .id("connect-channel-error")
              .attrs({ role: "alert" })
              .class(
                "rounded-control bg-danger-soft px-3 py-2 text-xs break-words text-danger-text",
              )
              .children(model.error),
      );

    return Dialog(h, {
      key: `connect-channel-dialog-${h.props.openSeq}`,
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => (model.submitting ? undefined : ConnectDialogMsg.Closed()),
        Settled: () => undefined,
      },
      view: (dialog) =>
        dialog.portal(h.div)?.children(
          h.props.open
            ? ConnectOpenObserver(h, {
                key: `connect-open-${h.props.openSeq}`,
                onEmit: {
                  Opened: () => ConnectDialogMsg.OpenedTrigger(),
                },
              })
            : undefined,
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog).children(
              h.div.class("flex items-start justify-between gap-2").children(
                h.div
                  .class("min-w-0 flex-1")
                  .children(
                    DialogTitle(h, dialog, { class: "break-words" }).children(
                      reconnect !== null
                        ? t("connect.dialog.reconnectTitle", { channel: reconnect.label })
                        : t("connect.dialog.title"),
                    ),
                    DialogDescription(h, dialog).children(
                      reconnect !== null
                        ? t("connect.dialog.reconnectDescription")
                        : t("connect.dialog.description"),
                    ),
                  ),
                Button(h, {
                  variant: "pill-ghost",
                  size: "icon-xs",
                  props: { disabled: model.submitting },
                  onPress: ConnectDialogMsg.Closed(),
                })
                  .attr("aria-label", t("common.close"))
                  .children(icon(h, X, { class: "size-3.5" })),
              ),
              model.loadingPlatforms
                ? h.div
                    .attrs({ role: "status", "aria-live": "polite" })
                    .class("py-8 text-center text-xs text-ink-tertiary")
                    .children(t("connect.dialog.loading"))
                : model.chooseSelection !== null
                  ? h.form
                      .attrs({ novalidate: "" })
                      .class("mt-4 flex flex-col gap-3")
                      .on("submit", ConnectDialogMsg.SubmittedChoice(), { preventDefault: true })
                      .children(
                        h.div.children(
                          h.h3
                            .class("m-0 text-xs font-medium text-ink-primary")
                            .children(t("connect.dialog.chooseHeading")),
                          h.p
                            .class("mt-0.5 text-xs text-ink-tertiary")
                            .children(t("connect.dialog.chooseDescription")),
                        ),
                        renderChooseAccountsList(h, {
                          options: model.chooseOptions,
                          pickedIds: model.pickedIds,
                          disabled: model.submitting,
                          errorId: chooseInvalid ? "connect-channel-error" : undefined,
                          maxHeightClass: "max-h-[36dvh]",
                          onToggle: (platformAccountId) =>
                            ConnectDialogMsg.ToggledChoice({ platformAccountId }),
                        }),
                        alertRegion,
                        DialogFooter(h).children(
                          Button(h, {
                            variant: "secondary",
                            size: "sm",
                            props: { disabled: model.submitting },
                            onPress: ConnectDialogMsg.Closed(),
                          }).children(t("common.cancel")),
                          Button(h, {
                            variant: "default",
                            size: "sm",
                            loading: model.submitting,
                            props: { type: "submit" },
                          }).children(t("connect.dialog.chooseConfirm")),
                        ),
                      )
                  : selectedSpec !== null
                    ? h.form
                        .attrs({ novalidate: "" })
                        .class("mt-4 flex flex-col gap-3.5")
                        .on("submit", ConnectDialogMsg.SubmittedConnect(), {
                          preventDefault: true,
                        })
                        .children(
                          h.div.class("flex items-center justify-between gap-2").children(
                            h.div
                              .class("flex items-center gap-2")
                              .children(
                                BadgeDot(h, platformMeta[selectedSpec.platform].color),
                                h.span
                                  .class("text-[13px] font-medium text-ink-primary")
                                  .children(platformMeta[selectedSpec.platform].label),
                                Badge(h, { variant: "subtle" }).children(
                                  selectedSpec.signIn === "page"
                                    ? t("connect.dialog.methodOAuth")
                                    : t("connect.dialog.methodSecret"),
                                ),
                              ),
                            reconnect === null
                              ? Button(h, {
                                  variant: "ghost",
                                  size: "sm",
                                  props: { disabled: model.submitting },
                                  onPress: ConnectDialogMsg.ClearedPlatform(),
                                }).children(
                                  icon(h, ArrowLeft, { class: "size-3" }),
                                  t("connect.dialog.back"),
                                )
                              : undefined,
                          ),
                          selectedSpec.logins.length > 1
                            ? h.div.class("flex flex-col gap-1.5").children(
                                h.span
                                  .id("connect-login-label")
                                  .class("text-xs font-medium text-ink-secondary")
                                  .children(t("connect.dialog.loginLabel")),
                                h.div
                                  .attrs({
                                    role: "group",
                                    "aria-labelledby": "connect-login-label",
                                  })
                                  .class("flex flex-wrap gap-1.5")
                                  .children(
                                    ...selectedSpec.logins.map((login) => {
                                      const active = model.selectedLogin === login;
                                      return h.button
                                        .key(`login-${login}`)
                                        .attrs({
                                          type: "button",
                                          "aria-pressed": active ? "true" : "false",
                                          disabled: model.submitting ? "" : undefined,
                                        })
                                        .class(
                                          cn(
                                            "inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-xs font-medium " +
                                              "transition-[background-color,box-shadow,color] duration-120 " +
                                              "disabled:cursor-not-allowed disabled:opacity-50",
                                            active
                                              ? "bg-surface-tab-active text-ink-primary shadow-pill-ring-active"
                                              : "bg-surface-control text-ink-secondary shadow-pill-ring hover:bg-surface-active hover:text-ink-primary",
                                          ),
                                        )
                                        .on("click", ConnectDialogMsg.PickedLogin({ login }))
                                        .children(loginDisplayLabel(login));
                                    }),
                                  ),
                              )
                            : undefined,
                          selectedSpec.server
                            ? h.div.class("flex flex-col gap-1").children(
                                h.label
                                  .attrs({ for: "connect-server" })
                                  .class("text-xs font-medium text-ink-secondary")
                                  .children(t("connect.dialog.serverLabel")),
                                dialog.initialFocus(
                                  Input(h, {
                                    element: h.input.attrs({
                                      id: "connect-server",
                                      type: "text",
                                      required: "",
                                      "aria-required": "true",
                                      placeholder: t("connect.dialog.serverPlaceholder"),
                                      "aria-invalid": serverInvalid ? "true" : undefined,
                                      "aria-describedby": serverInvalid
                                        ? "connect-channel-error"
                                        : undefined,
                                    }),
                                    props: {
                                      value: model.server,
                                      disabled: model.submitting,
                                    },
                                    onUpdate: ({ value }) =>
                                      ConnectDialogMsg.ServerChanged({ value }),
                                  }),
                                ),
                              )
                            : undefined,
                          selectedSpec.signIn === "secret"
                            ? h.div.class("flex flex-col gap-3").children(
                                h.div.class("flex flex-col gap-1").children(
                                  h.label
                                    .attrs({ for: "connect-identifier" })
                                    .class("text-xs font-medium text-ink-secondary")
                                    .children(t("connect.dialog.identifierLabel")),
                                  (() => {
                                    const identifierInput = Input(h, {
                                      element: h.input.attrs({
                                        id: "connect-identifier",
                                        type: "text",
                                        placeholder: t("connect.dialog.identifierPlaceholder"),
                                      }),
                                      props: {
                                        value: model.identifier,
                                        disabled: model.submitting,
                                      },
                                      onUpdate: ({ value }) =>
                                        ConnectDialogMsg.IdentifierChanged({ value }),
                                    });
                                    return selectedSpec.server
                                      ? identifierInput
                                      : dialog.initialFocus(identifierInput);
                                  })(),
                                ),
                                h.div.class("flex flex-col gap-1").children(
                                  h.label
                                    .attrs({ for: "connect-secret" })
                                    .class("text-xs font-medium text-ink-secondary")
                                    .children(t("connect.dialog.secretLabel")),
                                  Input(h, {
                                    element: h.input.attrs({
                                      id: "connect-secret",
                                      type: "password",
                                      required: "",
                                      "aria-required": "true",
                                      autocomplete: "off",
                                      placeholder: t("connect.dialog.secretPlaceholder"),
                                      "aria-invalid": secretInvalid ? "true" : undefined,
                                      "aria-describedby": secretInvalid
                                        ? "connect-channel-error"
                                        : undefined,
                                    }),
                                    props: {
                                      value: Redacted.value(model.secret),
                                      disabled: model.submitting,
                                    },
                                    onUpdate: ({ value }) =>
                                      ConnectDialogMsg.SecretChanged({
                                        value: Redacted.make(value),
                                      }),
                                  }),
                                ),
                              )
                            : undefined,
                          alertRegion,
                          DialogFooter(h).children(
                            Button(h, {
                              variant: "secondary",
                              size: "sm",
                              props: { disabled: model.submitting },
                              onPress: ConnectDialogMsg.Closed(),
                            }).children(t("common.cancel")),
                            Button(h, {
                              variant: "default",
                              size: "sm",
                              loading: model.submitting,
                              props: { type: "submit" },
                            }).children(
                              selectedSpec.signIn === "page"
                                ? icon(h, ExternalLink, { class: "size-3.5" })
                                : icon(h, KeyRound, { class: "size-3.5" }),
                              selectedSpec.signIn === "page"
                                ? t("connect.dialog.continueOAuth", {
                                    platform: platformMeta[selectedSpec.platform].label,
                                  })
                                : t("connect.dialog.connectSecret", {
                                    platform: platformMeta[selectedSpec.platform].label,
                                  }),
                            ),
                          ),
                        )
                    : reconnect !== null
                      ? h.div.class("mt-4 flex flex-col gap-3").children(
                          h.div
                            .id("connect-channel-error")
                            .attrs({ role: "alert" })
                            .class(
                              "rounded-control bg-danger-soft px-3 py-2 text-xs break-words text-danger-text",
                            )
                            .children(model.error ?? t("connect.error.notConnectable")),
                          DialogFooter(h).children(
                            dialog.initialFocus(
                              Button(h, {
                                variant: "secondary",
                                size: "sm",
                                onPress: ConnectDialogMsg.Closed(),
                              }).children(t("common.close")),
                            ),
                          ),
                        )
                      : h.div.class("mt-4 flex flex-col gap-3").children(
                          dialog.initialFocus(
                            Input(h, {
                              element: h.input.attrs({
                                id: "connect-platform-search",
                                type: "text",
                                "aria-label": t("connect.dialog.searchPlaceholder"),
                                placeholder: t("connect.dialog.searchPlaceholder"),
                              }),
                              props: { value: model.search },
                              onUpdate: ({ value }) => ConnectDialogMsg.SearchChanged({ value }),
                            }),
                          ),
                          alertRegion,
                          filteredPlatforms.length === 0
                            ? h.p
                                .class("m-0 py-6 text-center text-xs text-ink-tertiary")
                                .children(t("connect.dialog.empty"))
                            : h.div
                                .class(
                                  "grid max-h-[42dvh] grid-cols-1 gap-1.5 overflow-y-auto tablet:grid-cols-2",
                                )
                                .children(
                                  ...filteredPlatforms.map((item) => {
                                    const meta = platformMeta[item.platform];
                                    return h.button
                                      .key(`pick-${item.platform}`)
                                      .attrs({ type: "button" })
                                      .class(
                                        "flex cursor-pointer items-center justify-between gap-2 rounded-control " +
                                          "border-[0.5px] border-hairline bg-surface-subtle px-3 py-2 text-left " +
                                          "transition-[background-color,border-color] duration-120 " +
                                          "hover:border-control hover:bg-surface-active/70",
                                      )
                                      .on(
                                        "click",
                                        ConnectDialogMsg.PickedPlatform({
                                          platform: item.platform,
                                        }),
                                      )
                                      .children(
                                        h.span
                                          .class("flex min-w-0 items-center gap-2")
                                          .children(
                                            BadgeDot(h, meta.color),
                                            h.span
                                              .class(
                                                "truncate text-[13px] font-medium text-ink-primary",
                                              )
                                              .children(meta.label),
                                          ),
                                        Badge(h, { variant: "neutral" }).children(
                                          item.signIn === "page"
                                            ? t("connect.dialog.methodOAuth")
                                            : t("connect.dialog.methodSecret"),
                                        ),
                                      );
                                  }),
                                ),
                        ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});

const ChannelInspectorActionSchema = Schema.Literals(["rename", "disable", "enable", "disconnect"]);

const PendingChannelActionSchema = Schema.Struct({
  accountId: SocialAccountId,
  action: ChannelInspectorActionSchema,
  seq: Schema.Finite,
});

const ChannelInspectorProps = Schema.Struct({
  accountId: SocialAccountId,
  initialLabel: Schema.String,
  pendingAction: Schema.NullOr(ChannelInspectorActionSchema),
});

const ChannelInspectorModel = Schema.Struct({
  labelDraft: Schema.String,
  labelDirty: Schema.Boolean,
  labelError: Schema.NullOr(Schema.String),
  confirmingDisconnect: Schema.Boolean,
});

const ChannelInspectorMsg = UiSchema.TaggedEnum({
  LabelChanged: { value: Schema.String },
  SavedLabel: {},
  ClearedLabel: {},
  ClickedReconnect: { platform: Platform, label: Schema.String, login: Schema.NullOr(Login) },
  ClickedDisable: {},
  ClickedEnable: {},
  ArmedDisconnect: {},
  CancelledDisconnect: {},
  ConfirmedDisconnect: {},
  DetailsDenied: { tag: DenialTagSchema },
});

const ChannelInspectorEvents = UiSchema.TaggedEnum({
  RequestedRename: { accountId: SocialAccountId, label: Schema.NullOr(Label) },
  RequestedDisable: { accountId: SocialAccountId },
  RequestedEnable: { accountId: SocialAccountId },
  RequestedDisconnect: { accountId: SocialAccountId },
  RequestedReconnect: {
    accountId: SocialAccountId,
    platform: Platform,
    label: Schema.String,
    login: Schema.NullOr(Login),
  },
  DomainDenied: { tag: DenialTagSchema },
});

/**
 * Live channel details panel layering streaming `SocialAccountsUI.Details`
 * over frame-0 `ChannelPreviewProvider` metadata with inline label renaming,
 * reconnect handoff, optimistic disable/enable, and two-step disconnect.
 *
 * Mutations are emitted to the parent `ChannelsScreen` so optimistic list/tab
 * transitions that remount or close the inspector never interrupt in-flight RPCs.
 */
const ChannelInspectorPanel = Html.component({
  name: "ChannelInspectorPanel",
  restore: false,
  props: ChannelInspectorProps,
  model: ChannelInspectorModel,
  message: ChannelInspectorMsg,
  events: ChannelInspectorEvents,
  reads: {
    preview: { owner: ChannelPreviewProvider, optional: true },
  },
  queries: {
    details: {
      query: SocialAccountsUI.Details,
      args: ({ props }) => ({ key: props.accountId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : ChannelInspectorMsg.DetailsDenied({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({
    labelDraft: props.initialLabel,
    labelDirty: false,
    labelError: null,
    confirmingDisconnect: false,
  }),
  update: {
    LabelChanged: ($, { value }) =>
      $.evolve({ labelDraft: value, labelDirty: true, labelError: null }),
    SavedLabel: ($) => {
      if ($.props.pendingAction !== null) {
        return $.model;
      }
      const trimmed = $.model.labelDraft.trim();
      if (trimmed === "") {
        return $.evolve({ labelDraft: "", labelDirty: false, labelError: null }).emit(
          ChannelInspectorEvents.RequestedRename({
            accountId: $.props.accountId,
            label: null,
          }),
        );
      }
      const decoded = Schema.decodeOption(Label)(trimmed);
      if (Option.isNone(decoded)) {
        return $.evolve({ labelError: t("channels.inspector.labelInvalid") });
      }
      return $.evolve({
        labelDraft: decoded.value,
        labelDirty: false,
        labelError: null,
      }).emit(
        ChannelInspectorEvents.RequestedRename({
          accountId: $.props.accountId,
          label: decoded.value,
        }),
      );
    },
    ClearedLabel: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.evolve({ labelDraft: "", labelDirty: false, labelError: null }).emit(
            ChannelInspectorEvents.RequestedRename({
              accountId: $.props.accountId,
              label: null,
            }),
          ),
    ClickedReconnect: ($, { platform, label, login }) =>
      $.emit(
        ChannelInspectorEvents.RequestedReconnect({
          accountId: $.props.accountId,
          platform,
          label,
          login,
        }),
      ),
    ClickedDisable: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.evolve({ confirmingDisconnect: false }).emit(
            ChannelInspectorEvents.RequestedDisable({ accountId: $.props.accountId }),
          ),
    ClickedEnable: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.evolve({ confirmingDisconnect: false }).emit(
            ChannelInspectorEvents.RequestedEnable({ accountId: $.props.accountId }),
          ),
    ArmedDisconnect: ($) => $.evolve({ confirmingDisconnect: true }),
    CancelledDisconnect: ($) => $.evolve({ confirmingDisconnect: false }),
    ConfirmedDisconnect: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.evolve({ confirmingDisconnect: false }).emit(
            ChannelInspectorEvents.RequestedDisconnect({ accountId: $.props.accountId }),
          ),
    DetailsDenied: ($, { tag }) => $.emit(ChannelInspectorEvents.DomainDenied({ tag })),
  },
  view: (h, model) => {
    const preview =
      h.reads.preview !== undefined && h.reads.preview?.accountId === h.props.accountId
        ? h.reads.preview.entry
        : null;
    const detailsRes = h.queries.details;
    const detailsSnapshot = Option.getOrUndefined(AsyncResult.value(detailsRes));
    const detailState: DetailsState | undefined =
      detailsSnapshot === undefined ? undefined : Option.getOrUndefined(detailsSnapshot.state);

    // Check authoritative `AccountNotFound` rejection FIRST so stale cached `Present`
    // snapshots never mask a channel disconnected on another device/tab.
    const detailsGone =
      (AsyncResult.isFailure(detailsRes) &&
        isRejectionQueryCause(detailsRes.cause, "AccountNotFound")) ||
      (detailsSnapshot !== undefined &&
        (Option.isNone(detailsSnapshot.state) || detailsSnapshot.state.value._tag !== "Present"));

    if (detailsGone) {
      return h.p
        .class("m-0 py-8 text-center text-xs text-ink-tertiary")
        .children(t("channels.inspector.disconnected"));
    }

    const present =
      detailState !== undefined && detailState._tag === "Present" ? detailState : null;
    const detailsFailedWithoutState =
      AsyncResult.isFailure(detailsRes) && detailState === undefined;

    const status = present?.status ?? preview?.status ?? null;
    const isPendingAccount = status === "pending";
    const platform = present?.platform ?? preview?.platform ?? null;
    const currentLogin = present?.login ?? preview?.login ?? null;
    const handle = present?.handle ?? preview?.handle ?? "";
    const reconnectNeeded = present?.reconnectNeeded ?? preview?.reconnectNeeded ?? false;
    const reconnectReason = present?.reconnectReason ?? null;
    const connectedAt = present?.connectedAt ?? preview?.connectedAt ?? null;
    const tokenExpiresAt = present?.tokenExpiresAt ?? preview?.tokenExpiresAt ?? null;
    const tokenRenews = present?.tokenRenews ?? preview?.tokenRenews ?? false;
    const scopes = present?.scopes ?? [];
    const currentLabel = present !== null ? (present.label ?? "") : (preview?.label ?? "");
    const displayedLabelDraft = model.labelDirty ? model.labelDraft : currentLabel;
    const anyPending = h.props.pendingAction !== null;

    const tokenText = tokenRenews
      ? t("channels.inspector.tokenAutoRenews")
      : tokenExpiresAt !== null
        ? t("channels.inspector.tokenExpires", {
            date: formatDateTime(DateTime.toEpochMillis(tokenExpiresAt)),
          })
        : t("channels.inspector.tokenValid");

    const titleForReconnect =
      present !== null
        ? channelTitleOfEntry({
            platform: present.platform,
            login: present.login,
            handle: present.handle,
            displayName: present.displayName,
            avatarUrl: present.avatarUrl,
            label: present.label,
            status: present.status,
            reconnectNeeded: present.reconnectNeeded,
            tokenExpiresAt: present.tokenExpiresAt,
            tokenRenews: present.tokenRenews,
            connectedAt: present.connectedAt,
          })
        : preview !== null
          ? channelTitleOfEntry(preview)
          : formatHandle(handle);

    return h.div.class("flex flex-col gap-4 text-[13px]").children(
      // Status + loading indicator
      h.div
        .class("flex flex-wrap items-center gap-1.5")
        .children(
          status === null
            ? undefined
            : Badge(h, { variant: statusMeta[status].badgeVariant }).children(
                BadgeDot(h, statusMeta[status].color),
                statusMeta[status].label,
              ),
          detailsRes.waiting
            ? h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("text-[11px] text-ink-tertiary")
                .children(t("common.loading"))
            : undefined,
        ),
      reconnectNeeded
        ? h.div
            .attrs({ role: "status" })
            .class(
              "flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-xs text-warning-text",
            )
            .children(
              icon(h, AlertTriangle, { class: "mt-0.5 size-3.5 shrink-0" }),
              h.span
                .class("min-w-0 break-words")
                .children(
                  reconnectReason === "tokenExpired"
                    ? t("channels.inspector.reconnectReason.tokenExpired")
                    : reconnectReason === "tokenRejected"
                      ? t("channels.inspector.reconnectReason.tokenRejected")
                      : t("channels.inspector.reconnectReason.unknown"),
                ),
            )
        : undefined,
      detailsFailedWithoutState
        ? h.p
            .attrs({ role: "alert" })
            .class("m-0 text-xs text-danger-text")
            .children(t("channels.error.loadDetails"))
        : undefined,
      // Inline workspace label editor (hidden while initial connection is still pending)
      !isPendingAccount
        ? h.form
            .attrs({ novalidate: "" })
            .class("flex flex-col gap-2")
            .on("submit", ChannelInspectorMsg.SavedLabel(), { preventDefault: true })
            .children(
              h.label
                .attrs({ for: "channel-label-input" })
                .class("text-xs font-medium text-ink-tertiary")
                .children(t("channels.inspector.labelHeading")),
              Input(h, {
                element: h.input.attrs({
                  id: "channel-label-input",
                  type: "text",
                  placeholder: t("channels.inspector.labelPlaceholder"),
                  "aria-invalid": model.labelError !== null ? "true" : undefined,
                  "aria-describedby": model.labelError !== null ? "channel-label-error" : undefined,
                }),
                props: {
                  value: displayedLabelDraft,
                  disabled: anyPending,
                },
                onUpdate: ({ value }) => ChannelInspectorMsg.LabelChanged({ value }),
              }),
              h.div
                .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
                .class(model.labelError === null ? "sr-only" : undefined)
                .children(
                  model.labelError === null
                    ? undefined
                    : h.p
                        .id("channel-label-error")
                        .attrs({ role: "alert" })
                        .class("m-0 text-xs break-words text-danger-text")
                        .children(model.labelError),
                ),
              h.div.class("flex flex-wrap items-center gap-1.5").children(
                Button(h, {
                  variant: "secondary",
                  size: "sm",
                  loading: h.props.pendingAction === "rename",
                  props: {
                    type: "submit",
                    disabled: anyPending || displayedLabelDraft.trim() === currentLabel.trim(),
                  },
                }).children(t("channels.inspector.labelSave")),
                currentLabel !== ""
                  ? Button(h, {
                      variant: "ghost",
                      size: "sm",
                      props: { disabled: anyPending },
                      onPress: ChannelInspectorMsg.ClearedLabel(),
                    }).children(t("channels.inspector.labelClear"))
                  : undefined,
              ),
            )
        : undefined,
      !isPendingAccount ? Separator(h) : undefined,
      // Key-value metadata
      h.dl
        .class("m-0 grid grid-cols-[88px_minmax(0,1fr)] gap-y-2.5 text-xs")
        .children(
          platform === null
            ? undefined
            : h.dt.class("text-ink-tertiary").children(t("channels.inspector.platform")),
          platform === null
            ? undefined
            : h.dd
                .class("m-0 flex min-w-0 items-center gap-1.5 text-ink-primary")
                .children(
                  BadgeDot(h, platformMeta[platform].color),
                  h.span.class("truncate").children(platformMeta[platform].label),
                ),
          handle === ""
            ? undefined
            : h.dt.class("text-ink-tertiary").children(t("channels.inspector.handle")),
          handle === ""
            ? undefined
            : h.dd.class("m-0 min-w-0 break-words text-ink-primary").children(formatHandle(handle)),
          connectedAt === null
            ? undefined
            : h.dt.class("text-ink-tertiary").children(t("channels.inspector.connected")),
          connectedAt === null
            ? undefined
            : h.dd
                .class("m-0 min-w-0 text-ink-primary tabular-nums")
                .children(formatShortDate(DateTime.toEpochMillis(connectedAt))),
          h.dt.class("text-ink-tertiary").children(t("channels.inspector.token")),
          h.dd.class("m-0 min-w-0 break-words text-ink-primary").children(tokenText),
          scopes.length > 0
            ? h.dt.class("text-ink-tertiary").children(t("channels.inspector.scopes"))
            : undefined,
          scopes.length > 0
            ? h.dd
                .class("m-0 flex min-w-0 flex-wrap gap-1")
                .children(
                  ...scopes.map((scope) =>
                    Badge(h, { variant: "subtle", class: "max-w-full" })
                      .key(`scope-${scope}`)
                      .children(h.span.class("truncate").children(scope)),
                  ),
                )
            : undefined,
        ),
      !isPendingAccount ? Separator(h) : undefined,
      // Live mutation actions (unavailable while an account is still Pending)
      !isPendingAccount
        ? h.div.class("flex flex-col gap-2.5").children(
            h.div.class("flex flex-wrap items-center gap-1.5").children(
              platform !== null
                ? Button(h, {
                    variant: reconnectNeeded ? "default" : "secondary",
                    size: "sm",
                    props: { disabled: anyPending },
                    onPress: ChannelInspectorMsg.ClickedReconnect({
                      platform,
                      label: titleForReconnect,
                      login: currentLogin,
                    }),
                  }).children(
                    icon(h, RefreshCw, { class: "size-3.5" }),
                    t("channels.action.reconnect"),
                  )
                : undefined,
              status === "disabled"
                ? Button(h, {
                    variant: "secondary",
                    size: "sm",
                    loading: h.props.pendingAction === "enable",
                    props: { disabled: anyPending },
                    onPress: ChannelInspectorMsg.ClickedEnable(),
                  }).children(
                    icon(h, PlayCircle, { class: "size-3.5" }),
                    t("channels.action.enable"),
                  )
                : status === "active" || status === "reconnectNeeded"
                  ? Button(h, {
                      variant: "secondary",
                      size: "sm",
                      loading: h.props.pendingAction === "disable",
                      props: { disabled: anyPending },
                      onPress: ChannelInspectorMsg.ClickedDisable(),
                    }).children(
                      icon(h, PauseCircle, { class: "size-3.5" }),
                      t("channels.action.disable"),
                    )
                  : undefined,
              Button(h, {
                variant: "destructive",
                size: "sm",
                props: { disabled: anyPending || model.confirmingDisconnect },
                onPress: ChannelInspectorMsg.ArmedDisconnect(),
              }).children(icon(h, Trash2, { class: "size-3.5" }), t("channels.action.disconnect")),
            ),
            model.confirmingDisconnect
              ? h.div
                  .class(
                    "flex flex-col gap-2 rounded-control border-[0.5px] border-danger-soft bg-danger-soft/50 p-3",
                  )
                  .children(
                    h.p
                      .class("m-0 text-xs leading-relaxed text-danger-text")
                      .children(t("channels.inspector.disconnectHint")),
                    h.div.class("flex items-center gap-1.5").children(
                      Button(h, {
                        variant: "destructive",
                        size: "sm",
                        loading: h.props.pendingAction === "disconnect",
                        props: { disabled: anyPending },
                        onPress: ChannelInspectorMsg.ConfirmedDisconnect(),
                      }).children(t("channels.action.confirmDisconnect")),
                      Button(h, {
                        variant: "secondary",
                        size: "sm",
                        props: { disabled: anyPending },
                        onPress: ChannelInspectorMsg.CancelledDisconnect(),
                      }).children(t("common.cancel")),
                    ),
                  )
              : undefined,
          )
        : undefined,
    );
  },
});

const ChannelsUrlSyncProps = Schema.Struct({
  view: Schema.NullOr(Schema.String),
  filter: Schema.NullOr(Schema.String),
});

const ChannelsUrlSyncEvents = UiSchema.TaggedEnum({
  Changed: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
});

const ChannelsUrlSearchSync = Html.component({
  name: "ChannelsUrlSearchSync",
  restore: false,
  props: ChannelsUrlSyncProps,
  model: Schema.Null,
  message: Schema.Never,
  events: ChannelsUrlSyncEvents,
}).make({
  init: ($) =>
    $.set(null).emit(ChannelsUrlSyncEvents.Changed({ view: $.props.view, filter: $.props.filter })),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const ChannelsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const ChannelsScreenModel = Schema.Struct({
  favorite: Schema.Boolean,
  activeTab: Schema.String,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  inspectorOpen: Schema.Boolean,
  connectOpen: Schema.Boolean,
  connectSeq: Schema.Finite,
  reconnectTarget: Schema.NullOr(ReconnectTargetSchema),
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  scrollSeq: Schema.Finite,
  selectedIds: Schema.Array(Schema.String),
  pendingInspectorActions: Schema.Array(PendingChannelActionSchema),
  pendingActionSeq: Schema.Finite,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

type ChannelsScreenState = typeof ChannelsScreenModel.Type;

const ChannelsScreenMsg = UiSchema.TaggedEnum({
  ToggledFavorite: {},
  SelectedTab: { id: Schema.String },
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledInspector: {},
  ClosedInspector: {},
  OpenedConnect: { reconnectTarget: Schema.NullOr(ReconnectTargetSchema) },
  ClosedConnect: {},
  ConnectedChannels: { count: Schema.Finite },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
  ToggledGroup: { groupId: Schema.String },
  ActivatedRow: { id: Schema.String },
  ToggledSelectRow: { id: Schema.String },
  ClearedSelection: {},
  SteppedRow: { delta: Schema.Literals([-1, 1]) },
  ToggledActiveRowSelection: {},
  OpenedActiveRowInspector: {},
  PickedContextAction: { id: Schema.String, action: Schema.String },
  DisabledSelected: {},
  EnabledSelected: {},
  DisconnectedSelected: {},
  InspectorRequestedRename: { accountId: SocialAccountId, label: Schema.NullOr(Label) },
  InspectorRequestedDisable: { accountId: SocialAccountId },
  InspectorRequestedEnable: { accountId: SocialAccountId },
  InspectorRequestedDisconnect: { accountId: SocialAccountId },
  MutationSettled: {
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
    pending: Schema.NullOr(PendingChannelActionSchema),
  },
  DismissedError: {},
  DetectedDenial: { tag: DenialTagSchema },
  RosterRecovered: {},
  OpenedPalette: {},
});

const ChannelsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const filterChannelsByTab = (
  rows: ReadonlyArray<ChannelRow>,
  tab: string,
): ReadonlyArray<ChannelRow> => {
  switch (tab) {
    case "active":
      return rows.filter((row) => row.entry.status === "active");
    case "reconnect":
      return rows.filter(
        (row) => row.entry.status === "reconnectNeeded" || row.entry.reconnectNeeded,
      );
    case "disabled":
      return rows.filter((row) => row.entry.status === "disabled");
    default:
      return rows;
  }
};

const extractChannelRows = (
  rosterRes: AsyncResult.AsyncResult<
    { readonly state: Option.Option<{ readonly accounts: Readonly<Record<string, RosterEntry>> }> },
    unknown
  >,
): ReadonlyArray<ChannelRow> => {
  const snap = Option.getOrUndefined(AsyncResult.value(rosterRes));
  if (snap === undefined) {
    return [];
  }
  const accounts = Option.getOrElse(snap.state, () => ({ accounts: {} })).accounts;
  return Object.entries(accounts).map(([id, entry]) => ({
    accountId: SocialAccountId.make(id),
    entry,
  }));
};

const computeChannelsView = (model: ChannelsScreenState, rows: ReadonlyArray<ChannelRow>) => {
  const tabRows = filterChannelsByTab(rows, model.activeTab);
  const filteredRows = applyFilters(tabRows, model.rules, channelFacets);
  const groups = groupAndSortItems(filteredRows, {
    display: model.display,
    groups: channelGroups,
    sorts: channelSorts,
  });
  const flattened = flattenGroupedRows(
    groups,
    model.display.layout === "board" ? [] : model.collapsedGroups,
    (row) => row.accountId,
  );
  return { tabRows, filteredRows, groups, flattened };
};

type ChannelPreviewSync =
  | { readonly _tag: "None" }
  | { readonly _tag: "Clear" }
  | { readonly _tag: "Set"; readonly row: ChannelRow };

const withChannelPreviewSync = <M, Msg, Ev, R, L>(
  step: Component.Step<M, Msg, Ev, R, L>,
  action: ChannelPreviewSync,
) =>
  action._tag === "Clear"
    ? step.send(ChannelPreviewProvider, ChannelPreviewMessage.Cleared())
    : action._tag === "Set"
      ? step.send(ChannelPreviewProvider, ChannelPreviewMessage.SetPreview({ channel: action.row }))
      : step;

const reconcileChannelVisibility = (
  prevActiveId: string | null,
  next: ChannelsScreenState,
  rows: ReadonlyArray<ChannelRow>,
): {
  readonly state: ChannelsScreenState;
  readonly previewAction: ChannelPreviewSync;
} => {
  const { flattened } = computeChannelsView(next, rows);
  const visibleIds = flattened.visibleItemIds;
  const selectedIds = [...pruneSelection(next.selectedIds, visibleIds)];
  const activeId =
    next.activeId !== null && visibleIds.includes(next.activeId)
      ? next.activeId
      : next.inspectorOpen
        ? (visibleIds[0] ?? null)
        : null;
  const state: ChannelsScreenState = { ...next, selectedIds, activeId };

  if (activeId === null && prevActiveId !== null) {
    return { state, previewAction: { _tag: "Clear" } };
  }
  if (state.inspectorOpen && activeId !== null && activeId !== prevActiveId) {
    const row = rows.find((item) => item.accountId === activeId);
    return {
      state,
      previewAction: row === undefined ? { _tag: "Clear" } : { _tag: "Set", row },
    };
  }
  return { state, previewAction: { _tag: "None" } };
};

const syncChannelsSearchUrl = (
  workspace: string,
  activeTab: string,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  return Router.replace(
    AppRoute,
    AppRoute.WorkspaceChannels({
      params: { workspace },
      search: {
        ...(activeTab === "all" ? {} : { view: activeTab }),
        ...(filter === undefined ? {} : { filter }),
      },
    }),
  ).pipe(Command.asNoop);
};

const normalizeChannelsTab = (raw: string | null | undefined): string =>
  raw !== undefined && raw !== null && viewTabs.some((tab) => tab.id === raw) ? raw : "all";

const matchChannelMutation = <R, A, E>(
  cmd: Command.Unmatched<A, E, R, "Effect">,
  pending: typeof PendingChannelActionSchema.Type | null = null,
) =>
  Command.match(cmd, {
    onSuccess: () =>
      ChannelsScreenMsg.MutationSettled({ ok: true, error: null, denial: null, pending }),
    onFailure: (failure) =>
      ChannelsScreenMsg.MutationSettled({
        ok: false,
        error: formatChannelDomainError(failure),
        denial: extractDenialTagFromFailure(failure),
        pending,
      }),
  });

/**
 * Live Channels workspace backed by `@alchemy.run/domain`
 * (`SocialAccountsUI.Roster`, `SocialAccountsUI.Details`, optimistic
 * `DisableAccount`/`EnableAccount`/`RenameAccount`/`DisconnectAccount`)
 * and live OAuth + secret connection flows via `/api/v1/social-accounts/connect`.
 */
export const ChannelsScreen = Html.component({
  name: "ChannelsScreen",
  restore: (model) => ({
    ...model,
    filterOpen: false,
    displayOpen: false,
    connectOpen: false,
    reconnectTarget: null,
    pendingInspectorActions: [],
    errorBanner: null,
    handledDenial: null,
  }),
  props: ChannelsScreenProps,
  model: ChannelsScreenModel,
  message: ChannelsScreenMsg,
  events: ChannelsScreenEvents,
  queries: {
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          return denial === null ? undefined : ChannelsScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success") {
          return ChannelsScreenMsg.RosterRecovered();
        }
        return undefined;
      },
    },
  },
}).make({
  init: ({ props }) => ({
    favorite: false,
    activeTab: normalizeChannelsTab(props.initialView),
    filterOpen: false,
    displayOpen: false,
    inspectorOpen: false,
    connectOpen: false,
    connectSeq: 0,
    reconnectTarget: null,
    rules: [...parseFilters(props.initialFilter, channelFacets)],
    display: {
      layout: "list",
      groupBy: "status",
      orderBy: "name",
      orderDirection: "asc",
      showEmptyGroups: false,
      properties: ["handle", "platform", "date"],
    },
    collapsedGroups: [],
    activeId: null,
    scrollSeq: 0,
    selectedIds: [],
    pendingInspectorActions: [],
    pendingActionSeq: 0,
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    ToggledFavorite: ($) => $.evolve({ favorite: (v) => !v }),
    SelectedTab: ($, { id }) => {
      const rows = extractChannelRows($.queries.roster);
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, activeTab: id, selectedIds: [] },
        rows,
      );
      return withChannelPreviewSync(
        $.set(state).run(syncChannelsSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    SyncedExternalSearch: ($, { view, filter }) => {
      const nextTab = normalizeChannelsTab(view);
      const nextRules = [...parseFilters(filter ?? undefined, channelFacets)];
      const normalizedNextFilter = serializeFilters(nextRules) ?? null;
      const currentFilter = serializeFilters($.model.rules) ?? null;
      if (nextTab === $.model.activeTab && normalizedNextFilter === currentFilter) {
        return $.model;
      }
      const rows = extractChannelRows($.queries.roster);
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        {
          ...$.model,
          activeTab: nextTab,
          rules: nextRules,
          selectedIds: [],
        },
        rows,
      );
      return withChannelPreviewSync($.set(state), previewAction);
    },
    SetFilterOpen: ($, { open }) =>
      $.evolve({ filterOpen: open, displayOpen: open ? false : $.model.displayOpen }),
    SetDisplayOpen: ($, { open }) =>
      $.evolve({ displayOpen: open, filterOpen: open ? false : $.model.filterOpen }),
    ToggledInspector: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const nextOpen = !$.model.inspectorOpen;
      const targetId =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      const targetRow = rows.find((row) => row.accountId === targetId) ?? null;
      const base = $.evolve({ inspectorOpen: nextOpen, activeId: targetId });
      if (!nextOpen) {
        return base.send(ChannelPreviewProvider, ChannelPreviewMessage.Cleared());
      }
      return targetRow !== null
        ? base.send(
            ChannelPreviewProvider,
            ChannelPreviewMessage.SetPreview({ channel: targetRow }),
          )
        : base;
    },
    ClosedInspector: ($) =>
      $.evolve({ inspectorOpen: false }).send(
        ChannelPreviewProvider,
        ChannelPreviewMessage.Cleared(),
      ),
    OpenedConnect: ($, { reconnectTarget }) =>
      $.evolve({
        connectOpen: true,
        connectSeq: (seq) => seq + 1,
        reconnectTarget,
        filterOpen: false,
        displayOpen: false,
      }),
    ClosedConnect: ($) => $.evolve({ connectOpen: false, reconnectTarget: null }),
    ConnectedChannels: ($) =>
      $.evolve({ errorBanner: null }).run(InvalidateRosterCommand.make({}).pipe(Command.asNoop)),
    ToggledFilterValue: ($, { facet, value }) => {
      const rows = extractChannelRows($.queries.roster);
      const rules = [...toggleFilterValue($.model.rules, facet, value)];
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
      );
      return withChannelPreviewSync(
        $.set(state).run(syncChannelsSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    ToggledFilterOperator: ($, { facet }) => {
      const rows = extractChannelRows($.queries.roster);
      const rules = [...toggleFilterOperator($.model.rules, facet)];
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
      );
      return withChannelPreviewSync(
        $.set(state).run(syncChannelsSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    RemovedFilterFacet: ($, { facet }) => {
      const rows = extractChannelRows($.queries.roster);
      const rules = [...removeFilterFacet($.model.rules, facet)];
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
      );
      return withChannelPreviewSync(
        $.set(state).run(syncChannelsSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    ClearedFilters: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, rules: [] },
        rows,
      );
      return withChannelPreviewSync(
        $.set(state).run(syncChannelsSearchUrl($.props.workspace, state.activeTab, [])),
        previewAction,
      );
    },
    ChangedLayout: ($, { layout }) => {
      const rows = extractChannelRows($.queries.roster);
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, display: { ...$.model.display, layout } },
        rows,
      );
      return withChannelPreviewSync($.set(state), previewAction);
    },
    ChangedGroupBy: ($, { groupBy }) => {
      const rows = extractChannelRows($.queries.roster);
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        { ...$.model, display: { ...$.model.display, groupBy }, collapsedGroups: [] },
        rows,
      );
      return withChannelPreviewSync($.set(state), previewAction);
    },
    ChangedOrderBy: ($, { orderBy }) => $.evolve({ display: (d) => ({ ...d, orderBy }) }),
    ToggledOrderDirection: ($) =>
      $.evolve({
        display: (d) => ({
          ...d,
          orderDirection: d.orderDirection === "asc" ? "desc" : "asc",
        }),
      }),
    SetShowEmptyGroups: ($, { show }) =>
      $.evolve({ display: (d) => ({ ...d, showEmptyGroups: show }) }),
    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: (d) => ({ ...d, properties: [...toggleArrayValue(d.properties, property)] }),
      }),
    ToggledGroup: ($, { groupId }) => {
      const rows = extractChannelRows($.queries.roster);
      const { state, previewAction } = reconcileChannelVisibility(
        $.model.activeId,
        {
          ...$.model,
          collapsedGroups: [...toggleArrayValue($.model.collapsedGroups, groupId)],
        },
        rows,
      );
      return withChannelPreviewSync($.set(state), previewAction);
    },
    ActivatedRow: ($, { id }) => {
      const rows = extractChannelRows($.queries.roster);
      const row = rows.find((item) => item.accountId === id) ?? null;
      const base = $.evolve({ activeId: id, inspectorOpen: true });
      return row === null
        ? base
        : base.send(ChannelPreviewProvider, ChannelPreviewMessage.SetPreview({ channel: row }));
    },
    ToggledSelectRow: ($, { id }) =>
      $.evolve({
        selectedIds: (selected) => [...toggleArrayValue(selected, id)],
      }),
    ClearedSelection: ($) => $.evolve({ selectedIds: [] }),
    SteppedRow: ($, { delta }) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const next = stepActiveItemId(flattened.visibleItemIds, $.model.activeId, delta);
      if (next === null || next === $.model.activeId) {
        return $.model;
      }
      const nextRow = rows.find((row) => row.accountId === next) ?? null;
      const base = $.evolve({ activeId: next, scrollSeq: (seq) => seq + 1 });
      return $.model.inspectorOpen && nextRow !== null
        ? base.send(ChannelPreviewProvider, ChannelPreviewMessage.SetPreview({ channel: nextRow }))
        : base;
    },
    ToggledActiveRowSelection: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.model;
      }
      return $.evolve({
        activeId: target,
        selectedIds: (selected) => [...toggleArrayValue(selected, target)],
      });
    },
    OpenedActiveRowInspector: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.evolve({ inspectorOpen: true });
      }
      const row = rows.find((item) => item.accountId === target) ?? null;
      const base = $.evolve({ activeId: target, inspectorOpen: true });
      return row === null
        ? base
        : base.send(ChannelPreviewProvider, ChannelPreviewMessage.SetPreview({ channel: row }));
    },
    PickedContextAction: ($, { id, action }) => {
      const accountId = SocialAccountId.make(id);
      const rows = extractChannelRows($.queries.roster);
      const row = rows.find((item) => item.accountId === id) ?? null;
      if (action === "inspect") {
        const base = $.evolve({ activeId: id, inspectorOpen: true });
        return row === null
          ? base
          : base.send(ChannelPreviewProvider, ChannelPreviewMessage.SetPreview({ channel: row }));
      }
      if (row !== null && row.entry.status === "pending") {
        return $.model;
      }
      if (action === "reconnect" && row !== null) {
        return $.evolve({
          connectOpen: true,
          connectSeq: (seq) => seq + 1,
          reconnectTarget: {
            accountId,
            platform: row.entry.platform,
            label: channelTitleOfEntry(row.entry),
            login: row.entry.login,
          },
          filterOpen: false,
          displayOpen: false,
        });
      }
      if (action === "disable") {
        return $.evolve({ errorBanner: null }).run(
          matchChannelMutation(SocialAccountsUI.DisableAccount.make({ input: { accountId } })),
        );
      }
      if (action === "enable") {
        return $.evolve({ errorBanner: null }).run(
          matchChannelMutation(SocialAccountsUI.EnableAccount.make({ input: { accountId } })),
        );
      }
      if (action === "disconnect") {
        const removingInspected = $.model.inspectorOpen && $.model.activeId === id;
        const step = $.evolve({
          errorBanner: null,
          inspectorOpen: removingInspected ? false : $.model.inspectorOpen,
          activeId: removingInspected ? null : $.model.activeId,
          selectedIds: (selected) => selected.filter((item) => item !== id),
        }).run(
          matchChannelMutation(SocialAccountsUI.DisconnectAccount.make({ input: { accountId } })),
        );
        return removingInspected
          ? step.send(ChannelPreviewProvider, ChannelPreviewMessage.Cleared())
          : step;
      }
      return $.model;
    },
    DisabledSelected: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const pendingIds = new Set(
        rows.filter((row) => row.entry.status === "pending").map((row) => row.accountId),
      );
      const targets = pruneSelection($.model.selectedIds, flattened.visibleItemIds).filter(
        (id) => !pendingIds.has(SocialAccountId.make(id)),
      );
      if (targets.length === 0) {
        return $.evolve({ selectedIds: [] });
      }
      return $.evolve({ selectedIds: [], errorBanner: null }).run(
        ...targets.map((id) =>
          matchChannelMutation(
            SocialAccountsUI.DisableAccount.make({
              input: { accountId: SocialAccountId.make(id) },
            }),
          ),
        ),
      );
    },
    EnabledSelected: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const pendingIds = new Set(
        rows.filter((row) => row.entry.status === "pending").map((row) => row.accountId),
      );
      const targets = pruneSelection($.model.selectedIds, flattened.visibleItemIds).filter(
        (id) => !pendingIds.has(SocialAccountId.make(id)),
      );
      if (targets.length === 0) {
        return $.evolve({ selectedIds: [] });
      }
      return $.evolve({ selectedIds: [], errorBanner: null }).run(
        ...targets.map((id) =>
          matchChannelMutation(
            SocialAccountsUI.EnableAccount.make({
              input: { accountId: SocialAccountId.make(id) },
            }),
          ),
        ),
      );
    },
    DisconnectedSelected: ($) => {
      const rows = extractChannelRows($.queries.roster);
      const { flattened } = computeChannelsView($.model, rows);
      const pendingIds = new Set(
        rows.filter((row) => row.entry.status === "pending").map((row) => row.accountId),
      );
      const targets = pruneSelection($.model.selectedIds, flattened.visibleItemIds).filter(
        (id) => !pendingIds.has(SocialAccountId.make(id)),
      );
      if (targets.length === 0) {
        return $.evolve({ selectedIds: [] });
      }
      const targetSet = new Set(targets);
      const removingInspected =
        $.model.inspectorOpen && $.model.activeId !== null && targetSet.has($.model.activeId);
      const step = $.evolve({
        selectedIds: [],
        errorBanner: null,
        inspectorOpen: removingInspected ? false : $.model.inspectorOpen,
        activeId: removingInspected ? null : $.model.activeId,
      }).run(
        ...targets.map((id) =>
          matchChannelMutation(
            SocialAccountsUI.DisconnectAccount.make({
              input: { accountId: SocialAccountId.make(id) },
            }),
          ),
        ),
      );
      return removingInspected
        ? step.send(ChannelPreviewProvider, ChannelPreviewMessage.Cleared())
        : step;
    },
    InspectorRequestedRename: ($, { accountId, label }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.accountId === accountId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { accountId, action: "rename" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchChannelMutation(
          SocialAccountsUI.RenameAccount.make({ input: { accountId, label } }),
          pending,
        ),
      );
    },
    InspectorRequestedDisable: ($, { accountId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.accountId === accountId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { accountId, action: "disable" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchChannelMutation(
          SocialAccountsUI.DisableAccount.make({ input: { accountId } }),
          pending,
        ),
      );
    },
    InspectorRequestedEnable: ($, { accountId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.accountId === accountId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { accountId, action: "enable" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchChannelMutation(
          SocialAccountsUI.EnableAccount.make({ input: { accountId } }),
          pending,
        ),
      );
    },
    InspectorRequestedDisconnect: ($, { accountId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.accountId === accountId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { accountId, action: "disconnect" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
        inspectorOpen: false,
        activeId: $.model.activeId === accountId ? null : $.model.activeId,
        selectedIds: (selected) => selected.filter((id) => id !== accountId),
      })
        .send(ChannelPreviewProvider, ChannelPreviewMessage.Cleared())
        .run(
          matchChannelMutation(
            SocialAccountsUI.DisconnectAccount.make({ input: { accountId } }),
            pending,
          ),
        );
    },
    MutationSettled: ($, { ok, error, denial, pending }) => {
      const nextPending =
        pending === null
          ? $.model.pendingInspectorActions
          : $.model.pendingInspectorActions.filter((entry) => entry.seq !== pending.seq);
      if (denial !== null) {
        if ($.model.handledDenial === denial) {
          return $.evolve({
            pendingInspectorActions: nextPending,
            errorBanner: error ?? t("channels.error.action"),
          });
        }
        const marked = $.evolve({
          pendingInspectorActions: nextPending,
          errorBanner: error ?? t("channels.error.action"),
          handledDenial: denial,
        });
        if (denial === "Unauthorized") {
          return marked.send(AuthProvider, AuthMessage.SignOutRequested());
        }
        if (denial === "WorkspaceNotFound") {
          return marked.emit(
            ChannelsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
          );
        }
        return marked;
      }
      return ok
        ? $.evolve({ pendingInspectorActions: nextPending, handledDenial: null })
        : $.evolve({
            pendingInspectorActions: nextPending,
            errorBanner: error ?? t("channels.error.action"),
          });
    },
    DismissedError: ($) => $.evolve({ errorBanner: null, handledDenial: null }),
    DetectedDenial: ($, { tag }) => {
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      if (tag === "Unauthorized") {
        return $.evolve({ handledDenial: tag }).send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return $.evolve({ handledDenial: tag }).emit(
          ChannelsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
        );
      }
      return $.evolve({
        handledDenial: tag,
        errorBanner:
          tag === "SecondStepRequired"
            ? t("connect.error.secondStep")
            : t("channels.error.permission"),
      });
    },
    RosterRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  subscriptions: ({ model }) => {
    if (model.connectOpen) {
      return [];
    }
    const anyOverlayOpen = model.filterOpen || model.displayOpen;
    return [
      HtmlSubscription.keySequences(
        [
          { key: "j", message: ChannelsScreenMsg.SteppedRow({ delta: 1 }) },
          { key: "k", message: ChannelsScreenMsg.SteppedRow({ delta: -1 }) },
          { key: "x", message: ChannelsScreenMsg.ToggledActiveRowSelection() },
          { key: "o", message: ChannelsScreenMsg.OpenedActiveRowInspector() },
          { key: "c", message: ChannelsScreenMsg.OpenedConnect({ reconnectTarget: null }) },
          { key: "f", message: ChannelsScreenMsg.SetFilterOpen({ open: !model.filterOpen }) },
          {
            key: "i",
            mod: true,
            whileModal: model.inspectorOpen && !anyOverlayOpen,
            whileTyping: true,
            message: ChannelsScreenMsg.ToggledInspector(),
          },
          ...(model.selectedIds.length > 0 && !anyOverlayOpen
            ? [{ key: "Escape", message: ChannelsScreenMsg.ClearedSelection() }]
            : []),
        ],
        { preventDefault: true },
      ),
    ];
  },
  view: (h, model) => {
    const rosterRes = h.queries.roster;
    const rows = extractChannelRows(rosterRes);
    const rosterLoadingInitial =
      rosterRes._tag === "Initial" || (AsyncResult.isFailure(rosterRes) && rosterRes.waiting);
    const rosterFailed = AsyncResult.isFailure(rosterRes) && !rosterRes.waiting;

    const { tabRows, filteredRows, groups, flattened } = computeChannelsView(model, rows);
    const facetViews = buildFacetViews(tabRows, model.rules, channelFacets);
    const visibleSelected = pruneSelection(model.selectedIds, flattened.visibleItemIds);
    const activeChannelId =
      model.activeId !== null && flattened.visibleItemIds.includes(model.activeId)
        ? model.activeId
        : (flattened.visibleItemIds[0] ?? null);
    const highlightedChannelId = model.inspectorOpen
      ? activeChannelId
      : model.activeId !== null && flattened.visibleItemIds.includes(model.activeId)
        ? model.activeId
        : null;
    const inspectedChannel =
      activeChannelId === null ? undefined : rows.find((row) => row.accountId === activeChannelId);
    const hiddenByFilters = Math.max(0, tabRows.length - filteredRows.length);
    const visibleProps = new Set(model.display.properties);

    const alertText = model.errorBanner ?? (rosterFailed ? t("channels.error.load") : null);
    const urlSearchKey = `${h.props.initialView ?? ""}|${h.props.initialFilter ?? ""}`;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      ChannelsUrlSearchSync(h, {
        key: `channels-url-sync-${urlSearchKey}`,
        props: {
          view: h.props.initialView ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, filter }) => ChannelsScreenMsg.SyncedExternalSearch({ view, filter }),
        },
      }),
      CollectionHeader(h, {
        title: t("channels.title"),
        count: filteredRows.length,
        favorite: model.favorite,
        onToggleFavorite: ChannelsScreenMsg.ToggledFavorite(),
        onNotifications: ChannelsScreenMsg.OpenedPalette(),
        primaryAction: {
          label: t("channels.connect"),
          onPress: ChannelsScreenMsg.OpenedConnect({ reconnectTarget: null }),
        },
        tabs: [...viewTabs],
        activeTab: model.activeTab,
        onSelectTab: (id) => ChannelsScreenMsg.SelectedTab({ id }),
        filterControl: FilterMenuPopover(h, {
          key: "channels-filter-menu",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => ChannelsScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => ChannelsScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) =>
              ChannelsScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        displayControl: DisplayPopover(h, {
          key: "channels-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: layoutOptions,
            groupOptions: channelGroups.map((g) => ({ id: g.id, label: g.label })),
            sortOptions: channelSorts.map((s) => ({ id: s.id, label: s.label })),
            propertyOptions,
          },
          onEmit: {
            RequestedOpen: () => ChannelsScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => ChannelsScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => ChannelsScreenMsg.ChangedLayout({ layout }),
            ChangedGroupBy: ({ groupBy }) => ChannelsScreenMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => ChannelsScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => ChannelsScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => ChannelsScreenMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => ChannelsScreenMsg.ToggledProperty({ property }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: ChannelsScreenMsg.ToggledInspector(),
      }),
      // Persistent assertive live container so VoiceOver/WebKit reliably announces errors
      h.div
        .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
        .class(alertText === null ? "sr-only" : undefined)
        .children(
          alertText === null
            ? undefined
            : h.div
                .attrs({ role: "alert" })
                .class(
                  "mx-2 mt-1.5 flex items-start justify-between gap-2 rounded-control " +
                    "bg-danger-soft px-3 py-1.5 text-xs text-danger-text",
                )
                .children(
                  h.div
                    .class("flex min-w-0 flex-1 items-start gap-2")
                    .children(
                      icon(h, AlertCircle, { class: "mt-0.5 size-3.5 shrink-0" }),
                      h.span.class("min-w-0 break-words").children(alertText),
                    ),
                  model.errorBanner !== null
                    ? Button(h, {
                        variant: "pill-ghost",
                        size: "icon-xs",
                        onPress: ChannelsScreenMsg.DismissedError(),
                      })
                        .attr("aria-label", t("posts.error.dismiss"))
                        .children(icon(h, X, { class: "size-3" }))
                    : undefined,
                ),
        ),
      // Main list/board body + collapsible split inspector
      h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
          ActiveFilterCard(h, {
            key: "channels-active-filters",
            props: {
              facets: [...facetViews],
              rules: [...model.rules],
            },
            onEmit: {
              ToggledOperator: ({ facet }) => ChannelsScreenMsg.ToggledFilterOperator({ facet }),
              ToggledValue: ({ facet, value }) =>
                ChannelsScreenMsg.ToggledFilterValue({ facet, value }),
              RemovedFacet: ({ facet }) => ChannelsScreenMsg.RemovedFilterFacet({ facet }),
              ClearedAll: () => ChannelsScreenMsg.ClearedFilters(),
            },
          }),
          rosterLoadingInitial
            ? h.div
                .attrs({ role: "status", "aria-live": "polite" })
                .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
                .children(t("channels.loading"))
            : flattened.rows.length === 0
              ? h.div
                  .class(
                    "flex flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
                  )
                  .children(
                    Empty(h, {
                      illustration: EmptyChannelsIllustration(h),
                      title:
                        hiddenByFilters > 0
                          ? t("channels.filteredEmpty.title")
                          : t("channels.empty.title"),
                      description:
                        hiddenByFilters > 0
                          ? t("channels.filteredEmpty.description")
                          : t("channels.empty.description"),
                      action:
                        hiddenByFilters > 0
                          ? undefined
                          : Button(h, {
                              variant: "default",
                              size: "sm",
                              onPress: ChannelsScreenMsg.OpenedConnect({ reconnectTarget: null }),
                            }).children(t("channels.connect")),
                    }),
                    FilteredFooter(h, {
                      hiddenCount: hiddenByFilters,
                      onClear: ChannelsScreenMsg.ClearedFilters(),
                    }),
                  )
              : model.display.layout === "board"
                ? h.div
                    .class(
                      "flex min-h-0 flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
                    )
                    .children(
                      h.div
                        .attrs({ role: "region", "aria-label": t("posts.layout.board") })
                        .class("flex min-h-0 flex-1 gap-3 overflow-x-auto p-3")
                        .children(
                          ...groups.map((group) =>
                            h.section
                              .key(`board-col-${group.id}`)
                              .attr("aria-label", group.label || t("channels.title"))
                              .class(
                                "flex w-[280px] shrink-0 flex-col rounded-canvas border-[0.5px] " +
                                  "border-hairline bg-surface-subtle/60 p-2",
                              )
                              .children(
                                h.div
                                  .class("mb-2 flex items-center gap-2 px-1.5 py-1")
                                  .children(
                                    group.color === undefined
                                      ? undefined
                                      : h.span
                                          .attr("aria-hidden", "true")
                                          .class("size-2 shrink-0 rounded-full")
                                          .style({ backgroundColor: group.color }),
                                    h.h2
                                      .class("m-0 truncate text-xs font-medium text-ink-primary")
                                      .children(group.label || t("channels.title")),
                                    h.span
                                      .class("text-xs text-ink-tertiary tabular-nums")
                                      .children(String(group.items.length)),
                                  ),
                                h.div
                                  .class("flex flex-1 flex-col gap-1.5 overflow-y-auto")
                                  .children(
                                    ...group.items.map((row) => {
                                      const meta = platformMeta[row.entry.platform];
                                      const status = statusMeta[row.entry.status];
                                      const title = channelTitleOfEntry(row.entry);
                                      const handle = formatHandle(row.entry.handle);
                                      const active = highlightedChannelId === row.accountId;
                                      return h.button
                                        .key(`board-channel-${row.accountId}`)
                                        .attrs({
                                          type: "button",
                                          "aria-current": active ? "true" : undefined,
                                        })
                                        .class(
                                          cn(
                                            "flex w-full cursor-pointer flex-col gap-2 rounded-control " +
                                              "border-[0.5px] border-hairline bg-canvas p-2.5 text-left " +
                                              "transition-[background-color,border-color] duration-120 hover:bg-surface-active/60",
                                            active && "border-brand",
                                          ),
                                        )
                                        .on(
                                          "click",
                                          ChannelsScreenMsg.ActivatedRow({ id: row.accountId }),
                                        )
                                        .children(
                                          h.span
                                            .class(
                                              "truncate text-[13px] font-medium text-ink-primary",
                                            )
                                            .children(title),
                                          visibleProps.has("handle") &&
                                            handle !== "" &&
                                            handle !== title
                                            ? h.span
                                                .class("truncate text-xs text-ink-tertiary")
                                                .children(handle)
                                            : undefined,
                                          h.div
                                            .class(
                                              "flex w-full min-w-0 flex-wrap items-center justify-between gap-2",
                                            )
                                            .children(
                                              visibleProps.has("platform")
                                                ? Badge(h, {
                                                    class: "min-w-0 shrink max-w-full",
                                                  }).children(
                                                    BadgeDot(h, meta.color),
                                                    h.span
                                                      .class("min-w-0 truncate")
                                                      .children(meta.label),
                                                  )
                                                : undefined,
                                              Badge(h, {
                                                variant: status.badgeVariant,
                                                class: "shrink-0",
                                              }).children(status.label),
                                            ),
                                        );
                                    }),
                                  ),
                              ),
                          ),
                        ),
                      FilteredFooter(h, {
                        hiddenCount: hiddenByFilters,
                        onClear: ChannelsScreenMsg.ClearedFilters(),
                      }),
                    )
                : CollectionList(h, {
                    key: "channels-virtual-list",
                    flattened,
                    activeId: highlightedChannelId,
                    selectedIds: visibleSelected,
                    scrollSeq: model.scrollSeq,
                    listLabel: t("channels.title"),
                    getRowLabel: (row) => channelTitleOfEntry(row.entry),
                    onToggleGroup: (groupId) => ChannelsScreenMsg.ToggledGroup({ groupId }),
                    onQuickAddInGroup: () =>
                      ChannelsScreenMsg.OpenedConnect({ reconnectTarget: null }),
                    onActivateRow: (id) => ChannelsScreenMsg.ActivatedRow({ id }),
                    onToggleSelectRow: (id) => ChannelsScreenMsg.ToggledSelectRow({ id }),
                    contextActions: rowContextActions,
                    onContextAction: (id, action) =>
                      ChannelsScreenMsg.PickedContextAction({ id, action }),
                    footer: FilteredFooter(h, {
                      hiddenCount: hiddenByFilters,
                      onClear: ChannelsScreenMsg.ClearedFilters(),
                    }),
                    renderRow: (rowH, row) => {
                      const meta = platformMeta[row.entry.platform];
                      const status = statusMeta[row.entry.status];
                      const title = channelTitleOfEntry(row.entry);
                      const handle = formatHandle(row.entry.handle);
                      const showStatusPill =
                        row.entry.status === "reconnectNeeded" ||
                        row.entry.status === "disabled" ||
                        model.display.groupBy !== "status";

                      return rowH.div
                        .class("flex min-w-0 flex-1 items-center justify-between gap-2")
                        .children(
                          rowH.div.class("flex min-w-0 flex-1 items-center gap-2").children(
                            rowH.span
                              .attr("aria-hidden", "true")
                              .class("inline-flex w-4 shrink-0 items-center justify-center")
                              .children(
                                rowH.span
                                  .class("size-2 rounded-full")
                                  .style({ backgroundColor: meta.color }),
                              ),
                            showStatusPill
                              ? undefined
                              : rowH.span.class("sr-only").children(status.label),
                            rowH.span
                              .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                              .children(title),
                            visibleProps.has("handle") && handle !== "" && handle !== title
                              ? rowH.span
                                  .class(
                                    "hidden min-w-0 truncate text-xs text-ink-tertiary tablet:inline",
                                  )
                                  .children(handle)
                              : undefined,
                          ),
                          rowH.div
                            .class("flex shrink-0 items-center gap-2")
                            .children(
                              showStatusPill
                                ? Badge(rowH, { variant: status.badgeVariant }).children(
                                    status.label,
                                  )
                                : undefined,
                              visibleProps.has("platform")
                                ? rowH.span
                                    .class("hidden tablet:inline-flex")
                                    .children(
                                      Badge(rowH).children(
                                        BadgeDot(rowH, meta.color),
                                        rowH.span
                                          .class("max-w-[140px] truncate")
                                          .children(meta.label),
                                      ),
                                    )
                                : undefined,
                              visibleProps.has("date") && row.entry.connectedAt !== null
                                ? rowH.span
                                    .class(
                                      "min-w-[3rem] shrink-0 whitespace-nowrap text-right text-xs text-ink-tertiary tabular-nums",
                                    )
                                    .children(
                                      formatShortDate(
                                        DateTime.toEpochMillis(row.entry.connectedAt),
                                      ),
                                    )
                                : undefined,
                            ),
                        );
                    },
                  }),
          SelectionBar(h, {
            count: visibleSelected.length,
            onClear: ChannelsScreenMsg.ClearedSelection(),
            actions: [
              {
                id: "disable",
                label: t("channels.action.disable"),
                onPress: ChannelsScreenMsg.DisabledSelected(),
              },
              {
                id: "enable",
                label: t("channels.action.enable"),
                onPress: ChannelsScreenMsg.EnabledSelected(),
              },
              {
                id: "disconnect",
                label: t("channels.action.disconnect"),
                destructive: true,
                onPress: ChannelsScreenMsg.DisconnectedSelected(),
              },
            ],
          }),
        ),
        SplitInspector(h, {
          key: "channels-split-inspector",
          props: {
            open: model.inspectorOpen,
            title:
              inspectedChannel === undefined
                ? t("collection.inspector.title")
                : channelTitleOfEntry(inspectedChannel.entry),
            ...(inspectedChannel === undefined
              ? {}
              : { subtitle: platformMeta[inspectedChannel.entry.platform].label }),
          },
          onEmit: {
            RequestedClose: () => ChannelsScreenMsg.ClosedInspector(),
            SelectedTab: () => undefined,
          },
          slots: {
            body:
              !model.inspectorOpen || inspectedChannel === undefined
                ? h.p
                    .class("m-0 py-8 text-center text-xs text-ink-tertiary")
                    .children(t("collection.inspector.empty"))
                : ChannelInspectorPanel(h, {
                    key: `channel-inspector-${inspectedChannel.accountId}`,
                    props: {
                      accountId: inspectedChannel.accountId,
                      initialLabel: inspectedChannel.entry.label ?? "",
                      pendingAction:
                        model.pendingInspectorActions.find(
                          (entry) => entry.accountId === inspectedChannel.accountId,
                        )?.action ?? null,
                    },
                    onEmit: {
                      RequestedRename: ({ accountId, label }) =>
                        ChannelsScreenMsg.InspectorRequestedRename({ accountId, label }),
                      RequestedDisable: ({ accountId }) =>
                        ChannelsScreenMsg.InspectorRequestedDisable({ accountId }),
                      RequestedEnable: ({ accountId }) =>
                        ChannelsScreenMsg.InspectorRequestedEnable({ accountId }),
                      RequestedDisconnect: ({ accountId }) =>
                        ChannelsScreenMsg.InspectorRequestedDisconnect({ accountId }),
                      RequestedReconnect: ({ accountId, platform, label, login }) =>
                        ChannelsScreenMsg.OpenedConnect({
                          reconnectTarget: { accountId, platform, label, login },
                        }),
                      DomainDenied: ({ tag }) => ChannelsScreenMsg.DetectedDenial({ tag }),
                    },
                  }),
          },
        }),
      ),
      ConnectChannelDialog(h, {
        key: "channels-connect-dialog",
        props: {
          open: model.connectOpen,
          openSeq: model.connectSeq,
          workspaceId: h.props.workspaceId,
          workspaceSlug: h.props.workspace,
          reconnectTarget: model.reconnectTarget,
        },
        onEmit: {
          RequestedClose: () => ChannelsScreenMsg.ClosedConnect(),
          ConnectedChannels: ({ count }) => ChannelsScreenMsg.ConnectedChannels({ count }),
          DomainDenied: ({ tag }) => ChannelsScreenMsg.DetectedDenial({ tag }),
        },
      }),
    );
  },
});
