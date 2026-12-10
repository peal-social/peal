import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PartnerName } from "peal-domain-access/Partner/Details";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import {
  emptyLinksIllustration,
  emptyMembersIllustration,
  emptyWebhooksIllustration,
} from "peal-ui/effect/empty-illustrations";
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
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AccessStaffUI, ShortLinksStaffUI, WebhooksStaffUI } from "#api/domain-ui.ts";
import { StaffUserDetailQuery, StaffUsersQuery } from "#api/staff-queries.ts";
import { browserStaff, staffPost } from "#api/staff.ts";
import { loadAnew, ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema, staffInfiniteFooter } from "#pages/staff/shell.ts";
import { localizePath } from "#routes.ts";
import {
  classifyStaffFailure,
  staffActionErrorAlert,
  staffCommandFailureAlert,
  StaffErrorKeySchema,
  staffHttpErrorAlert,
  staffReadFailureAlert,
} from "#staff/errors.ts";
import { nextPageHref, offsetOfCursor, queryOf } from "#staff/paging.ts";
import { shortLinkCodeOf } from "#staff/short-link-code.ts";

const decodeStaffReason = Schema.decodeUnknownOption(StaffReason);
const decodePartnerName = Schema.decodeUnknownOption(PartnerName);
const decodeSlug = Schema.decodeUnknownOption(Slug);
const decodeShortCode = Schema.decodeUnknownOption(ShortCode);

// ---------------------------------------------------------------------------
// 4. Staff Workspaces & Webhook Deliveries (/admin/workspaces) — Paged via $.loadMore
// ---------------------------------------------------------------------------

const StaffWorkspaceWebhooksMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

const retryStaffWebhooksCmd = Command.make(
  "StaffWorkspaces/RetryWebhooks",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => {
    const id = WorkspaceId.make(workspaceId);

    return Effect.all(
      [
        WebhooksStaffUI.Oversight.invalidate({ key: id }),
        WebhooksStaffUI.Deliveries.invalidate({ input: { workspaceId: id } }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid);
  },
);

const StaffWorkspaceWebhooksPanel = Html.component({
  message: StaffWorkspaceWebhooksMsg,
  model: Schema.Struct({}),
  name: "StaffWorkspaceWebhooksPanel",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    deliveries: {
      args: ({ props }) => ({ input: { workspaceId: WorkspaceId.make(props.workspaceId) } }),
      query: WebhooksStaffUI.Deliveries,
    },
    endpoints: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: WebhooksStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) => $.loadMore("deliveries"),
    ClickedRetry: ($) =>
      $.run(retryStaffWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      uiCard(h).children(
        h.h2.class("mb-2 text-sm font-medium text-foreground").children("Webhook endpoints"),
        Option.match(AsyncResult.value(h.queries.endpoints), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.endpoints)
              ? staffReadFailureAlert(h, h.queries.endpoints, {
                  locale: h.props.locale,
                  onRetry: StaffWorkspaceWebhooksMsg.ClickedRetry(),
                  tr,
                })
              : uiSkeleton(h, "h-12 w-full"),
          onSome: (snap) => {
            const list = Object.values(
              Option.match(snap.state, {
                onNone: () => ({}),
                onSome: (s) => s.endpoints,
              }),
            );

            return list.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyWebhooksIllustration(h),
                  title: tr.t("Staff.workspace.noWebhook"),
                })
              : uiListFrame(
                  h,
                  ...list.map((ep) =>
                    h.div
                      .key(ep.endpointId)
                      .class("flex items-center justify-between px-4 py-2 text-xs")
                      .children(
                        h.span.class("font-mono text-foreground").children(ep.host),
                        uiBadge(h, ep.status._tag, "secondary"),
                      ),
                  ),
                );
          },
        }),
      ),
      uiCard(h).children(
        h.h2.class("mb-2 text-sm font-medium text-foreground").children("Webhook deliveries"),
        AsyncResult.isFailure(h.queries.deliveries) &&
          staffReadFailureAlert(h, h.queries.deliveries, {
            locale: h.props.locale,
            onRetry: StaffWorkspaceWebhooksMsg.ClickedRetry(),
            tr,
          }),
        Option.match(AsyncResult.value(h.queries.deliveries), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.deliveries) ? null : uiSkeleton(h, "h-16 w-full"),
          onSome: (page) =>
            page.items.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyWebhooksIllustration(h),
                  title: tr.t("Staff.workspace.noDelivery"),
                })
              : h.div.class("flex flex-col gap-3").children(
                  uiListFrame(
                    h,
                    ...page.items.map((row) =>
                      h.div
                        .key(row.deliveryId)
                        .class("flex items-center justify-between px-4 py-2 text-xs")
                        .children(
                          h.span.class("font-mono text-foreground").children(row.deliveryId),
                          h.span.class("font-mono text-muted-foreground").children(row.type),
                          uiBadge(h, row.status, "secondary"),
                        ),
                    ),
                  ),
                  staffInfiniteFooter(h, {
                    lastCursor: page.pages.at(-1)?.cursor,
                    locale: h.props.locale,
                    more: page.more,
                    olderLabel: tr.t("Staff.workspace.nextDeliveries"),
                    onLoadMore: StaffWorkspaceWebhooksMsg.ClickedLoadMore(),
                    pathname: `/admin/workspaces/${encodeURIComponent(h.props.workspaceId)}`,
                    tr,
                    waiting: h.queries.deliveries.waiting,
                  }),
                ),
        }),
      ),
    );
  },
});

const StaffWorkspacesMsg = UiSchema.TaggedEnum({
  ChangedLookup: { value: Schema.String },
  ChangedPartnerName: { value: Schema.String },
  ClickedRetryGrant: { commandId: Schema.String },
  GrantFailed: { error: AccessStaffUI.GrantPartner.error },
  GrantSucceeded: {},
  SubmittedGrant: {},
  SubmittedLookup: {},
});

const StaffWorkspaceDetail = Html.component({
  message: StaffWorkspacesMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(AccessStaffUI.GrantPartner.error),
    granting: Schema.Boolean,
    partnerName: Schema.String,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffWorkspaceDetail",
  props: Schema.Struct({
    locale: LocaleSchema,
    lookup: Schema.String,
  }),
  queries: {
    oversight: {
      args: ({ props }) => {
        const trimmed = props.lookup.trim();
        const slug = decodeSlug(trimmed);

        return trimmed.startsWith("ws_") || Option.isNone(slug)
          ? { input: { workspaceId: WorkspaceId.make(trimmed) } }
          : { input: { slug: slug.value } };
      },
      query: AccessStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({ failure: null, granting: false, partnerName: "", validationError: null }),
  update: {
    ChangedLookup: ($) => $.model,
    ChangedPartnerName: ($, { value }) => $.evolve({ partnerName: value, validationError: null }),
    ClickedRetryGrant: ($, { commandId }) => {
      const ws = Option.match(AsyncResult.value($.queries.oversight), {
        onNone: () => null,
        onSome: (o) => o.workspaceId,
      });
      const name = decodePartnerName($.model.partnerName);

      if (ws === null || Option.isNone(name)) {
        return $.model;
      }

      return $.evolve({ failure: null, granting: true }).run(
        AccessStaffUI.GrantPartner.make({
          commandId,
          input: { name: name.value, workspaceId: ws },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffWorkspacesMsg.GrantFailed({ error }),
            onSuccess: () => StaffWorkspacesMsg.GrantSucceeded(),
          }),
        ),
      );
    },
    GrantFailed: ($, { error }) => $.evolve({ failure: error, granting: false }),
    GrantSucceeded: ($) =>
      $.evolve({ failure: null, granting: false, partnerName: "" }).run(
        ShowToastCommand.make({
          id: "staff-partner-granted",
          title: "Partner account opened.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    SubmittedGrant: ($) => {
      const ws = Option.match(AsyncResult.value($.queries.oversight), {
        onNone: () => null,
        onSome: (o) => o.workspaceId,
      });
      const name = decodePartnerName($.model.partnerName);

      if (ws === null || Option.isNone(name)) {
        return $.evolve({ validationError: "Enter a valid partner display name." });
      }

      return $.evolve({ failure: null, granting: true, validationError: null }).run(
        AccessStaffUI.GrantPartner.make({
          input: { name: name.value, workspaceId: ws },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffWorkspacesMsg.GrantFailed({ error }),
            onSuccess: () => StaffWorkspacesMsg.GrantSucceeded(),
          }),
        ),
      );
    },
    SubmittedLookup: ($) => $.model,
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        staffCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffWorkspacesMsg.ClickedRetryGrant({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? staffReadFailureAlert(h, h.queries.oversight, {
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (ws) =>
          ws._tag === "Deleted"
            ? uiAlert(h, { description: `Workspace ${ws.workspaceId} was deleted.` })
            : h.div.class("flex flex-col gap-4").children(
                uiCard(h).children(
                  h.div
                    .class("flex flex-wrap items-center justify-between gap-2")
                    .children(
                      h.span.class("font-medium text-foreground").children(ws.name),
                      uiBadge(h, ws.slug, "secondary"),
                    ),
                  h.p
                    .class("mt-1 font-mono text-xs text-muted-foreground")
                    .children(
                      `${ws.workspaceId} · ${String(Object.keys(ws.members).length)} members · 2FA ${ws.twoStepRequired ? "required" : "optional"}`,
                    ),
                  h.form
                    .on("submit", () => StaffWorkspacesMsg.SubmittedGrant(), {
                      preventDefault: true,
                    })
                    .class("mt-4 flex flex-wrap items-end gap-2")
                    .children(
                      h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                        h.label
                          .attr("for", "staff-partner-name")
                          .class(labelClasses)
                          .children("Grant partner account"),
                        uiInput(h, {
                          id: "staff-partner-name",
                          onUpdate: (value) => StaffWorkspacesMsg.ChangedPartnerName({ value }),
                          placeholder: "Partner display name",
                          type: "text",
                          value: model.partnerName,
                        }),
                      ),
                      uiButton(h, {
                        disabled: model.granting,
                        size: "sm",
                        type: "submit",
                      }).children("Grant partner"),
                    ),
                ),
                StaffWorkspaceWebhooksPanel(h, {
                  key: `staff-wh-${ws.workspaceId}`,
                  props: { locale: h.props.locale, workspaceId: ws.workspaceId },
                }),
              ),
      }),
    );
  },
});

export const StaffWorkspacesPage = Html.component({
  message: StaffWorkspacesMsg,
  model: Schema.Struct({
    activeLookup: Schema.NullOr(Schema.String),
    draftLookup: Schema.String,
  }),
  name: "StaffWorkspacesPage",
  props: Schema.Struct({
    initialWorkspaceId: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
  }),
}).make({
  init: ($) => ({
    activeLookup: $.props.initialWorkspaceId,
    draftLookup: $.props.initialWorkspaceId ?? "",
  }),
  update: {
    ChangedLookup: ($, { value }) => $.evolve({ draftLookup: value }),
    ChangedPartnerName: ($) => $.model,
    ClickedRetryGrant: ($) => $.model,
    GrantFailed: ($) => $.model,
    GrantSucceeded: ($) => $.model,
    SubmittedGrant: ($) => $.model,
    SubmittedLookup: ($) => {
      const next = queryOf($.model.draftLookup);

      return next === undefined ? $.model : $.evolve({ activeLookup: next });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      uiCard(h).children(
        h.form
          .on("submit", () => StaffWorkspacesMsg.SubmittedLookup(), { preventDefault: true })
          .class("flex flex-wrap items-end gap-2")
          .children(
            h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "staff-ws-lookup")
                .class(labelClasses)
                .children("Workspace ID or slug"),
              uiInput(h, {
                id: "staff-ws-lookup",
                onUpdate: (value) => StaffWorkspacesMsg.ChangedLookup({ value }),
                placeholder: "ws_... or northstar-studio",
                type: "text",
                value: model.draftLookup,
              }),
            ),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
      ),
      model.activeLookup !== null &&
        StaffWorkspaceDetail(h, {
          key: `staff-ws-detail-${model.activeLookup}`,
          props: { locale: h.props.locale, lookup: model.activeLookup },
        }),
    );
  },
});

// ---------------------------------------------------------------------------
// 5. Staff Short Links (/admin/short-links)
// ---------------------------------------------------------------------------

const StaffShortLinkMsg = UiSchema.TaggedEnum({
  ActionFailed: {
    error: Schema.Union([ShortLinksStaffUI.DisableLink.error, ShortLinksStaffUI.EnableLink.error]),
  },
  ActionSucceeded: {},
  ChangedCode: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ClickedDisable: {},
  ClickedEnable: {},
  ClickedRetryCommand: { commandId: Schema.String },
  SubmittedLookup: {},
});

const StaffShortLinkDetail = Html.component({
  message: StaffShortLinkMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(
      Schema.Union([ShortLinksStaffUI.DisableLink.error, ShortLinksStaffUI.EnableLink.error]),
    ),
    lastAction: Schema.NullOr(Schema.Literals(["disable", "enable"])),
    reason: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffShortLinkDetail",
  props: Schema.Struct({
    code: ShortCode,
    locale: LocaleSchema,
  }),
  queries: {
    oversight: {
      args: ({ props }) => ({ key: props.code }),
      query: ShortLinksStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({
    failure: null,
    lastAction: null,
    reason: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({ failure: null, reason: "", submitting: false, validationError: null }).run(
        ShowToastCommand.make({
          id: "staff-short-link-updated",
          title: "Short link updated.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    ChangedCode: ($) => $.model,
    ChangedReason: ($, { value }) => $.evolve({ reason: value, validationError: null }),
    ClickedDisable: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "disable",
        submitting: true,
        validationError: null,
      }).run(
        ShortLinksStaffUI.DisableLink.make({
          input: { code: $.props.code, reason: reason.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
            onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedEnable: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "enable",
        submitting: true,
        validationError: null,
      }).run(
        ShortLinksStaffUI.EnableLink.make({
          input: { code: $.props.code, reason: reason.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
            onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason) || $.model.lastAction === null) {
        return $.model;
      }

      const issued =
        $.model.lastAction === "disable"
          ? ShortLinksStaffUI.DisableLink.make({
              commandId,
              input: { code: $.props.code, reason: reason.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
                onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
              }),
            )
          : ShortLinksStaffUI.EnableLink.make({
              commandId,
              input: { code: $.props.code, reason: reason.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
                onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
              }),
            );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
    SubmittedLookup: ($) => $.model,
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        staffCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffShortLinkMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? staffReadFailureAlert(h, h.queries.oversight, {
                fallbackKey: "Staff.errors.linkGone",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (snap) =>
          Option.match(snap.state, {
            onNone: () =>
              uiEmptyState(h, {
                illustration: emptyLinksIllustration(h),
                title: tr.t("Staff.errors.linkGone"),
              }),
            onSome: (state) =>
              state._tag === "Unknown"
                ? uiEmptyState(h, {
                    illustration: emptyLinksIllustration(h),
                    title: tr.t("Staff.errors.linkGone"),
                  })
                : uiCard(h).children(
                    h.div
                      .class("flex items-center justify-between gap-2")
                      .children(
                        h.span.class("font-mono text-sm text-foreground").children(h.props.code),
                        uiBadge(
                          h,
                          state.disabledAt === null ? "Active" : "Disabled",
                          state.disabledAt === null ? "default" : "destructive",
                        ),
                      ),
                    h.p
                      .class("mt-1 break-all text-xs text-muted-foreground")
                      .children(state.destination),
                    h.p
                      .class("mt-1 font-mono text-xs text-muted-foreground")
                      .children(`Workspace ${state.workspaceId} · Post ${state.postId}`),
                    h.div.class("mt-4 flex flex-wrap items-end gap-2").children(
                      h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
                        h.label
                          .attr("for", "staff-link-reason")
                          .class(labelClasses)
                          .children("Reason"),
                        uiInput(h, {
                          id: "staff-link-reason",
                          onUpdate: (value) => StaffShortLinkMsg.ChangedReason({ value }),
                          placeholder: "Abuse report / verification reference",
                          type: "text",
                          value: model.reason,
                        }),
                      ),
                      state.disabledAt === null
                        ? uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffShortLinkMsg.ClickedDisable(),
                            size: "sm",
                            variant: "destructive",
                          }).children("Disable link")
                        : uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffShortLinkMsg.ClickedEnable(),
                            size: "sm",
                          }).children("Re-enable link"),
                    ),
                    h.p
                      .class("mt-2 text-xs text-muted-foreground")
                      .children(tr.t("Staff.actionReason.hint")),
                  ),
          }),
      }),
    );
  },
});

export const StaffShortLinksPage = Html.component({
  message: StaffShortLinkMsg,
  model: Schema.Struct({
    activeCode: Schema.NullOr(ShortCode),
    draftCode: Schema.String,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffShortLinksPage",
  props: Schema.Struct({
    initialCode: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
  }),
}).make({
  init: ($) => {
    const initial =
      $.props.initialCode === null
        ? Option.none()
        : decodeShortCode(shortLinkCodeOf($.props.initialCode));

    return {
      activeCode: Option.getOrNull(initial),
      draftCode: $.props.initialCode ?? "",
      validationError: null,
    };
  },
  update: {
    ActionFailed: ($) => $.model,
    ActionSucceeded: ($) => $.model,
    ChangedCode: ($, { value }) => $.evolve({ draftCode: value, validationError: null }),
    ChangedReason: ($) => $.model,
    ClickedDisable: ($) => $.model,
    ClickedEnable: ($) => $.model,
    ClickedRetryCommand: ($) => $.model,
    SubmittedLookup: ($) => {
      const parsed = decodeShortCode(shortLinkCodeOf($.model.draftCode));

      return Option.isNone(parsed)
        ? $.evolve({
            validationError: createTranslator($.props.locale).t("Staff.shortLinks.notACode"),
          })
        : $.evolve({ activeCode: parsed.value, validationError: null });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      uiCard(h).children(
        h.form
          .on("submit", () => StaffShortLinkMsg.SubmittedLookup(), { preventDefault: true })
          .class("flex flex-wrap items-end gap-2")
          .children(
            h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "staff-link-code")
                .class(labelClasses)
                .children("Short code or URL"),
              uiInput(h, {
                id: "staff-link-code",
                onUpdate: (value) => StaffShortLinkMsg.ChangedCode({ value }),
                placeholder: "abc123",
                type: "text",
                value: model.draftCode,
              }),
            ),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
      ),
      model.activeCode !== null &&
        StaffShortLinkDetail(h, {
          key: `staff-link-${model.activeCode}`,
          props: { code: model.activeCode, locale: h.props.locale },
        }),
    );
  },
});

// ---------------------------------------------------------------------------
// 8. Staff Users (/admin/users & /admin/users/:userId)
// ---------------------------------------------------------------------------

const AccountActionSchema = Schema.Literals([
  "ban",
  "unban",
  "impersonate",
  "sign-out",
  "resend-confirmation",
  "reset-two-step",
]);

const StaffUserDetailMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryStaffUserDetailCmd = Command.make(
  "StaffUsers/RetryDetail",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => StaffUserDetailQuery.invalidate({ userId }),
);

const StaffUserDetailPanel = Html.component({
  message: StaffUserDetailMsg,
  model: Schema.Struct({}),
  name: "StaffUserDetailPanel",
  props: Schema.Struct({
    locale: LocaleSchema,
    userId: Schema.String,
  }),
  queries: {
    detail: {
      args: ({ props }) => ({ userId: props.userId }),
      query: StaffUserDetailQuery,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryStaffUserDetailCmd.make({ userId: $.props.userId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.detail), {
      onNone: () =>
        AsyncResult.isFailure(h.queries.detail)
          ? staffHttpErrorAlert(h, h.queries.detail, {
              locale: h.props.locale,
              onRetry: StaffUserDetailMsg.ClickedRetry(),
              tr,
            })
          : uiSkeleton(h, "h-24 w-full"),
      onSome: (account) =>
        uiCard(h).children(
          h.div
            .class("flex flex-wrap items-center justify-between gap-2")
            .children(
              h.span
                .class("text-sm font-medium text-foreground")
                .children(account.email ?? account.userId),
              h.div
                .class("flex items-center gap-1.5")
                .children(
                  account.banned && uiBadge(h, tr.t("Staff.users.banned"), "destructive"),
                  uiBadge(
                    h,
                    `${tr.t("Staff.users.twoStep")}: ${tr.t("Staff.users.yesNo", { value: String(account.twoStepEnabled) })}`,
                    "secondary",
                  ),
                ),
            ),
          h.dl
            .class("mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3")
            .children(
              h.div.children(
                h.dt.class("text-muted-foreground").children(tr.t("Staff.users.id")),
                h.dd.class("font-mono text-foreground").children(account.userId),
              ),
              h.div.children(
                h.dt.class("text-muted-foreground").children(tr.t("Staff.users.sessions")),
                h.dd.class("font-mono text-foreground").children(String(account.openSessions)),
              ),
              h.div.children(
                h.dt.class("text-muted-foreground").children(tr.t("Staff.users.signInMethods")),
                h.dd
                  .class("font-mono text-foreground")
                  .children(
                    account.signInMethods.length === 0 ? "—" : account.signInMethods.join(", "),
                  ),
              ),
            ),
          account.banReason !== null &&
            h.p
              .class("mt-2 text-xs text-muted-foreground")
              .children(`${tr.t("Staff.users.banned")}: ${account.banReason}`),
          account.workspaces.length > 0 &&
            h.div.class("mt-3 flex flex-col gap-1").children(
              h.span
                .class("text-xs font-medium text-muted-foreground")
                .children(tr.t("Staff.users.workspacesTitle")),
              h.div.class("flex flex-wrap gap-1.5").children(
                ...account.workspaces.map((ws) =>
                  h.div
                    .key(ws.workspaceId)
                    .class("flex items-center gap-1")
                    .children(
                      uiLinkButton(h, {
                        href: localizePath(`/admin/workspaces/${ws.workspaceId}`, h.props.locale),
                        size: "xs",
                        variant: "outline",
                      }).children(`${ws.name} (${ws.role})`),
                      uiLinkButton(h, {
                        href: localizePath(
                          `/admin/billing-accounts?customerId=${encodeURIComponent(ws.workspaceId)}`,
                          h.props.locale,
                        ),
                        size: "xs",
                        variant: "ghost",
                      }).children("Billing"),
                    ),
                ),
              ),
            ),
        ),
    });
  },
});

const StaffUsersMsg = UiSchema.TaggedEnum({
  ActionDone: { message: Schema.String },
  ActionFailed: { errorKey: StaffErrorKeySchema, errorTag: Schema.NullOr(Schema.String) },
  ChangedQuery: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ClickedAccountAction: {
    action: AccountActionSchema,
    userId: Schema.String,
  },
  ClickedCloseDetail: {},
  ClickedFirstPage: {},
  ClickedInspectUser: { userId: Schema.String },
  ClickedNextPage: { nextOffset: Schema.Int },
  ClickedRetry: {},
  SubmittedSearch: {},
});

const AccountActionResponseSchema = Schema.Struct({});

const retryStaffUsersCmd = Command.make(
  "StaffUsers/Retry",
  { args: Schema.Struct({ offset: Schema.Int, query: Schema.String }) },
  ({ offset, query }) => StaffUsersQuery.invalidate(offset > 0 ? { offset, query } : { query }),
);

const staffAccountActionCmd = Command.make(
  "StaffUsers/AccountAction",
  {
    args: Schema.Struct({
      action: AccountActionSchema,
      locale: LocaleSchema,
      offset: Schema.Int,
      query: Schema.String,
      reason: Schema.String,
      userId: Schema.String,
    }),
  },
  ({ action, locale, offset, query, reason, userId }) =>
    staffPost(browserStaff(), {
      body: action === "ban" ? { expiresAt: null, reason } : { reason },
      path: `users/${encodeURIComponent(userId)}/${action}`,
      success: AccountActionResponseSchema,
    }).pipe(
      Effect.tap(() =>
        Effect.all(
          [
            StaffUsersQuery.invalidate(offset > 0 ? { offset, query } : { query }),
            StaffUserDetailQuery.invalidate({ userId }),
          ],
          { concurrency: 1 },
        ),
      ),
      Effect.match({
        onFailure: (failure) => {
          const { key, tag } = classifyStaffFailure(failure);

          return StaffUsersMsg.ActionFailed({ errorKey: key, errorTag: tag });
        },
        onSuccess: () => {
          if (action === "impersonate") {
            loadAnew(localizePath("/", locale));
          }

          return StaffUsersMsg.ActionDone({
            message: `Action "${action}" completed for ${userId}.`,
          });
        },
      }),
    ),
);

export const StaffUsersPage = Html.component({
  message: StaffUsersMsg,
  model: Schema.Struct({
    activeQuery: Schema.String,
    draftQuery: Schema.String,
    errorKey: Schema.NullOr(StaffErrorKeySchema),
    errorTag: Schema.NullOr(Schema.String),
    offset: Schema.Int,
    reason: Schema.String,
    selectedUserId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffUsersPage",
  props: Schema.Struct({
    initialAfter: Schema.optionalKey(Schema.String),
    initialQuery: Schema.String,
    initialUserId: Schema.optionalKey(Schema.String),
    locale: LocaleSchema,
  }),
  queries: {
    users: {
      args: ({ model }) =>
        model.offset > 0
          ? { offset: model.offset, query: model.activeQuery }
          : { query: model.activeQuery },
      query: StaffUsersQuery,
    },
  },
}).make({
  init: ($) => {
    const cleaned = queryOf($.props.initialQuery) ?? "";

    return {
      activeQuery: cleaned,
      draftQuery: cleaned,
      errorKey: null,
      errorTag: null,
      offset: offsetOfCursor($.props.initialAfter),
      reason: "",
      selectedUserId: $.props.initialUserId ?? null,
      submitting: false,
      validationError: null,
    };
  },
  update: {
    ActionDone: ($, { message }) =>
      $.evolve({
        errorKey: null,
        errorTag: null,
        reason: "",
        submitting: false,
        validationError: null,
      }).run(
        ShowToastCommand.make({ id: "staff-user-action", title: message, type: "success" }).pipe(
          Command.asNoop,
        ),
      ),
    ActionFailed: ($, { errorKey, errorTag }) =>
      $.evolve({ errorKey, errorTag, submitting: false, validationError: null }),
    ChangedQuery: ($, { value }) => $.evolve({ draftQuery: value }),
    ChangedReason: ($, { value }) =>
      $.evolve({ errorKey: null, errorTag: null, reason: value, validationError: null }),
    ClickedAccountAction: ($, { action, userId }) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({
          validationError: "Provide a staff reason before acting on an account.",
        });
      }

      return $.evolve({
        errorKey: null,
        errorTag: null,
        submitting: true,
        validationError: null,
      }).run(
        staffAccountActionCmd.make({
          action,
          locale: $.props.locale,
          offset: $.model.offset,
          query: $.model.activeQuery,
          reason: reason.value,
          userId,
        }),
      );
    },
    ClickedCloseDetail: ($) => $.evolve({ selectedUserId: null }),
    ClickedFirstPage: ($) => $.evolve({ offset: 0 }),
    ClickedInspectUser: ($, { userId }) => $.evolve({ selectedUserId: userId }),
    ClickedNextPage: ($, { nextOffset }) => $.evolve({ offset: nextOffset }),
    ClickedRetry: ($) =>
      $.run(
        retryStaffUsersCmd
          .make({ offset: $.model.offset, query: $.model.activeQuery })
          .pipe(Command.asNoop),
      ),
    SubmittedSearch: ($) =>
      $.evolve({
        activeQuery: queryOf($.model.draftQuery) ?? "",
        offset: 0,
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.errorKey !== null &&
        staffActionErrorAlert(
          h,
          { errorKey: model.errorKey, tag: model.errorTag },
          { locale: h.props.locale, tr },
        ),
      // Audit & impersonation disclosures (Code du travail L1222-4 / GDPR transparency).
      uiAlert(h, {
        description: `${tr.t("Staff.accountActions.reasonHint")} ${tr.t("Staff.accountActions.impersonate.description")}`,
        title: tr.t("Staff.accountActions.title"),
      }),
      uiCard(h).children(
        h.form
          .on("submit", () => StaffUsersMsg.SubmittedSearch(), { preventDefault: true })
          .class("grid grid-cols-1 gap-3 sm:grid-cols-3")
          .children(
            uiInput(h, {
              onUpdate: (value) => StaffUsersMsg.ChangedQuery({ value }),
              placeholder: tr.t("Staff.users.searchLabel"),
              type: "text",
              value: model.draftQuery,
            }),
            uiInput(h, {
              onUpdate: (value) => StaffUsersMsg.ChangedReason({ value }),
              placeholder: "Staff reason (required for actions)",
              type: "text",
              value: model.reason,
            }),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
        h.p
          .class("mt-2 text-xs text-muted-foreground")
          .children(tr.t("Staff.accountActions.ban.description")),
      ),
      model.selectedUserId !== null &&
        h.div.class("flex flex-col gap-2").children(
          h.div.class("flex justify-end").children(
            uiButton(h, {
              onPress: StaffUsersMsg.ClickedCloseDetail(),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("Staff.users.back")),
          ),
          StaffUserDetailPanel(h, {
            key: `staff-user-detail-${model.selectedUserId}`,
            props: { locale: h.props.locale, userId: model.selectedUserId },
          }),
        ),
      Option.match(AsyncResult.value(h.queries.users), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.users)
            ? staffHttpErrorAlert(h, h.queries.users, {
                locale: h.props.locale,
                onRetry: StaffUsersMsg.ClickedRetry(),
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, {
                illustration: emptyMembersIllustration(h),
                title: tr.t("Staff.users.none"),
              })
            : h.div.class("flex flex-col gap-3").children(
                uiListFrame(
                  h,
                  ...page.items.map((account) =>
                    h.div
                      .key(account.userId)
                      .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.span
                              .class("font-medium text-foreground")
                              .children(account.email ?? account.userId),
                            h.span
                              .class("font-mono text-muted-foreground")
                              .children(`${account.userId} · ${account.name ?? "—"}`),
                          ),
                        h.div.class("flex flex-wrap items-center gap-1.5").children(
                          account.banned && uiBadge(h, tr.t("Staff.users.banned"), "destructive"),
                          uiButton(h, {
                            onPress: StaffUsersMsg.ClickedInspectUser({ userId: account.userId }),
                            size: "xs",
                            variant: "ghost",
                          }).children(tr.t("Staff.workspaces.open")),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffUsersMsg.ClickedAccountAction({
                              action: account.banned ? "unban" : "ban",
                              userId: account.userId,
                            }),
                            size: "xs",
                            variant: account.banned ? "outline" : "destructive",
                          }).children(
                            account.banned
                              ? tr.t("Staff.accountActions.unban.open")
                              : tr.t("Staff.accountActions.ban.open"),
                          ),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffUsersMsg.ClickedAccountAction({
                              action: "impersonate",
                              userId: account.userId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(tr.t("Staff.accountActions.impersonate.open")),
                          !account.emailVerified &&
                            uiButton(h, {
                              disabled: model.submitting,
                              onPress: StaffUsersMsg.ClickedAccountAction({
                                action: "resend-confirmation",
                                userId: account.userId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children("Resend confirmation"),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffUsersMsg.ClickedAccountAction({
                              action: "sign-out",
                              userId: account.userId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children("Sign out"),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffUsersMsg.ClickedAccountAction({
                              action: "reset-two-step",
                              userId: account.userId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children("Reset 2FA"),
                        ),
                      ),
                  ),
                ),
                (model.offset > 0 || page.nextOffset !== null) &&
                  h.div.class("flex flex-wrap items-center justify-center gap-2").children(
                    model.offset > 0 &&
                      uiButton(h, {
                        onPress: StaffUsersMsg.ClickedFirstPage(),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Staff.search.clear")),
                    page.nextOffset !== null &&
                      uiButton(h, {
                        disabled: h.queries.users.waiting,
                        onPress: StaffUsersMsg.ClickedNextPage({ nextOffset: page.nextOffset }),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Staff.users.more")),
                    page.nextOffset !== null &&
                      uiLinkButton(h, {
                        href: nextPageHref(
                          localizePath("/admin/users", h.props.locale),
                          String(page.nextOffset),
                          { q: queryOf(model.activeQuery) },
                        ),
                        size: "xs",
                        variant: "ghost",
                      }).children(`#${String(page.nextOffset)}`),
                  ),
              ),
      }),
    );
  },
});
