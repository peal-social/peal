import { Array as Arr, DateTime, Effect, Option, Order, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  CheckCheck,
  ExternalLink,
  Film,
  Image,
  MessageSquare,
  Music,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide";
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
import {
  emptyMediaIllustration,
  emptyNotificationsIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiCheckbox,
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
  uiSettingsTitle,
  uiSkeleton,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiDataGroup, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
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
import { ladderOf, nextAccountOf, priced } from "#billing/ladder.ts";
import { LoadStudioDraftCommand, SaveStudioDraftCommand } from "#browser/storage-commands.ts";
import { channelsOf } from "#channels/accounts.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { mediaOfRow } from "#media/media.ts";
import { localizePath } from "#routes.ts";
import { relayedAddressOf, relayedSourceOf, upstreamAddressOf } from "#studio/asset-relay.ts";
import { captionClipOf, captionsLackSource } from "#studio/captions.ts";
import { draftOf, storedDraftOf } from "#studio/draft.ts";
import {
  clipOfMedia,
  clipPreviewOf,
  emptyEdit,
  hasClips,
  imageAspectOf,
  laidEnd,
  mediaIdAt,
  mediaIdOfRef,
  mediaIdsOf,
  mediaRefOf,
  playedSecondsOf,
  previewOf,
  promptedFilmOf,
  promptedImageOf,
  promptedVoiceOf,
  renderedOf,
  storedOf,
  textClipOf,
  waitsToBeGenerated,
} from "#studio/edit-document.ts";
import type { StudioClip, StudioEdit } from "#studio/edit-document.ts";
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
    Effect.all(
      [
        BillingUI.Standing.invalidate({ key: customerId }),
        BillingUI.Usage.invalidate({ key: periodId(customerId, month) }),
        BillingUI.ContractRequests.invalidate({ key: customerId }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

const openCheckoutHttpCmd = Command.make(
  "Billing/OpenCheckoutHttp",
  {
    args: Schema.Struct({
      customerId: WorkspaceId,
      locale: Schema.Literals(["en", "fr"]),
      origin: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ customerId, locale, origin, workspaceId }) => {
    const tr = createTranslator(locale);

    return Effect.gen(function* runCheckout() {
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
      origin: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ customerId, locale, origin, workspaceId }) => {
    const tr = createTranslator(locale);

    return Effect.gen(function* runPortal() {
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

export const BillingCustomerPanel = Html.component({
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
    origin: Schema.String,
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
              origin: $.props.origin,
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
              origin: $.props.origin,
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
    const currentChargePrice = priced(currentCharge);
    const ladderRows = ladderOf();
    const nextAccount = nextAccountOf(connected);
    const freeAccounts = freeAccountsOf();
    const xCapCurrent = Option.isSome(standingState) ? standingState.value.spendCaps.x : null;
    const requestEntries = Option.isSome(requestsState)
      ? Object.entries(requestsState.value.requests)
      : [];

    const nextAccountSummary =
      nextAccount.price.excluded === 0
        ? tr.t("Billing.month.nextAccountFree", {
            free: freeAccounts,
            position: nextAccount.position,
          })
        : tr.t("Billing.month.nextAccount", {
            included: formatUsdCents(h.props.locale, nextAccount.price.included),
            position: nextAccount.position,
            price: formatUsdCents(h.props.locale, nextAccount.price.excluded),
            rate: rateCard.displayVatRate,
          });

    const monthEstimateSummary =
      standing === "payAsYouGo"
        ? tr.t("Billing.month.estimatePaying", {
            estimate: formatUsdCents(h.props.locale, currentChargePrice.excluded),
            included: formatUsdCents(h.props.locale, currentChargePrice.included),
            rate: rateCard.displayVatRate,
          })
        : tr.t("Billing.month.estimateFree", {
            estimate: formatUsdCents(h.props.locale, currentChargePrice.excluded),
            included: formatUsdCents(h.props.locale, currentChargePrice.included),
            rate: rateCard.displayVatRate,
          });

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
          value: `${String(connected)} / ${String(freeAccounts)}`,
        }),
        uiMetricTile(h, {
          label: `${tr.t("Billing.usage.title")} (${h.props.month})`,
          tone: "neutral",
          value: formatUsdCents(h.props.locale, currentChargePrice.excluded),
        }),
      ),
      uiSettingsGroup(
        h,
        {
          description:
            standing === "payAsYouGo"
              ? tr.t("Billing.current.perAccount", { free: freeAccounts })
              : tr.t("Billing.payment.description", {
                  ceiling: rateCard.unverifiedCeiling,
                  free: freeAccounts,
                }),
          title: tr.t("Billing.current.title"),
        },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            {
              description: `${monthEstimateSummary} (${String(paidWorkspaces)})`,
              label: tr.t("Billing.plan", { plan }),
            },
            h.div.class("flex flex-wrap items-center gap-2").children(
              !hasPortal &&
                uiButton(h, {
                  disabled: model.opening,
                  onPress: BillingCustomerMsg.ClickedOpenCheckout(),
                  variant: "brand",
                }).children(
                  model.opening ? tr.t("Billing.payment.ordering") : tr.t("Billing.payment.order"),
                ),
              hasPortal &&
                uiButton(h, {
                  disabled: model.opening,
                  onPress: BillingCustomerMsg.ClickedOpenPortal(),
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
      uiSettingsGroup(
        h,
        {
          description: tr.t("Billing.ladder.description"),
          title: tr.t("Billing.ladder.title"),
        },
        uiSettingsCard(
          h,
          uiTable(
            h,
            { containerClassName: "rounded-none border-0 shadow-none" },
            h.caption.class("sr-only").children(tr.t("Billing.ladder.caption")),
            uiTableHeader(
              h,
              uiTableRow(
                h,
                undefined,
                uiTableHead(h, undefined, tr.t("Billing.ladder.accounts")),
                uiTableHead(h, "text-right", tr.t("Billing.ladder.price")),
                uiTableHead(
                  h,
                  "text-right",
                  tr.t("Billing.ladder.priceIncluded", { rate: rateCard.displayVatRate }),
                ),
              ),
            ),
            uiTableBody(
              h,
              ...ladderRows.map((row) => {
                const isNextBand =
                  nextAccount.position >= row.from &&
                  (row.to === null || nextAccount.position <= row.to);
                const bandLabel =
                  row.to === null
                    ? tr.t("Billing.ladder.from", { from: row.from })
                    : tr.t("Billing.ladder.band", { from: row.from, to: row.to });
                const priceExcluded =
                  row.monthly.excluded === 0
                    ? tr.t("Billing.ladder.free")
                    : formatUsdCents(h.props.locale, row.monthly.excluded);
                const priceIncluded =
                  row.monthly.included === 0
                    ? tr.t("Billing.ladder.free")
                    : formatUsdCents(h.props.locale, row.monthly.included);

                return uiTableRow(
                  h,
                  isNextBand ? "bg-brand-tint/40 font-medium" : undefined,
                  uiTableCell(h, undefined, bandLabel),
                  uiTableCell(h, "text-right font-mono", priceExcluded),
                  uiTableCell(h, "text-right font-mono text-ink-tertiary", priceIncluded),
                ).key(`ladder-${String(row.from)}`);
              }),
            ),
          ),
          uiSettingsCardBody(
            h,
            h.p.class("text-ui-xs font-medium text-foreground").children(nextAccountSummary),
            h.p.class("text-ui-xs leading-relaxed text-ink-tertiary").children(
              tr.t("Billing.ladder.dayRule", {
                after: rateCard.daysPerMonth + 1,
                days: rateCard.daysPerMonth,
              }),
            ),
            h.p
              .class("text-ui-xs leading-relaxed text-ink-tertiary")
              .children(tr.t("Billing.ladder.vatNote")),
            h.p
              .class("text-ui-xs leading-relaxed text-ink-tertiary")
              .children(tr.t("Billing.prices.perAccountNote")),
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
    Effect.all(
      [
        BillingUI.Prices.invalidate({ input: {} }),
        BillingUI.Billed.invalidate({ key: WorkspaceId.make(workspaceId) }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

export const BillingPage = Html.component({
  message: BillingMsg,
  model: Schema.Struct({}),
  name: "BillingPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    origin: Schema.String,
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
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.billing") }),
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
                    origin: h.props.origin,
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

const NotificationsOrderSchema = Schema.Literals(["newest", "oldest"]);

const NotificationsMsg = UiSchema.TaggedEnum({
  ChangedFilter: { filter: Schema.Literals(["all", "unread"]) },
  ChangedOrder: { order: NotificationsOrderSchema },
  ClickedLoadMore: {},
  ClickedMarkAllRead: {},
  ClickedMarkOneRead: { noticeId: Schema.String },
  ClickedRetryMarkAll: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedDisplayPopover: {},
  Done: {},
  Failed: {
    failure: NotificationsFailureSchema,
    noticeId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  },
  OpenedDisplayPopover: {},
});

const retryNotificationsCmd = Command.make(
  "Notifications/Retry",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => NotificationsUI.List.invalidate({ input: { userId: UserId.make(userId) } }),
);

export const NotificationsPage = Html.component({
  message: NotificationsMsg,
  model: Schema.Struct({
    displayPopoverOpen: Schema.Boolean,
    failedNoticeId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(NotificationsFailureSchema),
    filter: Schema.Literals(["all", "unread"]),
    marking: Schema.Boolean,
    order: NotificationsOrderSchema,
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
  restore: (model) => ({ ...model, displayPopoverOpen: false, marking: false }),
}).make({
  init: () => ({
    displayPopoverOpen: false,
    failedNoticeId: null,
    failure: null,
    filter: "all",
    marking: false,
    order: "newest" as const,
  }),
  update: {
    ChangedFilter: ($, { filter }) => $.evolve({ filter }),
    ChangedOrder: ($, { order }) => $.evolve({ order }),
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
    ClosedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: false }),
    Done: ($) => $.evolve({ failedNoticeId: null, failure: null, marking: false }),
    Failed: ($, { failure, noticeId }) =>
      $.evolve({ failedNoticeId: noticeId ?? null, failure, marking: false }),
    OpenedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: true }),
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
        left: [
          uiToggleGroup(h, {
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
        ],
        right: [
          IconPopover(h, {
            key: "notifications-display-popover",
            onEmit: {
              RequestedClose: () => NotificationsMsg.ClosedDisplayPopover(),
              RequestedOpen: () => NotificationsMsg.OpenedDisplayPopover(),
            },
            props: {
              align: "end",
              className: "w-72 p-3",
              label: tr.t("Lists.display"),
              marked: model.order !== "newest",
              open: model.displayPopoverOpen,
            },
            slots: {
              content: h.div.class("flex flex-col gap-1.5").children(
                h.span
                  .class("text-ui-xs font-medium text-ink-tertiary")
                  .children(tr.t("Lists.ordering")),
                uiToggleGroup(h, {
                  ariaLabel: tr.t("Lists.ordering"),
                  items: [
                    { label: tr.t("Lists.orderNewest"), value: "newest" },
                    { label: tr.t("Lists.orderOldest"), value: "oldest" },
                  ],
                  key: "notifications-display-order",
                  onChange: (values) =>
                    NotificationsMsg.ChangedOrder({
                      order: values[0] === "oldest" ? "oldest" : "newest",
                    }),
                  value: [model.order],
                }),
              ),
              icon: icon(h, SlidersHorizontal, "size-3.5"),
            },
          }),
          uiButton(h, {
            disabled: model.marking,
            onPress: NotificationsMsg.ClickedMarkAllRead(),
            size: "xs",
            variant: "ghost",
          }).children(icon(h, CheckCheck, "size-3.5"), tr.t("Notices.page.markAllRead")),
        ],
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
          const filtered =
            model.filter === "unread" ? page.items.filter((n) => !n.read) : page.items;
          const byIssued = Order.combine(
            Order.mapInput(Order.Number, (n: (typeof filtered)[number]) =>
              DateTime.toEpochMillis(n.issuedAt),
            ),
            Order.mapInput(Order.String, (n: (typeof filtered)[number]) => n.noticeId),
          );
          const items = Arr.sort(
            filtered,
            model.order === "oldest" ? byIssued : Order.flip(byIssued),
          );
          const unreadItems = items.filter((n) => !n.read);
          const readItems = items.filter((n) => n.read);
          const renderNoticeRow = (n: (typeof items)[number]) =>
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
            });
          const groupedRows =
            model.filter === "all" && unreadItems.length > 0 && readItems.length > 0
              ? [
                  uiDataGroup(h, {
                    children: unreadItems.map(renderNoticeRow),
                    header: {
                      count: unreadItems.length,
                      title: tr.t("Notices.page.unread"),
                      tone: "brand",
                    },
                    id: "notices-group-unread",
                  }),
                  uiDataGroup(h, {
                    children: readItems.map(renderNoticeRow),
                    header: {
                      count: readItems.length,
                      title: tr.t("WorkspaceShell.pages.notifications"),
                      tone: "neutral",
                    },
                    id: "notices-group-read",
                  }),
                ]
              : items.map(renderNoticeRow);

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
              ? h.div.class("p-6").children(
                  uiEmptyState(h, {
                    illustration: emptyNotificationsIllustration(h),
                    title: tr.t("Notices.page.empty"),
                  }),
                )
              : uiDataList(h, {
                  ariaLabel: tr.t("WorkspaceShell.pages.notifications"),
                  children: groupedRows,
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

const STUDIO_GEIST_FONT_URL = "https://fonts.gstatic.com/s/geist/v4/gyByhwUxId8gMEwcGFWNOITd.woff2";

const StudioClipKindSchema = Schema.Literals([
  "media",
  "title",
  "circle",
  "rectangle",
  "caption",
  "aiImage",
  "aiVoice",
  "aiFilm",
]);

const StudioMediaKindSchema = Schema.Literals(["audio", "image", "video"]);

const StudioAiKindSchema = Schema.Literals(["aiImage", "aiVoice", "aiFilm"]);

const StudioMediaFileSchema = Schema.Struct({
  durationMs: Schema.NullOr(Schema.Finite),
  id: Schema.String,
  kind: Schema.Literals(["audio", "document", "image", "video"]),
  label: Schema.String,
});

const StudioClipItemSchema = Schema.Struct({
  alias: Schema.NullOr(Schema.String),
  captionSource: Schema.NullOr(Schema.String),
  id: Schema.String,
  kind: StudioClipKindSchema,
  label: Schema.String,
  lengthSeconds: Schema.Finite,
  mediaId: Schema.NullOr(Schema.String),
  mediaKind: Schema.NullOr(StudioMediaKindSchema),
  prompt: Schema.NullOr(Schema.String),
});

type StudioClipItem = typeof StudioClipItemSchema.Type;
type StudioAiKind = typeof StudioAiKindSchema.Type;
type StudioMediaKind = typeof StudioMediaKindSchema.Type;

const isSafePreviewUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" &&
  (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("/"));

const studioFontCssSource = (origin: string): string =>
  relayedSourceOf(`url("${STUDIO_GEIST_FONT_URL}")`, origin);

const isAudioItem = (item: StudioClipItem): boolean =>
  item.kind === "aiVoice" || (item.kind === "media" && item.mediaKind === "audio");

const expectedMediaKindOfAi = (kind: StudioAiKind): StudioMediaKind =>
  kind === "aiImage" ? "image" : kind === "aiVoice" ? "audio" : "video";

const clipFromItem = (item: StudioClipItem, start: number): StudioClip | null => {
  switch (item.kind) {
    case "title":
      return { ...textClipOf(item.label, start), length: item.lengthSeconds };

    case "circle":
    case "rectangle":
      return { ...figureClipOf(item.kind, start), length: item.lengthSeconds };

    case "aiImage": {
      const base = promptedImageOf(item.prompt ?? item.label, start);

      return {
        ...base,
        asset:
          base.asset.type === "image" && item.mediaId !== null
            ? { ...base.asset, src: mediaRefOf(item.mediaId) }
            : base.asset,
        length: item.lengthSeconds,
      };
    }

    case "aiVoice": {
      const base = promptedVoiceOf(item.prompt ?? item.label, start);

      return {
        ...base,
        alias: item.alias ?? item.id,
        asset:
          base.asset.type === "audio" && item.mediaId !== null
            ? { ...base.asset, src: mediaRefOf(item.mediaId) }
            : base.asset,
        length: item.lengthSeconds,
      };
    }

    case "aiFilm": {
      const base = promptedFilmOf(item.prompt ?? item.label, start);

      return {
        ...base,
        alias: item.alias ?? item.id,
        asset:
          base.asset.type === "video" && item.mediaId !== null
            ? { ...base.asset, src: mediaRefOf(item.mediaId) }
            : base.asset,
        length: item.lengthSeconds,
      };
    }

    case "media": {
      if (item.mediaId === null) {
        return null;
      }

      const clip = clipOfMedia(
        {
          durationMs: Math.round(item.lengthSeconds * 1000),
          id: item.mediaId,
          kind: item.mediaKind ?? "image",
        },
        start,
      );

      if (clip === null) {
        return null;
      }

      return item.alias === null ? clip : { ...clip, alias: item.alias };
    }

    case "caption":
      return null;
  }
};

const buildStudioEdit = (
  clips: readonly StudioClipItem[],
  aspect: Aspect,
  origin: string,
): StudioEdit => {
  let visualCursor = 0;
  let audioCursor = 0;
  const visualClips: StudioClip[] = [];
  const audioClips: StudioClip[] = [];
  const captionItems: StudioClipItem[] = [];

  for (const item of clips) {
    if (item.kind === "caption") {
      captionItems.push(item);
      continue;
    }

    if (isAudioItem(item)) {
      const built = clipFromItem(item, audioCursor);

      if (built !== null) {
        audioClips.push(built);
        audioCursor = Math.round((audioCursor + item.lengthSeconds) * 10) / 10;
      }
    } else {
      const built = clipFromItem(item, visualCursor);

      if (built !== null) {
        visualClips.push(built);
        visualCursor = Math.round((visualCursor + item.lengthSeconds) * 10) / 10;
      }
    }
  }

  const contentTracks: StudioEdit["timeline"]["tracks"] = [
    ...(visualClips.length > 0 ? [{ clips: visualClips }] : []),
    ...(audioClips.length > 0 ? [{ clips: audioClips }] : []),
  ];

  const base = emptyEdit([]);
  const baseEdit: StudioEdit = {
    ...base,
    output: { ...base.output, aspectRatio: aspect },
    timeline: {
      ...base.timeline,
      tracks: contentTracks.length > 0 ? contentTracks : [{ clips: [] }],
    },
  };

  const allContentClips = contentTracks.flatMap((track) => track.clips);
  const captionClips: StudioClip[] = [];

  for (const item of captionItems) {
    const aliasName =
      item.captionSource !== null && item.captionSource.startsWith("alias://")
        ? item.captionSource.slice("alias://".length)
        : null;
    const matchedSource =
      aliasName === null ? undefined : allContentClips.find((clip) => clip.alias === aliasName);
    const captionClip =
      matchedSource !== undefined
        ? captionClipOf(emptyEdit([matchedSource]))
        : aliasName !== null
          ? captionClipOf(
              emptyEdit([
                {
                  alias: aliasName,
                  asset: { src: mediaRefOf("0"), type: "audio" },
                  length: item.lengthSeconds,
                  start: 0,
                },
              ]),
            )
          : captionClipOf(baseEdit);

    if (captionClip !== null) {
      captionClips.push(captionClip);
    }
  }

  const tracks =
    captionClips.length > 0
      ? [{ clips: captionClips }, ...contentTracks]
      : baseEdit.timeline.tracks;

  const needsFont = clips.some((item) => item.kind === "title" || item.kind === "caption");
  const canonicalFont = upstreamAddressOf(relayedAddressOf(STUDIO_GEIST_FONT_URL, origin), origin);

  return {
    ...baseEdit,
    timeline: {
      ...baseEdit.timeline,
      ...(needsFont ? { fonts: [{ src: canonicalFont }] } : {}),
      tracks,
    },
  };
};

const prepareStoredEdit = (edit: StudioEdit, origin: string): StudioEdit =>
  storedOf(edit, (address) => mediaIdAt([], address), origin);

const prepareRenderEdit = (edit: StudioEdit, origin: string): StudioEdit => {
  const previewed = previewOf(edit, () => null, origin);
  const canonical = storedOf(previewed, (address) => mediaIdAt([], address), origin);

  return renderedOf(canonical);
};

const aspectFromEdit = (edit: StudioEdit): Aspect => {
  const ratio = edit.output.aspectRatio;

  if (ratio === "9:16" || ratio === "1:1" || ratio === "16:9") {
    return ratio;
  }

  const shape = imageAspectOf(edit);

  return shape === "portrait" ? "9:16" : shape === "square" ? "1:1" : "16:9";
};

const clipsFromEdit = (edit: StudioEdit): readonly StudioClipItem[] => {
  const restored: StudioClipItem[] = [];
  let seq = 1;

  for (const track of edit.timeline.tracks) {
    for (const clip of track.clips) {
      const id = `clip_${String(seq)}`;
      const lengthSeconds = typeof clip.length === "number" ? clip.length : 4;
      const { asset } = clip;

      if (asset.type === "rich-caption") {
        restored.push({
          alias: null,
          captionSource: asset.src ?? null,
          id,
          kind: "caption",
          label: "Captions",
          lengthSeconds,
          mediaId: null,
          mediaKind: null,
          prompt: null,
        });
        seq += 1;
        continue;
      }

      if (asset.type === "rich-text" || asset.type === "text") {
        restored.push({
          alias: null,
          captionSource: null,
          id,
          kind: "title",
          label: asset.text ?? "",
          lengthSeconds,
          mediaId: null,
          mediaKind: null,
          prompt: null,
        });
        seq += 1;
        continue;
      }

      if (asset.type === "svg") {
        const isCircle = typeof asset.src === "string" && asset.src.includes("<circle");

        restored.push({
          alias: null,
          captionSource: null,
          id,
          kind: isCircle ? "circle" : "rectangle",
          label: isCircle ? "Circle" : "Rectangle",
          lengthSeconds,
          mediaId: null,
          mediaKind: null,
          prompt: null,
        });
        seq += 1;
        continue;
      }

      if (asset.type === "image" || asset.type === "audio" || asset.type === "video") {
        const mediaId = asset.src === undefined ? null : mediaIdOfRef(asset.src);
        const prompt = "prompt" in asset && typeof asset.prompt === "string" ? asset.prompt : null;
        const alias = clip.alias ?? (asset.type === "image" ? null : id);

        if (prompt !== null) {
          const aiKind: StudioAiKind =
            asset.type === "image" ? "aiImage" : asset.type === "audio" ? "aiVoice" : "aiFilm";

          restored.push({
            alias,
            captionSource: null,
            id,
            kind: aiKind,
            label: prompt,
            lengthSeconds,
            mediaId,
            mediaKind: asset.type,
            prompt,
          });
          seq += 1;
          continue;
        }

        if (mediaId !== null) {
          restored.push({
            alias,
            captionSource: null,
            id,
            kind: "media",
            label: `${asset.type} · ${mediaId}`,
            lengthSeconds,
            mediaId,
            mediaKind: asset.type,
            prompt: null,
          });
          seq += 1;
        }
      }
    }
  }

  return restored;
};

const timelineEndSeconds = (clips: readonly StudioClipItem[], audio: boolean): number =>
  clips.reduce(
    (sum, item) =>
      item.kind !== "caption" && isAudioItem(item) === audio
        ? Math.round((sum + item.lengthSeconds) * 10) / 10
        : sum,
    0,
  );

const appendLaidMedia = (
  existing: readonly StudioClipItem[],
  files: readonly (typeof StudioMediaFileSchema.Type)[],
  nextSeq: number,
): { readonly clips: readonly StudioClipItem[]; readonly nextClipSeq: number } => {
  const labelsById = new Map(files.map((file) => [file.id, file.label]));
  const visualFiles = files.filter((file) => file.kind !== "audio");
  const audioFiles = files.filter((file) => file.kind === "audio");
  const laidVisual = laidEnd(visualFiles, timelineEndSeconds(existing, false));
  const laidAudio = laidEnd(audioFiles, timelineEndSeconds(existing, true));

  let seq = nextSeq;
  const added: StudioClipItem[] = [];

  for (const clip of [...laidVisual, ...laidAudio]) {
    const { asset } = clip;

    if (
      (asset.type !== "image" && asset.type !== "video" && asset.type !== "audio") ||
      asset.src === undefined
    ) {
      continue;
    }

    const mediaId = mediaIdOfRef(asset.src);

    if (mediaId === null) {
      continue;
    }

    const id = `clip_${String(seq)}`;
    const lengthSeconds = typeof clip.length === "number" ? clip.length : 4;

    added.push({
      alias: asset.type === "image" ? null : id,
      captionSource: null,
      id,
      kind: "media",
      label: labelsById.get(mediaId) ?? `${asset.type} · ${mediaId}`,
      lengthSeconds,
      mediaId,
      mediaKind: asset.type,
      prompt: null,
    });
    seq += 1;
  }

  return { clips: [...existing, ...added], nextClipSeq: seq };
};

const StudioMsg = UiSchema.TaggedEnum({
  AddedClip: { item: StudioClipItemSchema },
  AllocatedGenerationId: { generationId: Schema.String },
  AssignedAiClipMedia: { clipId: Schema.String, mediaId: Schema.String },
  ChangedAiKind: { kind: StudioAiKindSchema },
  ChangedAiPrompt: { value: Schema.String },
  ChangedAspect: { aspect: Aspect },
  ChangedTitleText: { value: Schema.String },
  ClickedAddAiClip: {},
  ClickedAddCaptions: {},
  ClickedAddFigure: { kind: Schema.Literals(["circle", "rectangle"]) },
  ClickedAddMedia: { file: StudioMediaFileSchema },
  ClickedAddSelectedMedia: { files: Schema.Array(StudioMediaFileSchema) },
  ClickedAddTitle: {},
  ClickedClearDraft: {},
  ClickedLoadMoreMedia: {},
  ClickedRemoveClip: { id: Schema.String },
  ClickedRender: {},
  ClickedRetryMedia: {},
  ClickedRetryRender: { commandId: Schema.String },
  LoadedDraft: { payload: Schema.NullOr(Schema.String) },
  RenderFailed: { error: AssistantUI.RequestGeneration.error },
  RenderStarted: { generationId: Schema.String },
  ToggledLibraryMedia: { mediaId: Schema.String },
});

const retryStudioMediaCmd = Command.make("Studio/RetryMedia", {}, () =>
  MediaUI.List.invalidate({ input: {} }),
);

const saveStudioDraft = (
  clips: readonly StudioClipItem[],
  aspect: Aspect,
  origin: string,
  userId: string,
  workspaceId: string,
) => {
  const edit = prepareStoredEdit(buildStudioEdit(clips, aspect, origin), origin);

  return SaveStudioDraftCommand.make({
    payload: hasClips(edit) ? storedDraftOf(edit) : null,
    userId,
    workspaceId,
  }).pipe(Command.asNoop);
};

const StudioClipPreview = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "StudioClipPreview",
  props: Schema.Struct({
    clipKind: StudioClipKindSchema,
    label: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    mediaId: Schema.NullOr(Schema.String),
    mediaKind: Schema.NullOr(StudioMediaKindSchema),
    origin: Schema.String,
  }),
  queries: {
    download: {
      args: ({ props }) =>
        props.mediaId === null
          ? undefined
          : { input: { assetId: MediaAssetId.make(props.mediaId) } },
      query: MediaUI.Download,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const boxClass =
      "hairline inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-2 text-ink-tertiary";

    if (h.props.clipKind === "caption") {
      return h.div.class(boxClass).children(icon(h, MessageSquare, "size-3.5"));
    }

    if (h.props.mediaId === null) {
      const IconNode =
        h.props.clipKind === "aiImage" ||
        h.props.clipKind === "aiVoice" ||
        h.props.clipKind === "aiFilm"
          ? Sparkles
          : Film;

      return h.div.class(boxClass).children(icon(h, IconNode, "size-3.5"));
    }

    const kind = h.props.mediaKind ?? "image";
    const baseClip = clipOfMedia({ durationMs: null, id: h.props.mediaId, kind }, 0);

    return Option.match(AsyncResult.value(h.queries.download), {
      onNone: () =>
        h.div
          .class(boxClass)
          .children(
            icon(h, kind === "image" ? Image : kind === "audio" ? Music : Film, "size-3.5"),
          ),
      onSome: ({ download }) => {
        const previewClip =
          baseClip === null
            ? null
            : clipPreviewOf(
                baseClip,
                (id) => (id === h.props.mediaId ? download.url : null),
                h.props.origin,
              );
        const resolvedSrc =
          previewClip !== null && "src" in previewClip.asset ? previewClip.asset.src : null;

        if (!isSafePreviewUrl(resolvedSrc)) {
          return h.div
            .class(boxClass)
            .children(
              icon(h, kind === "image" ? Image : kind === "audio" ? Music : Film, "size-3.5"),
            );
        }

        if (kind === "image") {
          return h.div.class(boxClass).children(
            h.img
              .attrs({
                alt: tr.t("Media.library.kind", { kind }),
                loading: "lazy",
                src: resolvedSrc,
              })
              .class("size-full object-cover"),
          );
        }

        if (kind === "video") {
          return h.div.class(boxClass).children(
            h.video
              .attrs({
                muted: "true",
                playsinline: "true",
                preload: "metadata",
                src: resolvedSrc,
              })
              .class("size-full object-cover"),
          );
        }

        return h.div.class(boxClass).children(icon(h, Music, "size-3.5"));
      },
    });
  },
});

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
    aiKind: StudioAiKindSchema,
    aiPrompt: Schema.String,
    aspect: Aspect,
    captionNotice: Schema.NullOr(Schema.String),
    clips: Schema.Array(StudioClipItemSchema),
    failure: Schema.NullOr(AssistantUI.RequestGeneration.error),
    nextClipSeq: Schema.Int,
    pendingGenerationId: Schema.NullOr(Schema.String),
    rendering: Schema.Boolean,
    restoredDraft: Schema.Boolean,
    selectedMediaIds: Schema.Array(Schema.String),
    titleText: Schema.String,
  }),
  name: "StudioEditorPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    origin: Schema.String,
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
      aiKind: "aiImage",
      aiPrompt: "",
      aspect: "16:9",
      captionNotice: null,
      clips: [],
      failure: null,
      nextClipSeq: 1,
      pendingGenerationId: null,
      rendering: false,
      restoredDraft: false,
      selectedMediaIds: [],
      titleText: "",
    }).run(
      LoadStudioDraftCommand.make({
        userId: $.props.userId,
        workspaceId: $.props.workspaceId,
      }).pipe(Command.map((payload) => StudioMsg.LoadedDraft({ payload }))),
    ),
  update: {
    AddedClip: ($, { item }) => {
      const clips = [...$.model.clips, item];

      return $.evolve({
        captionNotice: null,
        clips,
        nextClipSeq: $.model.nextClipSeq + 1,
        titleText: "",
      }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    AllocatedGenerationId: ($, { generationId }) => {
      const rawEdit = buildStudioEdit($.model.clips, $.model.aspect, $.props.origin);

      if (!hasClips(rawEdit) || waitsToBeGenerated(rawEdit) || captionsLackSource(rawEdit)) {
        return $.evolve({ pendingGenerationId: null, rendering: false });
      }

      const edit = prepareRenderEdit(rawEdit, $.props.origin);
      const assetIds = mediaIdsOf(edit).map((id) => MediaAssetId.make(id));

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
    AssignedAiClipMedia: ($, { clipId, mediaId }) => {
      const nextMediaId = mediaId === "" ? null : mediaId;
      const clips = $.model.clips.map((clip) =>
        clip.id === clipId ? { ...clip, mediaId: nextMediaId } : clip,
      );

      return $.evolve({ captionNotice: null, clips }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ChangedAiKind: ($, { kind }) => $.evolve({ aiKind: kind }),
    ChangedAiPrompt: ($, { value }) => $.evolve({ aiPrompt: value }),
    ChangedAspect: ($, { aspect }) =>
      $.evolve({ aspect }).run(
        saveStudioDraft($.model.clips, aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      ),
    ChangedTitleText: ($, { value }) => $.evolve({ titleText: value }),
    ClickedAddAiClip: ($) => {
      const prompt = $.model.aiPrompt.trim();

      if (prompt === "") {
        return $.model;
      }

      const id = `clip_${String($.model.nextClipSeq)}`;
      const mediaKind = expectedMediaKindOfAi($.model.aiKind);
      const start = timelineEndSeconds($.model.clips, $.model.aiKind === "aiVoice");
      const prototype =
        $.model.aiKind === "aiImage"
          ? promptedImageOf(prompt, start)
          : $.model.aiKind === "aiVoice"
            ? promptedVoiceOf(prompt, start)
            : promptedFilmOf(prompt, start);
      const lengthSeconds = typeof prototype.length === "number" ? prototype.length : 4;

      const item: StudioClipItem = {
        alias: $.model.aiKind === "aiImage" ? null : id,
        captionSource: null,
        id,
        kind: $.model.aiKind,
        label: prompt,
        lengthSeconds,
        mediaId: null,
        mediaKind,
        prompt,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({
        aiPrompt: "",
        captionNotice: null,
        clips,
        nextClipSeq: $.model.nextClipSeq + 1,
      }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedAddCaptions: ($) => {
      const tr = createTranslator($.props.locale);
      const currentEdit = buildStudioEdit($.model.clips, $.model.aspect, $.props.origin);
      const caption = captionClipOf(currentEdit);

      if (caption === null || caption.asset.type !== "rich-caption") {
        return $.evolve({ captionNotice: tr.t("Studio.captionsNeedVoice") });
      }

      const item: StudioClipItem = {
        alias: null,
        captionSource: caption.asset.src ?? null,
        id: `clip_${String($.model.nextClipSeq)}`,
        kind: "caption",
        label: tr.t("Studio.addCaptions"),
        lengthSeconds: typeof caption.length === "number" ? caption.length : 4,
        mediaId: null,
        mediaKind: null,
        prompt: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({
        captionNotice: null,
        clips,
        nextClipSeq: $.model.nextClipSeq + 1,
      }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedAddFigure: ($, { kind }) => {
      const tr = createTranslator($.props.locale);
      const item: StudioClipItem = {
        alias: null,
        captionSource: null,
        id: `clip_${String($.model.nextClipSeq)}`,
        kind,
        label: kind === "circle" ? tr.t("Studio.addCircle") : tr.t("Studio.addRectangle"),
        lengthSeconds: 4,
        mediaId: null,
        mediaKind: null,
        prompt: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({
        captionNotice: null,
        clips,
        nextClipSeq: $.model.nextClipSeq + 1,
      }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedAddMedia: ($, { file }) => {
      const { clips, nextClipSeq } = appendLaidMedia($.model.clips, [file], $.model.nextClipSeq);

      if (clips.length === $.model.clips.length) {
        return $.model;
      }

      return $.evolve({ captionNotice: null, clips, nextClipSeq }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedAddSelectedMedia: ($, { files }) => {
      const { clips, nextClipSeq } = appendLaidMedia($.model.clips, files, $.model.nextClipSeq);

      return $.evolve({
        captionNotice: null,
        clips,
        nextClipSeq,
        selectedMediaIds: [],
      }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedAddTitle: ($) => {
      const text = $.model.titleText.trim();

      if (text === "") {
        return $.model;
      }

      const item: StudioClipItem = {
        alias: null,
        captionSource: null,
        id: `clip_${String($.model.nextClipSeq)}`,
        kind: "title",
        label: text,
        lengthSeconds: 4,
        mediaId: null,
        mediaKind: null,
        prompt: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({
        captionNotice: null,
        clips,
        nextClipSeq: $.model.nextClipSeq + 1,
        titleText: "",
      }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedClearDraft: ($) =>
      $.evolve({
        captionNotice: null,
        clips: [],
        restoredDraft: false,
        selectedMediaIds: [],
      }).run(
        saveStudioDraft([], $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      ),
    ClickedLoadMoreMedia: ($) => $.loadMore("media"),
    ClickedRemoveClip: ($, { id }) => {
      const clips = $.model.clips.filter((c) => c.id !== id);

      return $.evolve({ captionNotice: null, clips }).run(
        saveStudioDraft(clips, $.model.aspect, $.props.origin, $.props.userId, $.props.workspaceId),
      );
    },
    ClickedRender: ($) => {
      const currentEdit = buildStudioEdit($.model.clips, $.model.aspect, $.props.origin);

      if (
        $.model.rendering ||
        !hasClips(currentEdit) ||
        waitsToBeGenerated(currentEdit) ||
        captionsLackSource(currentEdit)
      ) {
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

      const rawEdit = buildStudioEdit($.model.clips, $.model.aspect, $.props.origin);

      if (!hasClips(rawEdit) || waitsToBeGenerated(rawEdit) || captionsLackSource(rawEdit)) {
        return $.evolve({ rendering: false });
      }

      const edit = prepareRenderEdit(rawEdit, $.props.origin);
      const assetIds = mediaIdsOf(edit).map((id) => MediaAssetId.make(id));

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
    LoadedDraft: ($, { payload }) => {
      if ($.model.clips.length > 0) {
        return $.model;
      }

      return Option.match(draftOf(payload), {
        onNone: () => $.evolve({ restoredDraft: false }),
        onSome: (edit) => {
          if (!hasClips(edit)) {
            return $.evolve({ restoredDraft: false });
          }

          const clips = clipsFromEdit(edit);

          return $.evolve({
            aspect: aspectFromEdit(edit),
            clips,
            nextClipSeq: clips.length + 1,
            restoredDraft: clips.length > 0,
          });
        },
      });
    },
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
    ToggledLibraryMedia: ($, { mediaId }) => {
      const selectedMediaIds = $.model.selectedMediaIds.includes(mediaId)
        ? $.model.selectedMediaIds.filter((id) => id !== mediaId)
        : [...$.model.selectedMediaIds, mediaId];

      return $.evolve({ selectedMediaIds });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const currentEdit = buildStudioEdit(model.clips, model.aspect, h.props.origin);
    const editHasClips = hasClips(currentEdit);
    const awaitingAi = waitsToBeGenerated(currentEdit);
    const orphanedCaptions = captionsLackSource(currentEdit);
    const canRender = editHasClips && !awaitingAi && !orphanedCaptions;
    const derivedImageAspect = imageAspectOf(currentEdit);
    const fontRelaySource = studioFontCssSource(h.props.origin);

    const libraryFiles = Option.match(AsyncResult.value(h.queries.media), {
      onNone: () => [],
      onSome: (page) =>
        page.items.map((row) => {
          const media = mediaOfRow(row);
          const played = playedSecondsOf(media);

          return {
            durationMs: media.durationMs,
            id: media.id,
            kind: media.kind,
            label: `${tr.t("Media.library.kind", { kind: media.kind })} · ${media.id}${
              played === null ? "" : ` (${String(played)}s)`
            }`,
          };
        }),
    });

    const selectedFiles = libraryFiles.filter((file) => model.selectedMediaIds.includes(file.id));
    const aiPromptPlaceholder =
      model.aiKind === "aiImage"
        ? tr.t("Studio.imagePrompt")
        : model.aiKind === "aiVoice"
          ? tr.t("Studio.voiceWords")
          : tr.t("Studio.videoPrompt");
    const aiSubmitLabel =
      model.aiKind === "aiImage"
        ? tr.t("Studio.generateImage")
        : model.aiKind === "aiVoice"
          ? tr.t("Studio.generateVoice")
          : tr.t("Studio.generateVideo");

    return h.div
      .attr("data-studio-font-relay", fontRelaySource)
      .class("mx-auto flex w-full max-w-5xl flex-col gap-4 p-6")
      .children(
        model.failure !== null &&
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => StudioMsg.ClickedRetryRender({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        model.captionNotice !== null &&
          uiAlert(h, { description: model.captionNotice, variant: "warning" }),
        orphanedCaptions &&
          uiAlert(h, { description: tr.t("Studio.captionsLackSource"), variant: "warning" }),
        awaitingAi && uiAlert(h, { description: tr.t("Studio.generateFirst"), variant: "warning" }),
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
                  uiBadge(h, derivedImageAspect, "secondary"),
                ),
              h.div.class("flex flex-wrap items-center gap-2").children(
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
                  disabled: !editHasClips,
                  onPress: StudioMsg.ClickedClearDraft(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("Studio.startOver")),
                uiButton(h, {
                  disabled: model.rendering || !canRender,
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
                  .children(tr.t("Studio.addText")),
                uiInput(h, {
                  id: "studio-title-clip",
                  onUpdate: (value) => StudioMsg.ChangedTitleText({ value }),
                  placeholder: tr.t("Studio.newText"),
                  type: "text",
                  value: model.titleText,
                }),
              ),
              uiButton(h, {
                onPress: StudioMsg.ClickedAddTitle(),
                size: "sm",
                variant: "outline",
              }).children(icon(h, Plus, "size-3.5"), tr.t("Studio.addText")),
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
              uiButton(h, {
                onPress: StudioMsg.ClickedAddCaptions(),
                size: "sm",
                variant: "outline",
              }).children(icon(h, MessageSquare, "size-3.5"), tr.t("Studio.addCaptions")),
            ),
            h.div.class("mt-3 flex flex-wrap items-end gap-2").children(
              uiNativeSelect(h, {
                ariaLabel: "AI clip type",
                className: "w-44",
                onChange: (value) =>
                  StudioMsg.ChangedAiKind({
                    kind:
                      value === "aiVoice" ? "aiVoice" : value === "aiFilm" ? "aiFilm" : "aiImage",
                  }),
                options: [
                  { label: tr.t("Studio.generateImage"), value: "aiImage" },
                  { label: tr.t("Studio.generateVoice"), value: "aiVoice" },
                  { label: tr.t("Studio.generateVideo"), value: "aiFilm" },
                ],
                value: model.aiKind,
              }),
              h.div.class("flex min-w-44 flex-1 flex-col gap-1").children(
                h.label.attr("for", "studio-ai-prompt").class(labelClasses).children(aiSubmitLabel),
                uiInput(h, {
                  id: "studio-ai-prompt",
                  onUpdate: (value) => StudioMsg.ChangedAiPrompt({ value }),
                  placeholder: aiPromptPlaceholder,
                  type: "text",
                  value: model.aiPrompt,
                }),
              ),
              uiButton(h, {
                disabled: model.aiPrompt.trim() === "",
                onPress: StudioMsg.ClickedAddAiClip(),
                size: "sm",
                variant: "outline",
              }).children(icon(h, Sparkles, "size-3.5"), aiSubmitLabel),
            ),
            h.div.class("mt-4").children(
              !editHasClips
                ? uiEmptyState(h, {
                    description: tr.t("Studio.addFilesDescription"),
                    illustration: emptyMediaIllustration(h),
                    title: tr.t("Studio.addFiles"),
                  })
                : uiListFrame(
                    h,
                    ...model.clips.map((clip, index) => {
                      const isAiClip = clip.prompt !== null;
                      const needsGeneration = isAiClip && clip.mediaId === null;
                      const matchingFiles =
                        clip.mediaKind === null
                          ? []
                          : libraryFiles.filter((file) => file.kind === clip.mediaKind);

                      return h.div
                        .key(clip.id)
                        .class(
                          "flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs",
                        )
                        .children(
                          h.div.class("flex min-w-0 flex-1 items-center gap-2").children(
                            StudioClipPreview(h, {
                              key: `clip-preview-${clip.id}-${clip.mediaId ?? "none"}`,
                              props: {
                                clipKind: clip.kind,
                                label: clip.label,
                                locale: h.props.locale,
                                mediaId: clip.mediaId,
                                mediaKind: clip.mediaKind,
                                origin: h.props.origin,
                              },
                            }),
                            uiBadge(h, `#${String(index + 1)}`, "secondary"),
                            h.span
                              .class("truncate font-medium text-foreground")
                              .children(clip.label),
                            h.span
                              .class("font-mono text-muted-foreground")
                              .children(`${String(clip.lengthSeconds)}s`),
                            needsGeneration && uiBadge(h, "AI", "warning"),
                            clip.kind === "caption" &&
                              clip.captionSource !== null &&
                              uiBadge(h, clip.captionSource, "outline"),
                          ),
                          h.div.class("flex items-center gap-2").children(
                            isAiClip &&
                              matchingFiles.length > 0 &&
                              uiNativeSelect(h, {
                                ariaLabel: clip.label,
                                className: "w-44",
                                onChange: (mediaId) =>
                                  StudioMsg.AssignedAiClipMedia({ clipId: clip.id, mediaId }),
                                options: [
                                  { label: tr.t("Studio.addFiles"), value: "" },
                                  ...matchingFiles.map((file) => ({
                                    label: file.label,
                                    value: file.id,
                                  })),
                                ],
                                value: clip.mediaId ?? "",
                              }),
                            uiButton(h, {
                              ariaLabel: "Remove clip",
                              onPress: StudioMsg.ClickedRemoveClip({ id: clip.id }),
                              size: "xs",
                              variant: "ghost",
                            }).children(icon(h, Trash2, "size-3.5")),
                          ),
                        );
                    }),
                  ),
            ),
          ),
          uiCard(h).children(
            h.div.class("mb-3 flex flex-wrap items-center justify-between gap-2").children(
              h.h2
                .class("text-sm font-medium text-foreground")
                .children(tr.t("Studio.addFilesTitle")),
              selectedFiles.length > 0 &&
                uiButton(h, {
                  onPress: StudioMsg.ClickedAddSelectedMedia({ files: selectedFiles }),
                  size: "xs",
                  variant: "brand",
                }).children(tr.t("Studio.addFilesConfirm")),
            ),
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
                  ? uiEmptyState(h, {
                      illustration: emptyMediaIllustration(h, { className: "h-20 w-22.5" }),
                      title: tr.t("Media.library.emptyTitle"),
                    })
                  : h.div.class("flex flex-col gap-2").children(
                      uiListFrame(
                        h,
                        ...libraryFiles.map((file) => {
                          const isDoc = file.kind === "document";
                          const checked = model.selectedMediaIds.includes(file.id);

                          return h.div
                            .key(file.id)
                            .class("flex items-center justify-between gap-2 px-3 py-2 text-xs")
                            .children(
                              h.div.class("flex min-w-0 flex-1 items-center gap-2").children(
                                !isDoc &&
                                  uiCheckbox(h, {
                                    ariaLabel: file.label,
                                    checked,
                                    id: `studio-pick-${file.id}`,
                                    onToggle: () =>
                                      StudioMsg.ToggledLibraryMedia({ mediaId: file.id }),
                                  }),
                                h.span.class("truncate text-foreground").children(file.label),
                              ),
                              uiButton(h, {
                                disabled: isDoc,
                                onPress: StudioMsg.ClickedAddMedia({ file }),
                                size: "xs",
                                variant: "outline",
                              }).children(tr.t("Studio.addFiles")),
                            );
                        }),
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
