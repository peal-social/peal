import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { PartnerName } from "peal-domain-access/Partner/Details";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AccessStaffUI, ShortLinksStaffUI, WebhooksStaffUI } from "#api/domain-ui.ts";
import { StaffUsersQuery } from "#api/staff-queries.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema } from "#pages/staff/shell.ts";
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

    return Effect.all([
      WebhooksStaffUI.Oversight.invalidate({ key: id }),
      WebhooksStaffUI.Deliveries.invalidate({ input: { workspaceId: id } }),
    ]).pipe(Effect.asVoid);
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
              ? readFailureAlert(h, readFailureOf(h.queries.endpoints), {
                  fallbackKey: "Refusals.unknown",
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
              ? uiEmptyState(h, { title: "No webhook endpoints" })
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
          readFailureAlert(h, readFailureOf(h.queries.deliveries), {
            fallbackKey: "Refusals.unknown",
            locale: h.props.locale,
            onRetry: StaffWorkspaceWebhooksMsg.ClickedRetry(),
            tr,
          }),
        Option.match(AsyncResult.value(h.queries.deliveries), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.deliveries) ? null : uiSkeleton(h, "h-16 w-full"),
          onSome: (page) =>
            page.items.length === 0
              ? uiEmptyState(h, { title: "No webhook deliveries" })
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
                  page.more._tag === "Available" &&
                    h.div.class("flex justify-center").children(
                      uiButton(h, {
                        disabled: h.queries.deliveries.waiting,
                        onPress: StaffWorkspaceWebhooksMsg.ClickedLoadMore(),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Posts.List.loadMore")),
                    ),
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
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffWorkspacesMsg.ClickedRetryGrant({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? readFailureAlert(h, readFailureOf(h.queries.oversight), {
                fallbackKey: "Refusals.unknown",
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
      const next = $.model.draftLookup.trim();

      return next === "" ? $.model : $.evolve({ activeLookup: next });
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
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffShortLinkMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? readFailureAlert(h, readFailureOf(h.queries.oversight), {
                fallbackKey: "Staff.errors.linkGone",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (snap) =>
          Option.match(snap.state, {
            onNone: () => uiEmptyState(h, { title: tr.t("Staff.errors.linkGone") }),
            onSome: (state) =>
              state._tag === "Unknown"
                ? uiEmptyState(h, { title: tr.t("Staff.errors.linkGone") })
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
        ? $.evolve({ validationError: "Enter a valid short link code or URL." })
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

const StaffUsersMsg = UiSchema.TaggedEnum({
  ActionDone: { message: Schema.String },
  ActionFailed: { message: Schema.String },
  ChangedQuery: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ClickedAccountAction: {
    action: Schema.Literals([
      "ban",
      "unban",
      "impersonate",
      "sign-out",
      "resend-confirmation",
      "reset-two-step",
    ]),
    userId: Schema.String,
  },
  SubmittedSearch: {},
});

const staffAccountActionCmd = Command.make(
  "StaffUsers/AccountAction",
  {
    args: Schema.Struct({
      action: Schema.Literals([
        "ban",
        "unban",
        "impersonate",
        "sign-out",
        "resend-confirmation",
        "reset-two-step",
      ]),
      reason: Schema.String,
      userId: Schema.String,
    }),
  },
  ({ action, reason, userId }) =>
    Effect.gen(function* runAction() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(
        `/api/staff/users/${encodeURIComponent(userId)}/${action}`,
      ).pipe(HttpClientRequest.bodyJsonUnsafe({ reason }));
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return StaffUsersMsg.ActionFailed({
          message: `Action ${action} answered ${String(res.status)}.`,
        });
      }

      return StaffUsersMsg.ActionDone({ message: `Action "${action}" completed for ${userId}.` });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        StaffUsersMsg.ActionFailed({ message: `Could not complete ${action}.` }),
      ),
    ),
);

export const StaffUsersPage = Html.component({
  message: StaffUsersMsg,
  model: Schema.Struct({
    activeQuery: Schema.String,
    draftQuery: Schema.String,
    error: Schema.NullOr(Schema.String),
    reason: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "StaffUsersPage",
  props: Schema.Struct({
    initialQuery: Schema.String,
    locale: LocaleSchema,
  }),
  queries: {
    users: {
      args: ({ model }) => ({ query: model.activeQuery }),
      query: StaffUsersQuery,
    },
  },
}).make({
  init: ($) => ({
    activeQuery: $.props.initialQuery,
    draftQuery: $.props.initialQuery,
    error: null,
    reason: "",
    submitting: false,
  }),
  update: {
    ActionDone: ($, { message }) =>
      $.evolve({ error: null, reason: "", submitting: false }).run(
        ShowToastCommand.make({ id: "staff-user-action", title: message, type: "success" }).pipe(
          Command.asNoop,
        ),
      ),
    ActionFailed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    ChangedQuery: ($, { value }) => $.evolve({ draftQuery: value }),
    ChangedReason: ($, { value }) => $.evolve({ error: null, reason: value }),
    ClickedAccountAction: ($, { action, userId }) => {
      if ($.model.reason.trim() === "") {
        return $.evolve({ error: "Provide a staff reason before acting on an account." });
      }

      return $.evolve({ error: null, submitting: true }).run(
        staffAccountActionCmd.make({ action, reason: $.model.reason.trim(), userId }),
      );
    },
    SubmittedSearch: ($) => $.evolve({ activeQuery: $.model.draftQuery.trim() }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      uiCard(h).children(
        h.form
          .on("submit", () => StaffUsersMsg.SubmittedSearch(), { preventDefault: true })
          .class("grid grid-cols-1 gap-3 sm:grid-cols-3")
          .children(
            uiInput(h, {
              onUpdate: (value) => StaffUsersMsg.ChangedQuery({ value }),
              placeholder: "Search by email or name",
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
      ),
      Option.match(AsyncResult.value(h.queries.users), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.users)
            ? uiAlert(h, { description: "Could not load accounts.", variant: "destructive" })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, { title: "No matching accounts" })
            : uiListFrame(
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
                        account.banned && uiBadge(h, "Banned", "destructive"),
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffUsersMsg.ClickedAccountAction({
                            action: account.banned ? "unban" : "ban",
                            userId: account.userId,
                          }),
                          size: "xs",
                          variant: account.banned ? "outline" : "destructive",
                        }).children(account.banned ? "Unban" : "Ban"),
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
      }),
    );
  },
});
