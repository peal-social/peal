import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import {
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AdsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";

const AdsMsg = UiSchema.TaggedEnum({
  ClickedMoreAccounts: {},
  ClickedMoreBoosts: {},
  ClickedRetryAccounts: {},
  ClickedRetryBoosts: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStopBoost: { boostId: Schema.String },
  Done: {},
  Failed: { boostId: Schema.String, failure: AdsUI.StopBoost.error },
});

const retryAccountsCmd = Command.make("AdsPage/RetryAccounts", {}, () =>
  AdsUI.Accounts.invalidate(),
);
const retryBoostsCmd = Command.make("AdsPage/RetryBoosts", {}, () => AdsUI.Boosts.invalidate());

const runStopBoost = (boostId: string, commandId?: string) =>
  AdsUI.StopBoost.make({
    commandId,
    input: { boostId: BoostId.make(boostId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => AdsMsg.Failed({ boostId, failure }),
      onSuccess: () => AdsMsg.Done(),
    }),
  );

export const AdsPage = Html.component({
  message: AdsMsg,
  model: Schema.Struct({
    failedBoostId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(AdsUI.StopBoost.error),
  }),
  name: "AdsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    accounts: {
      args: () => ({ input: {} }),
      query: AdsUI.Accounts,
    },
    boosts: {
      args: () => ({ input: {} }),
      query: AdsUI.Boosts,
    },
  },
}).make({
  init: () => ({ failedBoostId: null, failure: null }),
  update: {
    ClickedMoreAccounts: ($) => $.loadMore("accounts"),
    ClickedMoreBoosts: ($) => $.loadMore("boosts"),
    ClickedRetryAccounts: ($) => $.run(retryAccountsCmd.make().pipe(Command.asNoop)),
    ClickedRetryBoosts: ($) => $.run(retryBoostsCmd.make().pipe(Command.asNoop)),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.failedBoostId === null
        ? $.model
        : $.evolve({ failedBoostId: null, failure: null }).run(
            runStopBoost($.model.failedBoostId, commandId),
          ),
    ClickedStopBoost: ($, { boostId }) =>
      $.evolve({ failedBoostId: null, failure: null }).run(runStopBoost(boostId)),
    Done: ($) => $.evolve({ failedBoostId: null, failure: null }),
    Failed: ($, { boostId, failure }) => $.evolve({ failedBoostId: boostId, failure }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-6 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => AdsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.section.class("flex flex-col gap-3").children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Ads.accounts.title")),
        AsyncResult.isFailure(h.queries.accounts) &&
          readFailureAlert(h, readFailureOf(h.queries.accounts), {
            fallbackKey: "Ads.errors.unknown",
            locale: h.props.locale,
            onRetry: AdsMsg.ClickedRetryAccounts(),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        Option.match(AsyncResult.value(h.queries.accounts), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.accounts) ? null : uiSkeleton(h, "h-16 w-full"),
          onSome: (value) => {
            const list = value.items;

            return list.length === 0
              ? uiEmptyState(h, { title: tr.t("Ads.accounts.empty") })
              : h.div.class("flex flex-col gap-3").children(
                  uiListFrame(
                    h,
                    ...list.map((acc) =>
                      h.div
                        .key(acc.adAccountId)
                        .class("flex items-center justify-between px-4 py-3 text-sm")
                        .children(
                          h.span.class("font-medium").children(acc.name),
                          uiBadge(h, acc.adAccountId, "secondary"),
                        ),
                    ),
                  ),
                  value.more._tag === "Available" &&
                    h.div.class("flex justify-center").children(
                      uiButton(h, {
                        onPress: AdsMsg.ClickedMoreAccounts(),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Posts.List.loadMore")),
                    ),
                );
          },
        }),
      ),
      h.section.class("flex flex-col gap-3").children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Ads.paid.boostsTitle")),
        AsyncResult.isFailure(h.queries.boosts) &&
          readFailureAlert(h, readFailureOf(h.queries.boosts), {
            fallbackKey: "Ads.paid.loadFailed",
            locale: h.props.locale,
            onRetry: AdsMsg.ClickedRetryBoosts(),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        Option.match(AsyncResult.value(h.queries.boosts), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.boosts) ? null : uiSkeleton(h, "h-16 w-full"),
          onSome: (value) => {
            const list = value.items;

            return list.length === 0
              ? uiEmptyState(h, { title: tr.t("Ads.paid.noBoosts") })
              : h.div.class("flex flex-col gap-3").children(
                  uiListFrame(
                    h,
                    ...list.map((boost) =>
                      h.div
                        .key(boost.boostId)
                        .class("flex items-center justify-between px-4 py-3 text-sm")
                        .children(
                          h.div
                            .class("flex items-center gap-2")
                            .children(
                              h.span.class("font-medium").children(boost.boostId),
                              uiBadge(h, boost.status, "secondary"),
                            ),
                          boost.status === "Active" &&
                            uiButton(h, {
                              onPress: AdsMsg.ClickedStopBoost({
                                boostId: boost.boostId,
                              }),
                              size: "xs",
                              variant: "destructive",
                            }).children(tr.t("Ads.paid.stop")),
                        ),
                    ),
                  ),
                  value.more._tag === "Available" &&
                    h.div.class("flex justify-center").children(
                      uiButton(h, {
                        onPress: AdsMsg.ClickedMoreBoosts(),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Posts.List.loadMore")),
                    ),
                );
          },
        }),
      ),
    );
  },
});
