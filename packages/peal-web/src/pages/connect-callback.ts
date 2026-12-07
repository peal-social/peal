import { Effect, Option, Schema } from "effect";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ChannelPlatformSchema } from "peal-contract/platform";
import type { ChannelPlatform } from "peal-contract/platform";
import { Network } from "peal-domain-ads/Network";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiLinkButton,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import {
  completeAdSignIn,
  connectAdAccounts,
  forgetAdSignIn,
  OfferedAdAccountSchema,
  pendingAdWorkspace,
  signInErrorOf,
} from "#ads/sign-in.ts";
import { channelErrorOf } from "#channels/channel-refusal.ts";
import { chooseAccounts, completeConnect, ConnectOptionSchema } from "#channels/connect-api.ts";
import { forgetConnection, pendingWorkspace } from "#channels/pending-connection.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame } from "#pages/shell.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Social Account OAuth Callback & Multi-Account Picker
// (/connect/:platform/callback & /connect/wordpress-com/callback)
// ---------------------------------------------------------------------------

const decodeChannelPlatform = Schema.decodeUnknownOption(ChannelPlatformSchema);

const normalizeRoutePlatform = (raw: string): Option.Option<ChannelPlatform> =>
  decodeChannelPlatform(raw === "wordpress-com" ? "wordpressCom" : raw);

const PlatformCallbackMsg = UiSchema.TaggedEnum({
  ChoiceLoaded: {
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
    workspaceId: Schema.String,
  },
  Connected: { workspaceId: Schema.String },
  Failed: { message: Schema.String, workspaceId: Schema.NullOr(Schema.String) },
  SubmittedChoice: {},
  ToggledOption: { checked: Schema.Boolean, platformAccountId: Schema.String },
});

const completePlatformCallbackCmd = Command.make(
  "ConnectCallback/CompletePlatform",
  {
    args: Schema.Struct({
      code: Schema.NullOr(Schema.String),
      error: Schema.NullOr(Schema.String),
      iss: Schema.NullOr(Schema.String),
      locale: Schema.Literals(["en", "fr"]),
      platform: Schema.String,
      state: Schema.NullOr(Schema.String),
    }),
  },
  ({ code, error, iss, locale, platform, state }) => {
    const tr = createTranslator(locale);
    const parsedPlatform = normalizeRoutePlatform(platform);

    if (Option.isNone(parsedPlatform)) {
      return Effect.succeed(
        PlatformCallbackMsg.Failed({
          message: tr.t("ChannelsPage.errors.platformNotSupported"),
          workspaceId: null,
        }),
      );
    }

    const wsId = pendingWorkspace(parsedPlatform.value);

    if (wsId === null) {
      return Effect.succeed(
        PlatformCallbackMsg.Failed({
          message: tr.t("ConnectCallbackPage.lost"),
          workspaceId: null,
        }),
      );
    }

    if (state === null || state === "") {
      return Effect.succeed(
        PlatformCallbackMsg.Failed({
          message: tr.t("ChannelsPage.errors.invalidState"),
          workspaceId: wsId,
        }),
      );
    }

    return completeConnect({
      ...(code === null ? {} : { code }),
      ...(error === null ? {} : { error }),
      ...(iss === null ? {} : { iss }),
      platform: parsedPlatform.value,
      state,
      workspaceId: wsId,
    }).pipe(
      Effect.match({
        onFailure: (refused) => {
          const errorKey = channelErrorOf(refused.kind, refused.reason);

          return PlatformCallbackMsg.Failed({
            message: tr.has(`ChannelsPage.errors.${errorKey}`)
              ? tr.t(`ChannelsPage.errors.${errorKey}`)
              : tr.t("ChannelsPage.errors.unknown"),
            workspaceId: wsId,
          });
        },
        onSuccess: (ended) => {
          if (ended._tag === "Connected") {
            forgetConnection();

            return PlatformCallbackMsg.Connected({ workspaceId: wsId });
          }

          return PlatformCallbackMsg.ChoiceLoaded({
            options: ended.options,
            selection: ended.selection,
            workspaceId: wsId,
          });
        },
      }),
    );
  },
);

const submitPlatformChoiceCmd = Command.make(
  "ConnectCallback/SubmitPlatformChoice",
  {
    args: Schema.Struct({
      locale: Schema.Literals(["en", "fr"]),
      picked: Schema.Array(Schema.String),
      platform: Schema.String,
      selection: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ locale, picked, platform, selection, workspaceId }) => {
    const tr = createTranslator(locale);
    const parsedPlatform = normalizeRoutePlatform(platform);

    if (Option.isNone(parsedPlatform)) {
      return Effect.succeed(
        PlatformCallbackMsg.Failed({
          message: tr.t("ChannelsPage.errors.platformNotSupported"),
          workspaceId,
        }),
      );
    }

    return chooseAccounts({
      picked,
      platform: parsedPlatform.value,
      selection,
      workspaceId,
    }).pipe(
      Effect.match({
        onFailure: (refused) => {
          const errorKey = channelErrorOf(refused.kind, refused.reason);

          return PlatformCallbackMsg.Failed({
            message: tr.has(`ChannelsPage.errors.${errorKey}`)
              ? tr.t(`ChannelsPage.errors.${errorKey}`)
              : tr.t("ChannelsPage.errors.unknown"),
            workspaceId,
          });
        },
        onSuccess: () => {
          forgetConnection();

          return PlatformCallbackMsg.Connected({ workspaceId });
        },
      }),
    );
  },
);

export const PlatformConnectCallbackPage = Html.component({
  message: PlatformCallbackMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    options: Schema.Array(ConnectOptionSchema),
    phase: Schema.Literals(["completing", "choosing", "submitting", "failed"]),
    picked: Schema.Array(Schema.String),
    selection: Schema.NullOr(Schema.String),
    workspaceId: Schema.NullOr(Schema.String),
  }),
  name: "PlatformConnectCallbackPage",
  props: Schema.Struct({
    code: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    iss: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    platform: Schema.String,
    state: Schema.NullOr(Schema.String),
  }),
}).make({
  init: ($) =>
    $.set({
      error: null,
      options: [],
      phase: "completing" as const,
      picked: [],
      selection: null,
      workspaceId: null,
    }).run(
      completePlatformCallbackCmd.make({
        code: $.props.code,
        error: $.props.error,
        iss: $.props.iss,
        locale: $.props.locale,
        platform: $.props.platform,
        state: $.props.state,
      }),
    ),
  update: {
    ChoiceLoaded: ($, { options, selection, workspaceId }) =>
      $.evolve({
        error: null,
        options,
        phase: "choosing" as const,
        picked: options.map((o) => o.platformAccountId),
        selection,
        workspaceId,
      }),
    Connected: ($, { workspaceId }) =>
      $.run(
        Router.push(
          AppRoute,
          localizedRouteOf(AppRoute.WorkspaceChannels({ params: { workspaceId } }), $.props.locale),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { message, workspaceId }) =>
      $.evolve({
        error: message,
        phase: "failed" as const,
        workspaceId: workspaceId ?? $.model.workspaceId,
      }),
    SubmittedChoice: ($) => {
      if (
        $.model.phase === "submitting" ||
        $.model.selection === null ||
        $.model.workspaceId === null ||
        $.model.picked.length === 0
      ) {
        return $.model;
      }

      return $.evolve({ error: null, phase: "submitting" as const }).run(
        submitPlatformChoiceCmd.make({
          locale: $.props.locale,
          picked: $.model.picked,
          platform: $.props.platform,
          selection: $.model.selection,
          workspaceId: $.model.workspaceId,
        }),
      );
    },
    ToggledOption: ($, { checked, platformAccountId }) =>
      $.evolve({
        picked: checked
          ? [...new Set([...$.model.picked, platformAccountId])]
          : $.model.picked.filter((id) => id !== platformAccountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const backHref =
      model.workspaceId === null
        ? localizePath("/", h.props.locale)
        : localizePath(`/${model.workspaceId}/channels`, h.props.locale);
    const backLabel =
      model.workspaceId === null
        ? tr.t("ConnectCallbackPage.toWorkspaces")
        : tr.t("ConnectCallbackPage.toChannels");

    if (model.phase === "completing") {
      return plainFrame(
        h,
        {
          subtitle: tr.t("ConnectCallbackPage.description"),
          locale: h.props.locale,
          title: tr.t("ConnectCallbackPage.title"),
        },
        h.div
          .class("flex flex-col gap-3")
          .children(
            h.p
              .class("text-sm text-muted-foreground")
              .children(tr.t("ConnectCallbackPage.connecting")),
            uiSkeleton(h, "h-12 w-full"),
          ),
      );
    }

    if (model.phase === "failed") {
      return plainFrame(
        h,
        {
          locale: h.props.locale,
          title: tr.t("ConnectCallbackPage.failedTitle"),
        },
        h.div.class("flex flex-col gap-4").children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          uiLinkButton(h, { href: backHref, variant: "outline" }).children(backLabel),
        ),
      );
    }

    const platformParam = h.props.platform === "wordpress-com" ? "wordpressCom" : h.props.platform;
    const count = model.picked.length;

    return plainFrame(
      h,
      {
        subtitle: tr.t("MetaChannels.chooseDescription", { platform: platformParam }),
        locale: h.props.locale,
        title: tr.t("MetaChannels.chooseTitle", { platform: platformParam }),
      },
      h.form
        .on("submit", () => PlatformCallbackMsg.SubmittedChoice(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          h.fieldset.class("flex flex-col gap-2").children(
            ...model.options.map((opt) => {
              const id = `pick-account-${opt.platformAccountId}`;
              const checked = model.picked.includes(opt.platformAccountId);
              const title = opt.displayName ?? opt.handle;
              const showHandle = opt.displayName !== null && opt.displayName !== opt.handle;

              return h.div
                .key(opt.platformAccountId)
                .class("hairline flex items-center gap-3 rounded-card px-3 py-2.5 text-sm")
                .children(
                  uiCheckbox(h, {
                    checked,
                    disabled: model.phase === "submitting",
                    id,
                    onToggle: (next) =>
                      PlatformCallbackMsg.ToggledOption({
                        checked: next,
                        platformAccountId: opt.platformAccountId,
                      }),
                  }),
                  h.label
                    .attr("for", id)
                    .class("flex min-w-0 flex-1 cursor-pointer flex-col")
                    .children(
                      h.span.class("truncate font-medium text-foreground").children(title),
                      showHandle &&
                        h.span.class("truncate text-xs text-muted-foreground").children(opt.handle),
                    ),
                );
            }),
          ),
          h.div.class("flex items-center justify-between gap-2 pt-2").children(
            uiLinkButton(h, { href: backHref, size: "sm", variant: "outline" }).children(backLabel),
            uiButton(h, {
              disabled: model.phase === "submitting" || count === 0,
              type: "submit",
            }).children(
              model.phase === "submitting"
                ? tr.t("MetaChannels.connectingChosen")
                : tr.t("MetaChannels.connectChosen", { count }),
            ),
          ),
        ),
    );
  },
});

// ---------------------------------------------------------------------------
// Ad Network OAuth Callback & Ad Account Picker
// (/connect/ads/:network/callback)
// ---------------------------------------------------------------------------

const decodeNetwork = Schema.decodeUnknownOption(Network);

const AdsCallbackMsg = UiSchema.TaggedEnum({
  Connected: { workspaceId: Schema.String },
  Failed: { message: Schema.String, workspaceId: Schema.NullOr(Schema.String) },
  ListingLoaded: {
    accounts: Schema.Array(OfferedAdAccountSchema),
    selection: Schema.String,
    workspaceId: Schema.String,
  },
  SubmittedChoice: {},
  ToggledAccount: { checked: Schema.Boolean, networkAccountId: Schema.String },
});

const completeAdsCallbackCmd = Command.make(
  "AdsCallback/Complete",
  {
    args: Schema.Struct({
      code: Schema.NullOr(Schema.String),
      error: Schema.NullOr(Schema.String),
      locale: Schema.Literals(["en", "fr"]),
      network: Schema.String,
      state: Schema.NullOr(Schema.String),
    }),
  },
  ({ code, error, locale, network, state }) => {
    const tr = createTranslator(locale);
    const parsedNetwork = decodeNetwork(network);

    if (Option.isNone(parsedNetwork)) {
      return Effect.succeed(
        AdsCallbackMsg.Failed({
          message: tr.t("Ads.callback.unreadable"),
          workspaceId: null,
        }),
      );
    }

    const wsId = pendingAdWorkspace(parsedNetwork.value);

    if (wsId === null) {
      return Effect.succeed(
        AdsCallbackMsg.Failed({
          message: tr.t("Ads.callback.lost"),
          workspaceId: null,
        }),
      );
    }

    if (state === null || state === "") {
      return Effect.succeed(
        AdsCallbackMsg.Failed({
          message: tr.t("Ads.callback.unreadable"),
          workspaceId: wsId,
        }),
      );
    }

    return completeAdSignIn(wsId, parsedNetwork.value, {
      ...(code === null ? {} : { code }),
      ...(error === null ? {} : { error }),
      state,
    }).pipe(
      Effect.match({
        onFailure: (refused) => {
          const err = signInErrorOf(refused);
          const msg =
            err.key === "signInFailed"
              ? tr.t("Ads.errors.signInFailed", { reason: err.reason })
              : tr.has(`Ads.errors.${err.key}`)
                ? tr.t(`Ads.errors.${err.key}`)
                : tr.t("Ads.errors.unknown");

          return AdsCallbackMsg.Failed({ message: msg, workspaceId: wsId });
        },
        onSuccess: (listing) =>
          AdsCallbackMsg.ListingLoaded({
            accounts: listing.accounts,
            selection: listing.selection,
            workspaceId: wsId,
          }),
      }),
    );
  },
);

const submitAdsChoiceCmd = Command.make(
  "AdsCallback/SubmitChoice",
  {
    args: Schema.Struct({
      locale: Schema.Literals(["en", "fr"]),
      network: Schema.String,
      picked: Schema.Array(Schema.String),
      selection: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ locale, network, picked, selection, workspaceId }) => {
    const tr = createTranslator(locale);
    const parsedNetwork = decodeNetwork(network);

    if (Option.isNone(parsedNetwork)) {
      return Effect.succeed(
        AdsCallbackMsg.Failed({
          message: tr.t("Ads.callback.unreadable"),
          workspaceId,
        }),
      );
    }

    return connectAdAccounts(workspaceId, parsedNetwork.value, { picked, selection }).pipe(
      Effect.match({
        onFailure: (refused) => {
          const err = signInErrorOf(refused);
          const msg =
            err.key === "signInFailed"
              ? tr.t("Ads.errors.signInFailed", { reason: err.reason })
              : tr.has(`Ads.errors.${err.key}`)
                ? tr.t(`Ads.errors.${err.key}`)
                : tr.t("Ads.errors.unknown");

          return AdsCallbackMsg.Failed({ message: msg, workspaceId });
        },
        onSuccess: () => {
          forgetAdSignIn();

          return AdsCallbackMsg.Connected({ workspaceId });
        },
      }),
    );
  },
);

export const AdsConnectCallbackPage = Html.component({
  message: AdsCallbackMsg,
  model: Schema.Struct({
    accounts: Schema.Array(OfferedAdAccountSchema),
    error: Schema.NullOr(Schema.String),
    phase: Schema.Literals(["completing", "choosing", "submitting", "failed"]),
    picked: Schema.Array(Schema.String),
    selection: Schema.NullOr(Schema.String),
    workspaceId: Schema.NullOr(Schema.String),
  }),
  name: "AdsConnectCallbackPage",
  props: Schema.Struct({
    code: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    network: Schema.String,
    state: Schema.NullOr(Schema.String),
  }),
}).make({
  init: ($) =>
    $.set({
      accounts: [],
      error: null,
      phase: "completing" as const,
      picked: [],
      selection: null,
      workspaceId: null,
    }).run(
      completeAdsCallbackCmd.make({
        code: $.props.code,
        error: $.props.error,
        locale: $.props.locale,
        network: $.props.network,
        state: $.props.state,
      }),
    ),
  update: {
    Connected: ($, { workspaceId }) =>
      $.run(
        Router.push(
          AppRoute,
          localizedRouteOf(AppRoute.WorkspaceAds({ params: { workspaceId } }), $.props.locale),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { message, workspaceId }) =>
      $.evolve({
        error: message,
        phase: "failed" as const,
        workspaceId: workspaceId ?? $.model.workspaceId,
      }),
    ListingLoaded: ($, { accounts, selection, workspaceId }) =>
      $.evolve({
        accounts,
        error: null,
        phase: "choosing" as const,
        picked: accounts.filter((a) => a.connectable).map((a) => a.networkAccountId),
        selection,
        workspaceId,
      }),
    SubmittedChoice: ($) => {
      if (
        $.model.phase === "submitting" ||
        $.model.selection === null ||
        $.model.workspaceId === null ||
        $.model.picked.length === 0
      ) {
        return $.model;
      }

      return $.evolve({ error: null, phase: "submitting" as const }).run(
        submitAdsChoiceCmd.make({
          locale: $.props.locale,
          network: $.props.network,
          picked: $.model.picked,
          selection: $.model.selection,
          workspaceId: $.model.workspaceId,
        }),
      );
    },
    ToggledAccount: ($, { checked, networkAccountId }) =>
      $.evolve({
        picked: checked
          ? [...new Set([...$.model.picked, networkAccountId])]
          : $.model.picked.filter((id) => id !== networkAccountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const backHref =
      model.workspaceId === null
        ? localizePath("/", h.props.locale)
        : localizePath(`/${model.workspaceId}/ads`, h.props.locale);
    const backLabel =
      model.workspaceId === null ? tr.t("Ads.callback.toWorkspaces") : tr.t("Ads.callback.toAds");

    if (model.phase === "completing") {
      return plainFrame(
        h,
        {
          subtitle: tr.t("Ads.callback.description"),
          locale: h.props.locale,
          title: tr.t("Ads.callback.title"),
        },
        h.div
          .class("flex flex-col gap-3")
          .children(
            h.p.class("text-sm text-muted-foreground").children(tr.t("Ads.callback.completing")),
            uiSkeleton(h, "h-12 w-full"),
          ),
      );
    }

    if (model.phase === "failed") {
      return plainFrame(
        h,
        {
          locale: h.props.locale,
          title: tr.t("Ads.callback.failedTitle"),
        },
        h.div.class("flex flex-col gap-4").children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          uiLinkButton(h, { href: backHref, variant: "outline" }).children(backLabel),
        ),
      );
    }

    if (model.accounts.length === 0) {
      return plainFrame(
        h,
        {
          subtitle: tr.t("Ads.callback.chooseDescription"),
          locale: h.props.locale,
          title: tr.t("Ads.callback.chooseTitle"),
        },
        h.div
          .class("flex flex-col gap-4")
          .children(
            h.p.class("text-sm text-muted-foreground").children(tr.t("Ads.callback.none")),
            uiLinkButton(h, { href: backHref, variant: "outline" }).children(backLabel),
          ),
      );
    }

    const count = model.picked.length;

    return plainFrame(
      h,
      {
        subtitle: tr.t("Ads.callback.chooseDescription"),
        locale: h.props.locale,
        title: tr.t("Ads.callback.chooseTitle"),
      },
      h.form
        .on("submit", () => AdsCallbackMsg.SubmittedChoice(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          h.fieldset.class("flex flex-col gap-2").children(
            ...model.accounts.map((acc) => {
              const id = `pick-ad-${acc.networkAccountId}`;
              const checked = model.picked.includes(acc.networkAccountId);
              const detail = tr.t("Ads.callback.detail", {
                currency: acc.currency,
                status: tr.t("Ads.accounts.status", { status: acc.status }),
                timeZone: acc.timeZone ?? tr.t("Ads.callback.noTimeZone"),
              });

              return h.div
                .key(acc.networkAccountId)
                .class("hairline flex items-center gap-3 rounded-card px-3 py-2.5 text-sm")
                .children(
                  uiCheckbox(h, {
                    checked,
                    disabled: !acc.connectable || model.phase === "submitting",
                    id,
                    onToggle: (next) =>
                      AdsCallbackMsg.ToggledAccount({
                        checked: next,
                        networkAccountId: acc.networkAccountId,
                      }),
                  }),
                  h.label
                    .attr("for", id)
                    .class("flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5")
                    .children(
                      h.span.class("truncate font-medium text-foreground").children(acc.name),
                      h.span.class("truncate text-xs text-muted-foreground").children(detail),
                      !acc.connectable &&
                        uiBadge(
                          h,
                          tr.t("Ads.callback.unsupported", { reason: "timeZoneUnknown" }),
                          "destructive",
                        ),
                    ),
                );
            }),
          ),
          h.div.class("flex items-center justify-between gap-2 pt-2").children(
            uiLinkButton(h, { href: backHref, size: "sm", variant: "outline" }).children(backLabel),
            uiButton(h, {
              disabled: model.phase === "submitting" || count === 0,
              type: "submit",
            }).children(
              model.phase === "submitting"
                ? tr.t("Ads.callback.connectingChosen")
                : tr.t("Ads.callback.connectChosen", { count }),
            ),
          ),
        ),
    );
  },
});
