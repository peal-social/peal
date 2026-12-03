import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AdsUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";

const AdsMsg = UiSchema.TaggedEnum({
  ClickedStopBoost: { boostId: Schema.String },
  Done: {},
  Failed: { message: Schema.String },
});

export const AdsPage = Html.component({
  message: AdsMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
  }),
  name: "AdsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    accounts: {
      args: ({ props }) => ({
        input: { workspaceId: WorkspaceId.make(props.workspaceId) } as never,
      }),
      query: AdsUI.Accounts,
    },
    boosts: {
      args: ({ props }) => ({
        input: { workspaceId: WorkspaceId.make(props.workspaceId) } as never,
      }),
      query: AdsUI.Boosts,
    },
  },
}).make({
  init: () => ({ error: null }),
  update: {
    ClickedStopBoost: ($, { boostId }) =>
      $.evolve({ error: null }).run(
        AdsUI.StopBoost.make({
          input: { boostId: boostId as never },
        }).pipe(
          Command.match({
            onFailure: (f) => AdsMsg.Failed({ message: f._tag }),
            onSuccess: () => AdsMsg.Done(),
          }),
        ),
      ),
    Done: ($) => $.evolve({ error: null }),
    Failed: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-6 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.section.class("flex flex-col gap-3").children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Ads.accounts.title")),
        AsyncResult.match(h.queries.accounts, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Ads.errors.unknown"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-16 w-full"),
          onSuccess: ({ value }) => {
            const list = value.items;

            return list.length === 0
              ? uiEmptyState(h, { title: tr.t("Ads.accounts.empty") })
              : uiListFrame(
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
                );
          },
        }),
      ),
      h.section.class("flex flex-col gap-3").children(
        h.h2.class("text-sm font-medium text-foreground").children(tr.t("Ads.paid.boostsTitle")),
        AsyncResult.match(h.queries.boosts, {
          onFailure: () =>
            uiAlert(h, {
              description: tr.t("Ads.paid.loadFailed"),
              variant: "destructive",
            }),
          onInitial: () => uiSkeleton(h, "h-16 w-full"),
          onSuccess: ({ value }) => {
            const list = value.items;

            return list.length === 0
              ? uiEmptyState(h, { title: tr.t("Ads.paid.noBoosts") })
              : uiListFrame(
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
                );
          },
        }),
      ),
    );
  },
});
