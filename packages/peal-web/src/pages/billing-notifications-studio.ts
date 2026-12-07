import { DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { CheckCheck, ExternalLink, Film, Plus, Trash2 } from "lucide";
import { orderConsentVersion } from "peal-contract/billing-plans";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { Aspect } from "peal-domain-assistant/Generation/Brief";
import { GenerationId } from "peal-domain-assistant/Generation/Generation.id";
import { SpendGroup } from "peal-domain-billing/Meter";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiMetricTile,
  uiNativeSelect,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import {
  AccessUI,
  AssistantUI,
  BillingUI,
  MediaUI,
  NotificationsUI,
  SocialAccountsUI,
} from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, loadAnew, ShowToastCommand } from "#app-context.ts";
import { channelsOf } from "#channels/accounts.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import { clearDraft, readDraft, writeDraft } from "#studio/draft.ts";
import { emptyEdit, mediaRefOf, renderedOf, textClipOf } from "#studio/edit-document.ts";
import { figureClipOf } from "#studio/figures.ts";

// ---------------------------------------------------------------------------
// Billing Page (/billing) — Live BillingUI Views + Checkout/Portal + Spend Caps
// ---------------------------------------------------------------------------

const BillingRedirectResponseSchema = Schema.Struct({
  url: Schema.String,
});

const formatUsdCents = (locale: "en" | "fr", cents: number): string =>
  new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
    currency: "USD",
    style: "currency",
  }).format(cents / 100);

const BillingCustomerMsg = UiSchema.TaggedEnum({
  ChangedAssistantCap: { value: Schema.String },
  ChangedXCap: { value: Schema.String },
  ClickedOpenCheckout: {},
  ClickedOpenPortal: {},
  ClickedRetryCap: { commandId: Schema.String },
  ClickedRetryViews: {},
  RedirectFailed: { message: Schema.String },
  RedirectReady: { url: Schema.String },
  SpendCapFailed: { failure: BillingUI.SetSpendCap.error },
  SpendCapSaved: {},
  SubmittedSpendCap: { group: SpendGroup },
});

const retryCustomerBillingCmd = Command.make(
  "Billing/RetryCustomerViews",
  {
    args: Schema.Struct({
      customerId: WorkspaceId,
      month: CalendarMonth,
    }),
  },
  ({ customerId, month }) =>
    Effect.all([
      BillingUI.Standing.invalidate({ key: customerId }),
      BillingUI.Usage.invalidate({ key: periodId(customerId, month) }),
      BillingUI.ContractRequests.invalidate({ key: customerId }),
    ]).pipe(Effect.asVoid),
);

const openCheckoutHttpCmd = Command.make(
  "Billing/OpenCheckoutHttp",
  {
    args: Schema.Struct({
      customerId: WorkspaceId,
      locale: Schema.Literals(["en", "fr"]),
      workspaceId: Schema.String,
    }),
  },
  ({ customerId, locale, workspaceId }) => {
    const tr = createTranslator(locale);

    return Effect.gen(function* runCheckout() {
      const origin =
        typeof globalThis.window === "undefined"
          ? "https://app.peal.social"
          : globalThis.window.location.origin;
      const billingUrl = `${origin}${localizePath(`/${workspaceId}/billing`, locale)}`;
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/billing/checkout").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          cancelUrl: billingUrl,
          consentVersion: orderConsentVersion,
          customerId,
          locale,
          successUrl: billingUrl,
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        return BillingCustomerMsg.RedirectFailed({
          message: tr.t("Billing.loadFailed"),
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(BillingRedirectResponseSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => BillingCustomerMsg.RedirectFailed({ message: tr.t("Billing.loadFailed") }),
        onSome: ({ url }) => BillingCustomerMsg.RedirectReady({ url }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        BillingCustomerMsg.RedirectFailed({ message: tr.t("Billing.loadFailed") }),
      ),
    );
  },
);

const openPortalHttpCmd = Command.make(
  "Billing/OpenPortalHttp",
  {
    args: Schema.Struct({
      customerId: WorkspaceId,
      locale: Schema.Literals(["en", "fr"]),
      workspaceId: Schema.String,
    }),
  },
  ({ customerId, locale, workspaceId }) => {
    const tr = createTranslator(locale);

    return Effect.gen(function* runPortal() {
      const origin =
        typeof globalThis.window === "undefined"
          ? "https://app.peal.social"
          : globalThis.window.location.origin;
      const billingUrl = `${origin}${localizePath(`/${workspaceId}/billing`, locale)}`;
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/billing/portal").pipe(
        HttpClientRequest.setHeader("peal-workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          customerId,
          flow: "manage",
          returnUrl: billingUrl,
        }),
      );
      const res = yield* client.execute(req);
      const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

      if (res.status < 200 || res.status >= 300) {
        return BillingCustomerMsg.RedirectFailed({
          message: tr.t("Billing.loadFailed"),
        });
      }

      const decoded = yield* Schema.decodeUnknownEffect(BillingRedirectResponseSchema)(raw).pipe(
        Effect.option,
      );

      return Option.match(decoded, {
        onNone: () => BillingCustomerMsg.RedirectFailed({ message: tr.t("Billing.loadFailed") }),
        onSome: ({ url }) => BillingCustomerMsg.RedirectReady({ url }),
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        BillingCustomerMsg.RedirectFailed({ message: tr.t("Billing.loadFailed") }),
      ),
    );
  },
);

const navigateBillingUrlCmd = Command.make(
  "Billing/NavigateExternal",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      loadAnew(url);
    }),
);

const BillingCustomerPanel = Html.component({
  message: BillingCustomerMsg,
  model: Schema.Struct({
    assistantCapDollars: Schema.String,
    capFailure: Schema.NullOr(BillingUI.SetSpendCap.error),
    lastCapCents: Schema.NullOr(Schema.Int),
    lastCapGroup: Schema.NullOr(SpendGroup),
    opening: Schema.Boolean,
    redirectError: Schema.NullOr(Schema.String),
    savingCap: Schema.Boolean,
    xCapDollars: Schema.String,
  }),
  name: "BillingCustomerPanel",
  props: Schema.Struct({
    customerId: WorkspaceId,
    locale: Schema.Literals(["en", "fr"]),
    month: CalendarMonth,
    workspaceId: Schema.String,
  }),
  queries: {
    requests: {
      args: ({ props }) => ({ key: props.customerId }),
      query: BillingUI.ContractRequests,
    },
    standing: {
      args: ({ props }) => ({ key: props.customerId }),
      query: BillingUI.Standing,
    },
    usage: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.Usage,
    },
  },
}).make({
  init: () => ({
    assistantCapDollars: "",
    capFailure: null,
    lastCapCents: null,
    lastCapGroup: null,
    opening: false,
    redirectError: null,
    savingCap: false,
    xCapDollars: "",
  }),
  update: {
    ChangedAssistantCap: ($, { value }) =>
      $.evolve({ assistantCapDollars: value, capFailure: null }),
    ChangedXCap: ($, { value }) => $.evolve({ capFailure: null, xCapDollars: value }),
    ClickedOpenCheckout: ($) =>
      $.model.opening
        ? $.model
        : $.evolve({ opening: true, redirectError: null }).run(
            openCheckoutHttpCmd.make({
              customerId: $.props.customerId,
              locale: $.props.locale,
              workspaceId: $.props.workspaceId,
            }),
          ),
    ClickedOpenPortal: ($) =>
      $.model.opening
        ? $.model
        : $.evolve({ opening: true, redirectError: null }).run(
            openPortalHttpCmd.make({
              customerId: $.props.customerId,
              locale: $.props.locale,
              workspaceId: $.props.workspaceId,
            }),
          ),
    ClickedRetryCap: ($, { commandId }) => {
      if ($.model.savingCap || $.model.lastCapGroup === null || $.model.lastCapCents === null) {
        return $.model;
      }

      return $.evolve({ capFailure: null, savingCap: true }).run(
        BillingUI.SetSpendCap.make({
          commandId,
          input: {
            cents: $.model.lastCapCents,
            customerId: $.props.customerId,
            group: $.model.lastCapGroup,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => BillingCustomerMsg.SpendCapFailed({ failure }),
            onSuccess: () => BillingCustomerMsg.SpendCapSaved(),
          }),
        ),
      );
    },
    ClickedRetryViews: ($) =>
      $.run(
        retryCustomerBillingCmd
          .make({ customerId: $.props.customerId, month: $.props.month })
          .pipe(Command.asNoop),
      ),
    RedirectFailed: ($, { message }) => $.evolve({ opening: false, redirectError: message }),
    RedirectReady: ($, { url }) =>
      $.evolve({ opening: false }).run(navigateBillingUrlCmd.make({ url }).pipe(Command.asNoop)),
    SpendCapFailed: ($, { failure }) => $.evolve({ capFailure: failure, savingCap: false }),
    SpendCapSaved: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        capFailure: null,
        lastCapCents: null,
        lastCapGroup: null,
        savingCap: false,
      }).run(
        ShowToastCommand.make({
          id: "billing-cap-saved",
          title: tr.t("Billing.meters.ceiling.save"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    SubmittedSpendCap: ($, { group }) => {
      if ($.model.savingCap) {
        return $.model;
      }

      const raw = group === "assistant" ? $.model.assistantCapDollars : $.model.xCapDollars;
      const parsed = Number.parseFloat(raw.trim());

      if (!Number.isFinite(parsed) || parsed < 0) {
        return $.model;
      }

      const cents = Math.round(parsed * 100);

      return $.evolve({
        capFailure: null,
        lastCapCents: cents,
        lastCapGroup: group,
        savingCap: true,
      }).run(
        BillingUI.SetSpendCap.make({
          input: {
            cents,
            customerId: $.props.customerId,
            group,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => BillingCustomerMsg.SpendCapFailed({ failure }),
            onSuccess: () => BillingCustomerMsg.SpendCapSaved(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const standingFailure = readFailureOf(h.queries.standing);

    const standingState = Option.flatMap(
      AsyncResult.value(h.queries.standing),
      (snap) => snap.state,
    );
    const usageState = Option.flatMap(AsyncResult.value(h.queries.usage), (snap) => snap.state);
    const requestsState = Option.flatMap(
      AsyncResult.value(h.queries.requests),
      (snap) => snap.state,
    );

    const plan = Option.isSome(standingState) ? standingState.value.plan : "free";
    const standing = Option.isSome(standingState) ? standingState.value.standing : "free";
    const connected = Option.isSome(standingState) ? standingState.value.connected : 0;
    const paidWorkspaces = Option.isSome(standingState) ? standingState.value.workspaces : 1;
    const hasPortal =
      Option.isSome(standingState) &&
      (standingState.value.paid ||
        standingState.value.standing === "payAsYouGo" ||
        standingState.value.standing === "pastDue" ||
        Object.keys(standingState.value.subscriptions).length > 0);
    const currentCharge = Option.isSome(usageState) ? usageState.value.charge : 0;
    const xCapCurrent = Option.isSome(standingState) ? standingState.value.spendCaps.x : null;
    const requestEntries = Option.isSome(requestsState)
      ? Object.entries(requestsState.value.requests)
      : [];

    return h.div.class("flex flex-col gap-6").children(
      model.redirectError !== null &&
        uiAlert(h, { description: model.redirectError, variant: "destructive" }),
      model.capFailure !== null &&
        commandFailureAlert(h, model.capFailure, {
          locale: h.props.locale,
          onRetry: (commandId) => BillingCustomerMsg.ClickedRetryCap({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      AsyncResult.isFailure(h.queries.standing) &&
        readFailureAlert(h, standingFailure, {
          fallbackKey: "Billing.loadFailed",
          locale: h.props.locale,
          onRetry: BillingCustomerMsg.ClickedRetryViews(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div.class("grid gap-3 sm:grid-cols-3").children(
        uiMetricTile(h, {
          label: tr.t("Billing.current.title"),
          tone:
            standing === "pastDue"
              ? "destructive"
              : standing === "payAsYouGo"
                ? "brand"
                : "success",
          value: tr.t("Billing.plan", { plan }),
        }),
        uiMetricTile(h, {
          label: tr.t("Billing.usage.limit", { limit: "channels" }),
          tone: "brand",
          value: `${String(connected)} / ${String(freeAccountsOf())}`,
        }),
        uiMetricTile(h, {
          label: `${tr.t("Billing.usage.title")} (${h.props.month})`,
          tone: "neutral",
          value: formatUsdCents(h.props.locale, currentCharge),
        }),
      ),
      uiSettingsGroup(
        h,
        {
          description:
            standing === "payAsYouGo"
              ? tr.t("Billing.current.perAccount", { free: freeAccountsOf() })
              : tr.t("Billing.payment.description", {
                  ceiling: rateCard.unverifiedCeiling,
                  free: freeAccountsOf(),
                }),
          title: tr.t("Billing.current.title"),
        },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            {
              description: `${tr.t("Billing.prices.perAccountNote")} (${String(paidWorkspaces)})`,
              label: tr.t("Billing.plan", { plan }),
            },
            h.div.class("flex flex-wrap items-center gap-2").children(
              !hasPortal &&
                uiButton(h, {
                  disabled: model.opening,
                  onPress: BillingCustomerMsg.ClickedOpenCheckout(),
                  size: "sm",
                  variant: "brand",
                }).children(
                  model.opening ? tr.t("Billing.payment.ordering") : tr.t("Billing.payment.order"),
                ),
              hasPortal &&
                uiButton(h, {
                  disabled: model.opening,
                  onPress: BillingCustomerMsg.ClickedOpenPortal(),
                  size: "sm",
                  variant: "outline",
                }).children(
                  icon(h, ExternalLink, "size-3.5"),
                  model.opening ? tr.t("Billing.current.managing") : tr.t("Billing.current.manage"),
                ),
            ),
          ),
          uiSettingsRow(
            h,
            {
              description:
                xCapCurrent !== null
                  ? formatUsdCents(h.props.locale, xCapCurrent)
                  : tr.t("Billing.meters.xIncluded"),
              htmlFor: "billing-x-cap",
              label: tr.t("Billing.meters.ceiling.x"),
            },
            h.form
              .on("submit", () => BillingCustomerMsg.SubmittedSpendCap({ group: "x" }), {
                preventDefault: true,
              })
              .class("flex items-center gap-2")
              .children(
                uiInput(h, {
                  className: "w-28",
                  id: "billing-x-cap",
                  onUpdate: (value) => BillingCustomerMsg.ChangedXCap({ value }),
                  placeholder: xCapCurrent === null ? "0" : String(xCapCurrent / 100),
                  type: "number",
                  value: model.xCapDollars,
                }),
                uiButton(h, {
                  disabled: model.savingCap || model.xCapDollars.trim() === "",
                  size: "xs",
                  type: "submit",
                  variant: "outline",
                }).children(tr.t("Billing.meters.ceiling.save")),
              ),
          ),
        ),
      ),
      requestEntries.length > 0 &&
        uiSettingsGroup(
          h,
          { title: tr.t("Contract.linksLabel") },
          uiListFrame(
            h,
            ...requestEntries.map(([id, line]) =>
              h.div
                .key(id)
                .class("flex min-h-15 items-center justify-between gap-3 px-4 py-3 text-ui")
                .children(
                  h.div
                    .class("flex flex-col gap-0.5")
                    .children(
                      h.span.class("font-medium text-foreground").children(line.kind),
                      h.span
                        .class("text-ui-xs text-ink-tertiary")
                        .children(DateTime.formatIsoDateUtc(line.receivedAt)),
                    ),
                  uiBadge(h, line.status, line.status === "refused" ? "destructive" : "secondary"),
                ),
            ),
          ),
        ),
    );
  },
});

const BillingMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryBillingCmd = Command.make(
  "Billing/Retry",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.all([
      BillingUI.Prices.invalidate({ input: {} }),
      BillingUI.Billed.invalidate({ key: WorkspaceId.make(workspaceId) }),
    ]).pipe(Effect.asVoid),
);

export const BillingPage = Html.component({
  message: BillingMsg,
  model: Schema.Struct({}),
  name: "BillingPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    billed: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: BillingUI.Billed,
    },
    prices: {
      args: () => ({ input: {} }),
      query: BillingUI.Prices,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryBillingCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.prices);
    const customerId = Option.match(AsyncResult.value(h.queries.billed), {
      onNone: () => WorkspaceId.make(h.props.workspaceId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => WorkspaceId.make(h.props.workspaceId),
          onSome: (s) => s.customerId ?? WorkspaceId.make(h.props.workspaceId),
        }),
    });
    const month = Option.match(AsyncResult.value(h.queries.today), {
      onNone: () => CalendarMonth.make("2026-01"),
      onSome: (day) => CalendarMonth.make(String(day).slice(0, 7)),
    });

    return uiSettingsPage(
      h,
      Option.match(AsyncResult.value(h.queries.prices), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.prices)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Billing.loadFailed",
                locale: h.props.locale,
                onRetry: BillingMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-32 w-full"),
        onSome: (value) =>
          h.div.class("flex flex-col gap-6").children(
            AsyncResult.isFailure(h.queries.prices) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Billing.loadFailed",
                locale: h.props.locale,
                onRetry: BillingMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            value._tag === "Metered"
              ? BillingCustomerPanel(h, {
                  key: `billing-customer-${customerId}-${month}`,
                  props: {
                    customerId,
                    locale: h.props.locale,
                    month,
                    workspaceId: h.props.workspaceId,
                  },
                })
              : uiSettingsGroup(
                  h,
                  { title: tr.t("Billing.off.title") },
                  uiSettingsCard(
                    h,
                    uiSettingsCardBody(
                      h,
                      h.p
                        .class("text-ui-xs text-ink-tertiary")
                        .children(tr.t("Billing.off.description")),
                    ),
                  ),
                ),
            // Mandatory French Code de la consommation contract links (L215-1-1 / L221-21) — BillingPage ONLY
            value._tag === "Metered" &&
              uiSettingsGroup(
                h,
                { title: tr.t("Contract.linksLabel") },
                uiSettingsCard(
                  h,
                  uiSettingsCardBody(
                    h,
                    h.div.class("flex flex-wrap items-center gap-2").children(
                      uiLinkButton(h, {
                        href: localizePath("/cancel", h.props.locale),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Billing.cancel.open")),
                      uiLinkButton(h, {
                        href: localizePath("/withdraw", h.props.locale),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Billing.withdraw.open")),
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
// Notifications Page (/notifications)
// ---------------------------------------------------------------------------

const NotificationsFailureSchema = Schema.Union([
  NotificationsUI.MarkAllRead.error,
  NotificationsUI.MarkRead.error,
]);

const NotificationsMsg = UiSchema.TaggedEnum({
  ChangedFilter: { filter: Schema.Literals(["all", "unread"]) },
  ClickedLoadMore: {},
  ClickedMarkAllRead: {},
  ClickedMarkOneRead: { noticeId: Schema.String },
  ClickedRetryMarkAll: { commandId: Schema.String },
  ClickedRetryRead: {},
  Done: {},
  Failed: {
    failure: NotificationsFailureSchema,
    noticeId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  },
});

const retryNotificationsCmd = Command.make(
  "Notifications/Retry",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => NotificationsUI.List.invalidate({ input: { userId: UserId.make(userId) } }),
);

export const NotificationsPage = Html.component({
  message: NotificationsMsg,
  model: Schema.Struct({
    failedNoticeId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(NotificationsFailureSchema),
    filter: Schema.Literals(["all", "unread"]),
    marking: Schema.Boolean,
  }),
  name: "NotificationsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    list: {
      args: ({ props }) => ({ input: { userId: UserId.make(props.userId) } }),
      query: NotificationsUI.List,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: () => ({ failedNoticeId: null, failure: null, filter: "all", marking: false }),
  update: {
    ChangedFilter: ($, { filter }) => $.evolve({ filter }),
    ClickedLoadMore: ($) => $.loadMore("list"),
    ClickedMarkAllRead: ($) =>
      $.model.marking
        ? $.model
        : $.evolve({ failedNoticeId: null, failure: null, marking: true }).run(
            NotificationsUI.MarkAllRead.make({
              input: { userId: UserId.make($.props.userId) },
            }).pipe(
              Command.match({
                onFailure: (failure) => NotificationsMsg.Failed({ failure, noticeId: null }),
                onSuccess: () => NotificationsMsg.Done(),
              }),
            ),
          ),
    ClickedMarkOneRead: ($, { noticeId }) =>
      $.evolve({ failedNoticeId: null, failure: null }).run(
        NotificationsUI.MarkRead.make({
          input: {
            noticeId: NoticeId.make(noticeId),
            userId: UserId.make($.props.userId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => NotificationsMsg.Failed({ failure, noticeId }),
            onSuccess: () => NotificationsMsg.Done(),
          }),
        ),
      ),
    ClickedRetryMarkAll: ($, { commandId }) => {
      if ($.model.marking) {
        return $.model;
      }

      const failedNoticeId = $.model.failedNoticeId;

      if (failedNoticeId !== null) {
        return $.evolve({ failedNoticeId: null, failure: null, marking: true }).run(
          NotificationsUI.MarkRead.make({
            commandId,
            input: {
              noticeId: NoticeId.make(failedNoticeId),
              userId: UserId.make($.props.userId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) =>
                NotificationsMsg.Failed({ failure, noticeId: failedNoticeId }),
              onSuccess: () => NotificationsMsg.Done(),
            }),
          ),
        );
      }

      return $.evolve({ failedNoticeId: null, failure: null, marking: true }).run(
        NotificationsUI.MarkAllRead.make({
          commandId,
          input: { userId: UserId.make($.props.userId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => NotificationsMsg.Failed({ failure, noticeId: null }),
            onSuccess: () => NotificationsMsg.Done(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryNotificationsCmd.make({ userId: $.props.userId }).pipe(Command.asNoop)),
    Done: ($) => $.evolve({ failedNoticeId: null, failure: null, marking: false }),
    Failed: ($, { failure, noticeId }) =>
      $.evolve({ failedNoticeId: noticeId ?? null, failure, marking: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const readFailure = readFailureOf(h.queries.list);
    const workspaceNameById = Option.match(AsyncResult.value(h.queries.workspaces), {
      onNone: () => new Map<string, string>(),
      onSome: ({ workspaces }) =>
        new Map<string, string>(workspaces.map((w) => [String(w.workspaceId), w.name])),
    });
    const channelNameById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => new Map<string, string>(),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => new Map<string, string>(),
          onSome: (r) => new Map(channelsOf(r).map((ch) => [ch.id, channelTitle(ch)])),
        }),
    });
    const formatNoticeTitle = (
      kind: { readonly _tag: string } & Record<string, unknown>,
      noticeWorkspaceId: string,
    ): string => {
      const workspace =
        workspaceNameById.get(noticeWorkspaceId) ?? tr.t("WorkspaceShell.pages.general");
      const rawAccountId =
        typeof kind["socialAccountId"] === "string" ? kind["socialAccountId"] : null;
      const channel =
        (rawAccountId !== null ? channelNameById.get(rawAccountId) : undefined) ??
        tr.t("Notices.unknownChannel");

      switch (kind._tag) {
        case "CommentsReceived":
          return tr.t("Notices.event.CommentsReceived", {
            count: typeof kind["count"] === "number" ? kind["count"] : 1,
            workspace,
          });
        case "MessagesReceived":
          return tr.t("Notices.event.MessagesReceived", {
            channel,
            count: typeof kind["count"] === "number" ? kind["count"] : 1,
            workspace,
          });
        case "PostPublished":
          return tr.t("Notices.event.PostPublished", { channel, workspace });
        case "PostUnconfirmed":
          return tr.t("Notices.event.PostUnconfirmed", { channel, workspace });
        case "PostFailed":
          return tr.t("Notices.event.PostFailed", {
            channel,
            reason: typeof kind["reason"] === "string" ? kind["reason"] : "",
            workspace,
          });
        case "PostApproved":
          return tr.t("Notices.event.PostApproved", {
            by: typeof kind["by"] === "string" ? kind["by"] : "member",
            workspace,
          });
        case "PostChangesRequested":
          return tr.t("Notices.event.PostChangesRequested", {
            by: typeof kind["by"] === "string" ? kind["by"] : "member",
            workspace,
          });
        case "PostCommented":
          return tr.t("Notices.event.PostCommented", {
            by: typeof kind["by"] === "string" ? kind["by"] : "member",
            workspace,
          });
        case "ChannelReconnectRequired":
          return tr.t("Notices.event.ChannelReconnectRequired", { channel, workspace });
        default:
          return kind._tag.replace(/([a-z])([A-Z])/gu, "$1 $2");
      }
    };

    const formatNoticeTime = (at: DateTime.Utc): string =>
      new Intl.DateTimeFormat(h.props.locale === "fr" ? "fr-FR" : "en-US", {
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
      }).format(DateTime.toDateUtc(at));

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: uiToggleGroup(h, {
          ariaLabel: tr.t("WorkspaceShell.pages.notifications"),
          items: [
            { label: tr.t("WorkspaceShell.pages.notifications"), value: "all" },
            { label: tr.t("Notices.page.unread"), value: "unread" },
          ],
          key: "notifications-filter",
          onChange: (values) =>
            NotificationsMsg.ChangedFilter({
              filter: values[0] === "unread" ? "unread" : "all",
            }),
          value: [model.filter],
          variant: "pill",
        }),
        right: uiButton(h, {
          disabled: model.marking,
          onPress: NotificationsMsg.ClickedMarkAllRead(),
          size: "xs",
          variant: "outline",
        }).children(icon(h, CheckCheck, "size-3.5"), tr.t("Notices.page.markAllRead")),
      }),
      model.failure !== null &&
        h.div.class("p-4 pb-0").children(
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => NotificationsMsg.ClickedRetryMarkAll({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.list), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.list)
            ? h.div.class("p-4").children(
                readFailureAlert(h, readFailure, {
                  fallbackKey: "Notices.page.loadFailed",
                  locale: h.props.locale,
                  onRetry: NotificationsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              )
            : h.div.class("p-4").children(uiSkeleton(h, "h-24 w-full")),
        onSome: (page) => {
          const items = model.filter === "unread" ? page.items.filter((n) => !n.read) : page.items;

          return h.div.class("flex flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.list) &&
              h.div.class("p-4 pb-0").children(
                readFailureAlert(h, readFailure, {
                  fallbackKey: "Notices.page.loadFailed",
                  locale: h.props.locale,
                  onRetry: NotificationsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              ),
            items.length === 0
              ? h.div.class("p-6").children(uiEmptyState(h, { title: tr.t("Notices.page.empty") }))
              : uiDataList(h, {
                  ariaLabel: tr.t("WorkspaceShell.pages.notifications"),
                  children: items.map((n) =>
                    uiDataRow(h, {
                      ...(!n.read
                        ? { onOpen: NotificationsMsg.ClickedMarkOneRead({ noticeId: n.noticeId }) }
                        : {}),
                      rowKey: n.noticeId,
                      timestamp: formatNoticeTime(n.issuedAt),
                      title: formatNoticeTitle(n.kind, n.workspaceId),
                      tone: n.read ? "neutral" : "brand",
                      trailing: !n.read
                        ? h.span
                            .class(
                              "inline-flex h-5 shrink-0 items-center rounded-full bg-brand-tint px-2 text-xs font-medium text-brand-text",
                            )
                            .children(tr.t("Notices.page.unread"))
                        : undefined,
                    }),
                  ),
                  className: "pt-1.5",
                }),
            page.more._tag === "Available" &&
              h.div.class("flex justify-center pb-4").children(
                uiButton(h, {
                  disabled: h.queries.list.waiting,
                  onPress: NotificationsMsg.ClickedLoadMore(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("InboxList.showMore")),
              ),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Video Studio Editor Page (/editor)
// ---------------------------------------------------------------------------

const StudioClipItemSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["media", "title", "circle", "rectangle"]),
  label: Schema.String,
  lengthSeconds: Schema.Int,
  mediaId: Schema.NullOr(Schema.String),
});

type StudioClipItem = typeof StudioClipItemSchema.Type;

const buildStudioEdit = (clips: readonly StudioClipItem[]) => {
  let cursor = 0;
  const built = clips.map((item) => {
    const start = cursor;

    cursor += item.lengthSeconds;

    if (item.kind === "title") {
      return textClipOf(item.label, start);
    }

    if (item.kind === "circle" || item.kind === "rectangle") {
      return figureClipOf(item.kind, start);
    }

    return {
      asset: {
        src: mediaRefOf(item.mediaId ?? ""),
        type: "image" as const,
      },
      length: item.lengthSeconds,
      start,
    };
  });

  return renderedOf(emptyEdit(built));
};

const StudioMsg = UiSchema.TaggedEnum({
  AddedClip: { item: StudioClipItemSchema },
  AllocatedGenerationId: { generationId: Schema.String },
  ChangedAspect: { aspect: Aspect },
  ChangedTitleText: { value: Schema.String },
  ClickedAddFigure: { kind: Schema.Literals(["circle", "rectangle"]) },
  ClickedAddMedia: { label: Schema.String, mediaId: Schema.String },
  ClickedAddTitle: {},
  ClickedClearDraft: {},
  ClickedLoadMoreMedia: {},
  ClickedRemoveClip: { id: Schema.String },
  ClickedRender: {},
  ClickedRetryMedia: {},
  ClickedRetryRender: { commandId: Schema.String },
  LoadedDraft: { restored: Schema.Boolean },
  RenderFailed: { error: AssistantUI.RequestGeneration.error },
  RenderStarted: { generationId: Schema.String },
});

const retryStudioMediaCmd = Command.make("Studio/RetryMedia", {}, () =>
  MediaUI.List.invalidate({ input: {} }),
);

const loadStudioDraftCmd = Command.make(
  "Studio/LoadDraft",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) =>
    Effect.sync(() =>
      StudioMsg.LoadedDraft({
        restored: Option.isSome(readDraft({ userId, workspaceId })),
      }),
    ),
);

const saveStudioDraftCmd = Command.make(
  "Studio/SaveDraft",
  {
    args: Schema.Struct({
      clips: Schema.Array(StudioClipItemSchema),
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ clips, userId, workspaceId }) =>
    Effect.sync(() => {
      if (clips.length === 0) {
        clearDraft({ userId, workspaceId });
      } else {
        writeDraft({ userId, workspaceId }, buildStudioEdit(clips));
      }
    }),
);

const StudioGenerationProgress = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "StudioGenerationProgress",
  props: Schema.Struct({
    generationId: GenerationId,
    locale: Schema.Literals(["en", "fr"]),
  }),
  queries: {
    progress: {
      args: ({ props }) => ({ key: props.generationId }),
      query: AssistantUI.Progress,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    Option.match(AsyncResult.value(h.queries.progress), {
      onNone: () => uiSkeleton(h, "h-12 w-full"),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => uiBadge(h, "Queued", "secondary"),
          onSome: (state) =>
            uiAlert(h, {
              description: `Generation ${h.props.generationId}: ${state.status}`,
              title: "Render status",
            }),
        }),
    }),
});

export const StudioEditorPage = Html.component({
  message: StudioMsg,
  model: Schema.Struct({
    activeGenerationId: Schema.NullOr(GenerationId),
    aspect: Aspect,
    clips: Schema.Array(StudioClipItemSchema),
    failure: Schema.NullOr(AssistantUI.RequestGeneration.error),
    nextClipSeq: Schema.Int,
    pendingGenerationId: Schema.NullOr(Schema.String),
    rendering: Schema.Boolean,
    restoredDraft: Schema.Boolean,
    titleText: Schema.String,
  }),
  name: "StudioEditorPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    media: {
      args: () => ({ input: {} }),
      query: MediaUI.List,
    },
  },
}).make({
  init: ($) =>
    $.set({
      activeGenerationId: null,
      aspect: "16:9",
      clips: [],
      failure: null,
      nextClipSeq: 1,
      pendingGenerationId: null,
      rendering: false,
      restoredDraft: false,
      titleText: "",
    }).run(loadStudioDraftCmd.make({ userId: $.props.userId, workspaceId: $.props.workspaceId })),
  update: {
    AddedClip: ($, { item }) => {
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1, titleText: "" }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    AllocatedGenerationId: ($, { generationId }) => {
      const edit = buildStudioEdit($.model.clips);
      const assetIds = $.model.clips.flatMap((c) =>
        c.mediaId === null ? [] : [MediaAssetId.make(c.mediaId)],
      );

      return $.evolve({ pendingGenerationId: generationId, rendering: true }).run(
        AssistantUI.RequestGeneration.make({
          input: {
            brief: {
              _tag: "Slideshow",
              aspect: $.model.aspect,
              plan: { _tag: "Edit", assetIds, edit },
            },
            generationId: GenerationId.make(generationId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StudioMsg.RenderFailed({ error }),
            onSuccess: () => StudioMsg.RenderStarted({ generationId }),
          }),
        ),
      );
    },
    ChangedAspect: ($, { aspect }) => $.evolve({ aspect }),
    ChangedTitleText: ($, { value }) => $.evolve({ titleText: value }),
    ClickedAddFigure: ($, { kind }) => {
      const item: StudioClipItem = {
        id: `clip_${String($.model.nextClipSeq)}`,
        kind,
        label: kind === "circle" ? "Circle shape" : "Rectangle shape",
        lengthSeconds: 4,
        mediaId: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1 }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedAddMedia: ($, { label, mediaId }) => {
      const item: StudioClipItem = {
        id: `clip_${String($.model.nextClipSeq)}`,
        kind: "media",
        label,
        lengthSeconds: 4,
        mediaId,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1 }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedAddTitle: ($) => {
      const text = $.model.titleText.trim();

      if (text === "") {
        return $.model;
      }

      const item: StudioClipItem = {
        id: `clip_${String($.model.nextClipSeq)}`,
        kind: "title",
        label: text,
        lengthSeconds: 3,
        mediaId: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1, titleText: "" }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedClearDraft: ($) =>
      $.evolve({ clips: [], restoredDraft: false }).run(
        saveStudioDraftCmd
          .make({ clips: [], userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      ),
    ClickedLoadMoreMedia: ($) => $.loadMore("media"),
    ClickedRemoveClip: ($, { id }) => {
      const clips = $.model.clips.filter((c) => c.id !== id);

      return $.evolve({ clips }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedRender: ($) => {
      if ($.model.rendering || $.model.clips.length === 0) {
        return $.model;
      }

      return $.evolve({ failure: null, rendering: true }).run(
        AllocateIdCommand.make({ prefix: "gen" }).pipe(
          Command.map((generationId) => StudioMsg.AllocatedGenerationId({ generationId })),
        ),
      );
    },
    ClickedRetryMedia: ($) => $.run(retryStudioMediaCmd.make().pipe(Command.asNoop)),
    ClickedRetryRender: ($, { commandId }) => {
      if ($.model.pendingGenerationId === null) {
        return $.model;
      }

      const edit = buildStudioEdit($.model.clips);
      const assetIds = $.model.clips.flatMap((c) =>
        c.mediaId === null ? [] : [MediaAssetId.make(c.mediaId)],
      );

      return $.evolve({ failure: null, rendering: true }).run(
        AssistantUI.RequestGeneration.make({
          commandId,
          input: {
            brief: {
              _tag: "Slideshow",
              aspect: $.model.aspect,
              plan: { _tag: "Edit", assetIds, edit },
            },
            generationId: GenerationId.make($.model.pendingGenerationId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StudioMsg.RenderFailed({ error }),
            onSuccess: () =>
              StudioMsg.RenderStarted({ generationId: $.model.pendingGenerationId ?? "" }),
          }),
        ),
      );
    },
    LoadedDraft: ($, { restored }) => $.evolve({ restoredDraft: restored }),
    RenderFailed: ($, { error }) => $.evolve({ failure: error, rendering: false }),
    RenderStarted: ($, { generationId }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        activeGenerationId: GenerationId.make(generationId),
        failure: null,
        pendingGenerationId: null,
        rendering: false,
      }).run(
        ShowToastCommand.make({
          id: "studio-render-started",
          title: tr.t("Studio.exportedToast"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex w-full max-w-5xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StudioMsg.ClickedRetryRender({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      model.activeGenerationId !== null &&
        StudioGenerationProgress(h, {
          key: `studio-progress-${model.activeGenerationId}`,
          props: { generationId: model.activeGenerationId, locale: h.props.locale },
        }),
      h.div.class("grid grid-cols-1 gap-4 lg:grid-cols-3").children(
        uiCard(h, "lg:col-span-2").children(
          h.div.class("flex flex-wrap items-center justify-between gap-2").children(
            h.div
              .class("flex items-center gap-2")
              .children(
                icon(h, Film, "size-4 text-brand"),
                h.h2
                  .class("text-sm font-medium text-foreground")
                  .children(tr.t("WorkspaceShell.pages.editor")),
              ),
            h.div.class("flex items-center gap-2").children(
              uiNativeSelect(h, {
                ariaLabel: "Aspect ratio",
                className: "w-24",
                onChange: (value) =>
                  StudioMsg.ChangedAspect({
                    aspect: value === "9:16" ? "9:16" : value === "1:1" ? "1:1" : "16:9",
                  }),
                options: [
                  { label: "16:9", value: "16:9" },
                  { label: "9:16", value: "9:16" },
                  { label: "1:1", value: "1:1" },
                ],
                value: model.aspect,
              }),
              uiButton(h, {
                disabled: model.clips.length === 0,
                onPress: StudioMsg.ClickedClearDraft(),
                size: "sm",
                variant: "outline",
              }).children("Clear"),
              uiButton(h, {
                disabled: model.rendering || model.clips.length === 0,
                onPress: StudioMsg.ClickedRender(),
                size: "sm",
                variant: "brand",
              }).children(model.rendering ? tr.t("Studio.exporting") : tr.t("Studio.export")),
            ),
          ),
          h.div.class("mt-3 flex flex-wrap items-end gap-2").children(
            h.div.class("flex min-w-44 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "studio-title-clip")
                .class(labelClasses)
                .children("Add title clip"),
              uiInput(h, {
                id: "studio-title-clip",
                onUpdate: (value) => StudioMsg.ChangedTitleText({ value }),
                placeholder: "Slide headline",
                type: "text",
                value: model.titleText,
              }),
            ),
            uiButton(h, {
              onPress: StudioMsg.ClickedAddTitle(),
              size: "sm",
              variant: "outline",
            }).children(icon(h, Plus, "size-3.5"), "Title"),
            uiButton(h, {
              onPress: StudioMsg.ClickedAddFigure({ kind: "rectangle" }),
              size: "sm",
              variant: "outline",
            }).children(tr.t("Studio.addRectangle")),
            uiButton(h, {
              onPress: StudioMsg.ClickedAddFigure({ kind: "circle" }),
              size: "sm",
              variant: "outline",
            }).children(tr.t("Studio.addCircle")),
          ),
          h.div.class("mt-4").children(
            model.clips.length === 0
              ? uiEmptyState(h, {
                  description: tr.t("Studio.addFilesDescription"),
                  title: "Timeline is empty",
                })
              : uiListFrame(
                  h,
                  ...model.clips.map((clip, index) =>
                    h.div
                      .key(clip.id)
                      .class("flex items-center justify-between gap-2 px-4 py-2.5 text-xs")
                      .children(
                        h.div
                          .class("flex items-center gap-2")
                          .children(
                            uiBadge(h, `#${String(index + 1)}`, "secondary"),
                            h.span.class("font-medium text-foreground").children(clip.label),
                            h.span
                              .class("font-mono text-muted-foreground")
                              .children(`${String(clip.lengthSeconds)}s`),
                          ),
                        uiButton(h, {
                          ariaLabel: "Remove clip",
                          onPress: StudioMsg.ClickedRemoveClip({ id: clip.id }),
                          size: "xs",
                          variant: "ghost",
                        }).children(icon(h, Trash2, "size-3.5")),
                      ),
                  ),
                ),
          ),
        ),
        uiCard(h).children(
          h.h2
            .class("mb-3 text-sm font-medium text-foreground")
            .children(tr.t("Studio.addFilesTitle")),
          AsyncResult.isFailure(h.queries.media) &&
            readFailureAlert(h, readFailureOf(h.queries.media), {
              fallbackKey: "Media.library.loadFailed",
              locale: h.props.locale,
              onRetry: StudioMsg.ClickedRetryMedia(),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          Option.match(AsyncResult.value(h.queries.media), {
            onNone: () =>
              AsyncResult.isFailure(h.queries.media) ? null : uiSkeleton(h, "h-24 w-full"),
            onSome: (page) =>
              page.items.length === 0
                ? uiEmptyState(h, { title: tr.t("Media.library.emptyTitle") })
                : h.div.class("flex flex-col gap-2").children(
                    uiListFrame(
                      h,
                      ...page.items.map((asset) =>
                        h.div
                          .key(asset.assetId)
                          .class("flex items-center justify-between gap-2 px-3 py-2 text-xs")
                          .children(
                            h.span
                              .class("truncate text-foreground")
                              .children(`${asset.contentType} · ${asset.assetId}`),
                            uiButton(h, {
                              onPress: StudioMsg.ClickedAddMedia({
                                label: `${asset.contentType} · ${asset.assetId}`,
                                mediaId: asset.assetId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children("Add"),
                          ),
                      ),
                    ),
                    page.more._tag === "Available" &&
                      uiButton(h, {
                        disabled: h.queries.media.waiting,
                        onPress: StudioMsg.ClickedLoadMoreMedia(),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Media.library.loadMore")),
                  ),
          }),
        ),
      ),
    );
  },
});
