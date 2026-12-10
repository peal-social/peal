import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Command } from "effect/ui";
import { ChannelPlatformSchema, PlatformSchema } from "peal-contract/platform";
import { Network } from "peal-domain-ads/Network";
import { Login } from "peal-domain-social-accounts/Platform";
import {
  AdListingSchema,
  completeAdSignIn,
  connectAdAccounts,
  forgetAdSignInEffect,
  pendingAdWorkspaceEffect,
  rememberAdSignInEffect,
  removeAdSignIn,
  signInErrorOf,
  startAdSignIn,
} from "#ads/sign-in.ts";
import { PanelStateSchema, panelStateOf, panelStorageKey } from "#agent/panel-state.ts";
import { boardFrom, boardKey, BoardSchema, boardText, defaultBoard } from "#analytics/widgets.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { channelErrorOf } from "#channels/channel-refusal.ts";
import {
  chooseAccounts,
  completeConnect,
  ConnectOptionSchema,
  startConnect,
} from "#channels/connect-api.ts";
import {
  forgetConnectionEffect,
  pendingWorkspaceEffect,
  rememberConnectionEffect,
} from "#channels/pending-connection.ts";
import {
  forgetLinkEffect,
  PendingBrandSchema,
  pendingLinkEntryEffect,
  rememberLinkEffect,
} from "#connect-link/pending-link.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  clearDraftEffect,
  draftOf,
  readDraftEffect,
  storedDraftOf,
  writeDraftEffect,
} from "#studio/draft.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);
const decodeNetwork = Schema.decodeUnknownOption(Network);
const decodePlatform = Schema.decodeUnknownOption(ChannelPlatformSchema);
const decodeLinkPlatform = Schema.decodeUnknownOption(PlatformSchema);
const decodeLogin = Schema.decodeUnknownOption(Login);

const LinkCallbackChooseSchema = Schema.Struct({
  options: Schema.Array(ConnectOptionSchema),
  selection: Schema.String,
});
const LinkCallbackTagSchema = Schema.Struct({
  _tag: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
});
const HandoffResponseSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("redirect"),
    url: Schema.String,
  }),
  Schema.Struct({
    options: Schema.Array(ConnectOptionSchema),
    partner: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
    selection: Schema.String,
    status: Schema.Literal("choose"),
  }),
]);
const decodeLinkChoose = Schema.decodeUnknownOption(LinkCallbackChooseSchema);
const decodeLinkTag = Schema.decodeUnknownOption(LinkCallbackTagSchema);
const decodeHandoffResponse = Schema.decodeUnknownOption(HandoffResponseSchema);

const callbackRouteUrl = (path: string): URL | null =>
  typeof globalThis.location !== "undefined" && globalThis.location.origin !== ""
    ? new URL(path, globalThis.location.origin)
    : null;

const normalizeRoutePlatform = (raw: string) =>
  decodePlatform(raw === "wordpress-com" ? "wordpressCom" : raw);

/** Loads the current person's analytics widget board from `BrowserStorage`. */
export class LoadAnalyticsWidgetsCommand extends Command.Service<LoadAnalyticsWidgetsCommand>()(
  "peal/Analytics/LoadWidgets",
  {
    args: Schema.Struct({
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: BoardSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ userId, workspaceId }) =>
        storage.local.get(boardKey({ userId, workspaceId })).pipe(
          Effect.map((stored) => boardFrom(stored ?? null)),
          Effect.orElseSucceed(() => defaultBoard),
        );
    }),
  );
}

/** Saves the current person's analytics widget board to `BrowserStorage`. */
export class SaveAnalyticsWidgetsCommand extends Command.Service<SaveAnalyticsWidgetsCommand>()(
  "peal/Analytics/SaveWidgets",
  {
    args: Schema.Struct({
      board: BoardSchema,
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ board, userId, workspaceId }) =>
        storage.local.set(boardKey({ userId, workspaceId }), boardText(board)).pipe(Effect.ignore);
    }),
  );
}

/** Loads the current person's saved Studio draft JSON from `BrowserStorage`, or null. */
export class LoadStudioDraftCommand extends Command.Service<LoadStudioDraftCommand>()(
  "peal/Studio/LoadDraft",
  {
    args: Schema.Struct({
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.NullOr(Schema.String),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ userId, workspaceId }) =>
        readDraftEffect({ userId, workspaceId }).pipe(
          Effect.map(
            Option.match({
              onNone: () => null,
              onSome: storedDraftOf,
            }),
          ),
          Effect.provideService(BrowserStorage, storage),
        );
    }),
  );
}

/** Saves or clears the current person's Studio draft in `BrowserStorage`. */
export class SaveStudioDraftCommand extends Command.Service<SaveStudioDraftCommand>()(
  "peal/Studio/SaveDraft",
  {
    args: Schema.Struct({
      payload: Schema.NullOr(Schema.String),
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ payload, userId, workspaceId }) => {
        const owner = { userId, workspaceId };
        const parsed = draftOf(payload);

        return Option.match(parsed, {
          onNone: () => clearDraftEffect(owner),
          onSome: (edit) => writeDraftEffect(owner, edit),
        }).pipe(Effect.provideService(BrowserStorage, storage));
      };
    }),
  );
}

export const StartConnectOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("Redirect", { url: Schema.String }),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
]);

/** Remembers the pending ad sign-in in `BrowserStorage` and starts the OAuth flow. */
export class StartAdSignInCommand extends Command.Service<StartAdSignInCommand>()(
  "peal/Ads/StartSignIn",
  {
    args: Schema.Struct({
      locale: LocaleSchema,
      network: Network,
      workspaceId: Schema.String,
    }),
    success: StartConnectOutcomeSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ locale, network, workspaceId }) =>
        Effect.gen(function* run() {
          const tr = createTranslator(locale);
          const parsed = decodeNetwork(network);

          if (Option.isNone(parsed)) {
            return { _tag: "Failed" as const, message: tr.t("Ads.errors.unknown") };
          }

          yield* rememberAdSignInEffect({ network: parsed.value, workspaceId });

          return yield* startAdSignIn(workspaceId, parsed.value).pipe(
            Effect.match({
              onFailure: (refused) => {
                const err = signInErrorOf(refused);
                const msg =
                  err.key === "signInFailed"
                    ? tr.t("Ads.errors.signInFailed", { reason: err.reason })
                    : tr.has(`Ads.errors.${err.key}`)
                      ? tr.t(`Ads.errors.${err.key}`)
                      : tr.t("Ads.errors.unknown");

                return { _tag: "Failed" as const, message: msg };
              },
              onSuccess: (url) => ({ _tag: "Redirect" as const, url }),
            }),
          );
        }).pipe(Effect.provideService(BrowserStorage, storage));
    }),
  );
}

/** Remembers the pending social channel connection in `BrowserStorage` and starts OAuth. */
export class StartChannelConnectCommand extends Command.Service<StartChannelConnectCommand>()(
  "peal/Channels/StartConnect",
  {
    args: Schema.Struct({
      locale: LocaleSchema,
      login: Schema.NullOr(Schema.String),
      platform: Schema.String,
      reconnectAccountId: Schema.NullOr(Schema.String),
      server: Schema.String,
      workspaceId: Schema.String,
    }),
    success: StartConnectOutcomeSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ locale, login, platform, reconnectAccountId, server, workspaceId }) =>
        Effect.gen(function* run() {
          const tr = createTranslator(locale);
          const parsedPlatform = normalizeRoutePlatform(platform);

          if (Option.isNone(parsedPlatform)) {
            return {
              _tag: "Failed" as const,
              message: tr.t("ChannelsPage.errors.platformNotSupported"),
            };
          }

          const parsedLogin = login === null ? Option.none() : decodeLogin(login);
          const trimmedServer = server.trim();

          yield* rememberConnectionEffect({ platform: parsedPlatform.value, workspaceId });

          return yield* startConnect({
            ...(Option.isSome(parsedLogin) ? { login: parsedLogin.value } : {}),
            platform: parsedPlatform.value,
            ...(trimmedServer === "" ? {} : { server: trimmedServer }),
            ...(reconnectAccountId === null || reconnectAccountId === ""
              ? {}
              : { socialAccountId: reconnectAccountId }),
            workspaceId,
          }).pipe(
            Effect.match({
              onFailure: (refused) => {
                const key = channelErrorOf(refused.kind, refused.reason);

                return {
                  _tag: "Failed" as const,
                  message: tr.has(`ChannelsPage.errors.${key}`)
                    ? tr.t(`ChannelsPage.errors.${key}`)
                    : tr.t("ChannelsPage.errors.unknown"),
                };
              },
              onSuccess: (url) => ({ _tag: "Redirect" as const, url }),
            }),
          );
        }).pipe(Effect.provideService(BrowserStorage, storage));
    }),
  );
}

/** Remembers a hosted connect link's platform & token before redirecting to the platform OAuth screen. */
export class RememberConnectLinkCommand extends Command.Service<RememberConnectLinkCommand>()(
  "peal/ConnectLink/RememberPending",
  {
    args: Schema.Struct({
      brand: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
      platform: Schema.String,
      token: Schema.Redacted(Schema.String),
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ brand, platform, token }) => {
        const parsed = decodeLinkPlatform(platform === "wordpress-com" ? "wordpressCom" : platform);

        if (Option.isNone(parsed)) {
          return Effect.void;
        }

        return rememberLinkEffect({
          ...(brand === undefined ? {} : { brand }),
          platform: parsed.value,
          token: Redacted.value(token),
        }).pipe(Effect.provideService(BrowserStorage, storage));
      };
    }),
  );
}

export const PlatformCallbackOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("Connected", { workspaceId: Schema.String }),
  Schema.TaggedStruct("ChoiceLoaded", {
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
    workspaceId: Schema.String,
  }),
  Schema.TaggedStruct("LinkConnected", {
    brand: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
    linkToken: Schema.Redacted(Schema.String),
  }),
  Schema.TaggedStruct("LinkChoiceLoaded", {
    brand: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
    linkToken: Schema.Redacted(Schema.String),
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
  }),
  Schema.TaggedStruct("HandoffRedirect", { url: Schema.String }),
  Schema.TaggedStruct("HandoffChoiceLoaded", {
    brand: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
  }),
  Schema.TaggedStruct("Failed", {
    brand: PendingBrandSchema.pipe(Schema.NullOr, Schema.optionalKey),
    hosted: Schema.optionalKey(Schema.Boolean),
    message: Schema.String,
    workspaceId: Schema.NullOr(Schema.String),
  }),
]);

/** Completes a social platform OAuth callback using `BrowserStorage` to find the pending connect link or workspace. */
export class CompletePlatformCallbackCommand extends Command.Service<CompletePlatformCallbackCommand>()(
  "peal/ConnectCallback/CompletePlatform",
  {
    args: Schema.Struct({
      code: Schema.NullOr(Schema.String),
      error: Schema.NullOr(Schema.String),
      iss: Schema.NullOr(Schema.String),
      locale: LocaleSchema,
      platform: Schema.String,
      state: Schema.NullOr(Schema.String),
    }),
    success: PlatformCallbackOutcomeSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ code, error, iss, locale, platform, state }) =>
        Effect.gen(function* run() {
          const tr = createTranslator(locale);
          const parsedPlatform = normalizeRoutePlatform(platform);

          if (Option.isNone(parsedPlatform)) {
            return {
              _tag: "Failed" as const,
              message: tr.t("ChannelsPage.errors.platformNotSupported"),
              workspaceId: null,
            };
          }

          const linkPlatform = decodeLinkPlatform(parsedPlatform.value);
          const pendingEntry = Option.isSome(linkPlatform)
            ? yield* pendingLinkEntryEffect(linkPlatform.value)
            : null;
          const linkToken = pendingEntry === null ? null : pendingEntry.token;
          const linkBrand = pendingEntry?.brand ?? null;

          if (linkToken !== null && Option.isSome(linkPlatform)) {
            if (state === null || state === "") {
              yield* forgetLinkEffect;

              return {
                _tag: "Failed" as const,
                brand: linkBrand,
                hosted: true,
                message: tr.t("ConnectLink.errors.invalidState"),
                workspaceId: null,
              };
            }

            const linkOutcome = yield* Effect.gen(function* finishLink() {
              const client = yield* HttpClient.HttpClient;
              const req = HttpClientRequest.post("/api/connect-links/complete").pipe(
                HttpClientRequest.setHeader("x-connect-link-token", linkToken),
                HttpClientRequest.bodyJsonUnsafe({
                  ...(code === null ? {} : { code }),
                  ...(error === null ? {} : { error }),
                  ...(iss === null ? {} : { iss }),
                  platform: linkPlatform.value,
                  state,
                }),
              );
              const res = yield* client.execute(req);
              const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

              return { raw, status: res.status };
            }).pipe(
              Effect.scoped,
              Effect.provide(FetchHttpClient.layer),
              Effect.orElseSucceed(() => ({ raw: null as unknown, status: 500 })),
            );

            if (linkOutcome.status < 200 || linkOutcome.status >= 300) {
              yield* forgetLinkEffect;
              const tag = Option.getOrUndefined(decodeLinkTag(linkOutcome.raw));
              const key =
                tag?._tag === "LinkUnusable"
                  ? "linkCompleted"
                  : tag?.kind !== undefined
                    ? channelErrorOf(tag.kind, tag.reason)
                    : "authorizationFailed";

              return {
                _tag: "Failed" as const,
                brand: linkBrand,
                hosted: true,
                message: tr.has(`ConnectLink.errors.${key}`)
                  ? tr.t(`ConnectLink.errors.${key}`)
                  : tr.t("ConnectLink.errors.authorizationFailed"),
                workspaceId: null,
              };
            }

            const choose = decodeLinkChoose(linkOutcome.raw);

            if (Option.isSome(choose)) {
              return {
                _tag: "LinkChoiceLoaded" as const,
                brand: linkBrand,
                linkToken: Redacted.make(linkToken),
                options: choose.value.options,
                selection: choose.value.selection,
              };
            }

            yield* forgetLinkEffect;

            return {
              _tag: "LinkConnected" as const,
              brand: linkBrand,
              linkToken: Redacted.make(linkToken),
            };
          }

          const wsId = yield* pendingWorkspaceEffect(parsedPlatform.value);

          if (wsId === null) {
            const handoffUrl =
              state !== null && state !== "" ? callbackRouteUrl("/api/connect/handoff") : null;

            if (handoffUrl !== null && state !== null) {
              const handoffOutcome = yield* Effect.gen(function* finishHandoff() {
                const client = yield* HttpClient.HttpClient;
                const req = HttpClientRequest.post(handoffUrl).pipe(
                  HttpClientRequest.bodyJsonUnsafe({
                    ...(code === null ? {} : { code }),
                    ...(error === null ? {} : { error }),
                    ...(iss === null ? {} : { iss }),
                    platform: parsedPlatform.value,
                    state,
                  }),
                );
                const res = yield* client.execute(req);
                const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

                return { raw, status: res.status };
              }).pipe(
                Effect.scoped,
                Effect.provide(FetchHttpClient.layer),
                Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
                Effect.orElseSucceed(() => ({ raw: null as unknown, status: 500 })),
              );

              if (handoffOutcome.status >= 200 && handoffOutcome.status < 300) {
                const parsed = decodeHandoffResponse(handoffOutcome.raw);

                if (Option.isSome(parsed)) {
                  if (parsed.value.status === "redirect") {
                    return { _tag: "HandoffRedirect" as const, url: parsed.value.url };
                  }

                  return {
                    _tag: "HandoffChoiceLoaded" as const,
                    brand: parsed.value.partner ?? null,
                    options: parsed.value.options,
                    selection: parsed.value.selection,
                  };
                }
              }
            }

            return {
              _tag: "Failed" as const,
              message: tr.t("ConnectCallbackPage.lost"),
              workspaceId: null,
            };
          }

          if (state === null || state === "") {
            return {
              _tag: "Failed" as const,
              message: tr.t("ChannelsPage.errors.invalidState"),
              workspaceId: wsId,
            };
          }

          const outcome = yield* completeConnect({
            ...(code === null ? {} : { code }),
            ...(error === null ? {} : { error }),
            ...(iss === null ? {} : { iss }),
            platform: parsedPlatform.value,
            state,
            workspaceId: wsId,
          }).pipe(Effect.result);

          if (outcome._tag === "Failure") {
            const errorKey = channelErrorOf(outcome.failure.kind, outcome.failure.reason);

            return {
              _tag: "Failed" as const,
              message: tr.has(`ChannelsPage.errors.${errorKey}`)
                ? tr.t(`ChannelsPage.errors.${errorKey}`)
                : tr.t("ChannelsPage.errors.unknown"),
              workspaceId: wsId,
            };
          }

          const ended = outcome.success;

          if (ended._tag === "Connected") {
            yield* forgetConnectionEffect;

            return { _tag: "Connected" as const, workspaceId: wsId };
          }

          return {
            _tag: "ChoiceLoaded" as const,
            options: ended.options,
            selection: ended.selection,
            workspaceId: wsId,
          };
        }).pipe(Effect.provideService(BrowserStorage, storage));
    }),
  );
}

/** Submits the picked social accounts for either a workspace connection or a hosted connect link. */
export class SubmitPlatformChoiceCommand extends Command.Service<SubmitPlatformChoiceCommand>()(
  "peal/ConnectCallback/SubmitPlatformChoice",
  {
    args: Schema.Struct({
      handoff: Schema.optionalKey(Schema.Boolean),
      linkToken: Schema.String.pipe(Schema.Redacted, Schema.NullOr, Schema.optionalKey),
      locale: LocaleSchema,
      picked: Schema.Array(Schema.String),
      platform: Schema.String,
      selection: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.Union([
      Schema.TaggedStruct("Connected", { workspaceId: Schema.String }),
      Schema.TaggedStruct("LinkConnected", { linkToken: Schema.Redacted(Schema.String) }),
      Schema.TaggedStruct("HandoffRedirect", { url: Schema.String }),
      Schema.TaggedStruct("Failed", {
        hosted: Schema.optionalKey(Schema.Boolean),
        message: Schema.String,
        workspaceId: Schema.String,
      }),
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ handoff, linkToken, locale, picked, platform, selection, workspaceId }) =>
        Effect.gen(function* run() {
          const tr = createTranslator(locale);
          const parsedPlatform = normalizeRoutePlatform(platform);

          if (Option.isNone(parsedPlatform)) {
            return {
              _tag: "Failed" as const,
              message: tr.t("ChannelsPage.errors.platformNotSupported"),
              workspaceId,
            };
          }

          if (handoff === true) {
            const handoffUrl = callbackRouteUrl("/api/connect/handoff/accounts");

            if (handoffUrl === null) {
              return {
                _tag: "Failed" as const,
                hosted: true,
                message: tr.t("ConnectLink.errors.authorizationFailed"),
                workspaceId,
              };
            }

            const outcome = yield* Effect.gen(function* submitHandoffChoice() {
              const client = yield* HttpClient.HttpClient;
              const req = HttpClientRequest.post(handoffUrl).pipe(
                HttpClientRequest.bodyJsonUnsafe({
                  picked,
                  platform: parsedPlatform.value,
                  selection,
                }),
              );
              const res = yield* client.execute(req);
              const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

              return { raw, status: res.status };
            }).pipe(
              Effect.scoped,
              Effect.provide(FetchHttpClient.layer),
              Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
              Effect.orElseSucceed(() => ({ raw: null as unknown, status: 500 })),
            );

            if (outcome.status >= 200 && outcome.status < 300) {
              const parsed = decodeHandoffResponse(outcome.raw);

              if (Option.isSome(parsed) && parsed.value.status === "redirect") {
                return { _tag: "HandoffRedirect" as const, url: parsed.value.url };
              }
            }

            return {
              _tag: "Failed" as const,
              hosted: true,
              message: tr.t("ConnectLink.errors.authorizationFailed"),
              workspaceId,
            };
          }

          if (linkToken !== undefined && linkToken !== null) {
            const linkPlatform = decodeLinkPlatform(parsedPlatform.value);

            if (Option.isNone(linkPlatform)) {
              return {
                _tag: "Failed" as const,
                hosted: true,
                message: tr.t("ConnectLink.errors.platformNotSupported"),
                workspaceId,
              };
            }

            const linkOutcome = yield* Effect.gen(function* submitLinkChoice() {
              const client = yield* HttpClient.HttpClient;
              const req = HttpClientRequest.post("/api/connect-links/accounts").pipe(
                HttpClientRequest.setHeader("x-connect-link-token", Redacted.value(linkToken)),
                HttpClientRequest.bodyJsonUnsafe({
                  picked,
                  platform: linkPlatform.value,
                  selection,
                }),
              );
              const res = yield* client.execute(req);
              const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

              return { raw, status: res.status };
            }).pipe(
              Effect.scoped,
              Effect.provide(FetchHttpClient.layer),
              Effect.orElseSucceed(() => ({ raw: null as unknown, status: 500 })),
            );

            yield* forgetLinkEffect;

            if (linkOutcome.status < 200 || linkOutcome.status >= 300) {
              const tag = Option.getOrUndefined(decodeLinkTag(linkOutcome.raw));
              const key =
                tag?._tag === "LinkUnusable"
                  ? "linkCompleted"
                  : tag?.kind !== undefined
                    ? channelErrorOf(tag.kind, tag.reason)
                    : "authorizationFailed";

              return {
                _tag: "Failed" as const,
                hosted: true,
                message: tr.has(`ConnectLink.errors.${key}`)
                  ? tr.t(`ConnectLink.errors.${key}`)
                  : tr.t("ConnectLink.errors.authorizationFailed"),
                workspaceId,
              };
            }

            return { _tag: "LinkConnected" as const, linkToken };
          }

          const outcome = yield* chooseAccounts({
            picked,
            platform: parsedPlatform.value,
            selection,
            workspaceId,
          }).pipe(Effect.result);

          if (outcome._tag === "Failure") {
            const errorKey = channelErrorOf(outcome.failure.kind, outcome.failure.reason);

            return {
              _tag: "Failed" as const,
              message: tr.has(`ChannelsPage.errors.${errorKey}`)
                ? tr.t(`ChannelsPage.errors.${errorKey}`)
                : tr.t("ChannelsPage.errors.unknown"),
              workspaceId,
            };
          }

          yield* forgetConnectionEffect;

          return { _tag: "Connected" as const, workspaceId };
        }).pipe(Effect.provideService(BrowserStorage, storage));
    }),
  );
}

export const AdsCallbackOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("ListingLoaded", {
    accounts: AdListingSchema.fields.accounts,
    selection: Schema.String,
    workspaceId: Schema.String,
  }),
  Schema.TaggedStruct("Failed", {
    message: Schema.String,
    workspaceId: Schema.NullOr(Schema.String),
  }),
]);

/** Completes an ad network OAuth callback using `BrowserStorage` to find the pending workspace. */
export class CompleteAdsCallbackCommand extends Command.Service<CompleteAdsCallbackCommand>()(
  "peal/AdsCallback/Complete",
  {
    args: Schema.Struct({
      code: Schema.NullOr(Schema.String),
      error: Schema.NullOr(Schema.String),
      locale: LocaleSchema,
      network: Schema.String,
      state: Schema.NullOr(Schema.String),
    }),
    success: AdsCallbackOutcomeSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ code, error, locale, network, state }) =>
        Effect.gen(function* run() {
          const tr = createTranslator(locale);
          const parsedNetwork = decodeNetwork(network);

          if (Option.isNone(parsedNetwork)) {
            return {
              _tag: "Failed" as const,
              message: tr.t("Ads.callback.unreadable"),
              workspaceId: null,
            };
          }

          const wsId = yield* pendingAdWorkspaceEffect(parsedNetwork.value);

          if (wsId === null) {
            return {
              _tag: "Failed" as const,
              message: tr.t("Ads.callback.lost"),
              workspaceId: null,
            };
          }

          if (state === null || state === "") {
            return {
              _tag: "Failed" as const,
              message: tr.t("Ads.callback.unreadable"),
              workspaceId: wsId,
            };
          }

          return yield* completeAdSignIn(wsId, parsedNetwork.value, {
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

                return { _tag: "Failed" as const, message: msg, workspaceId: wsId };
              },
              onSuccess: (listing) => ({
                _tag: "ListingLoaded" as const,
                accounts: listing.accounts,
                selection: listing.selection,
                workspaceId: wsId,
              }),
            }),
          );
        }).pipe(Effect.provideService(BrowserStorage, storage));
    }),
  );
}

/** Submits picked ad accounts and clears the pending ad sign-in from `BrowserStorage`. */
export class SubmitAdsChoiceCommand extends Command.Service<SubmitAdsChoiceCommand>()(
  "peal/AdsCallback/SubmitChoice",
  {
    args: Schema.Struct({
      locale: LocaleSchema,
      network: Schema.String,
      picked: Schema.Array(Schema.String),
      selection: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.Union([
      Schema.TaggedStruct("Connected", { workspaceId: Schema.String }),
      Schema.TaggedStruct("Failed", {
        message: Schema.String,
        workspaceId: Schema.String,
      }),
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ locale, network, picked, selection, workspaceId }) =>
        Effect.gen(function* run() {
          const tr = createTranslator(locale);
          const parsedNetwork = decodeNetwork(network);

          if (Option.isNone(parsedNetwork)) {
            return {
              _tag: "Failed" as const,
              message: tr.t("Ads.callback.unreadable"),
              workspaceId,
            };
          }

          const outcome = yield* connectAdAccounts(workspaceId, parsedNetwork.value, {
            picked,
            selection,
          }).pipe(Effect.result);

          if (outcome._tag === "Failure") {
            const err = signInErrorOf(outcome.failure);
            const msg =
              err.key === "signInFailed"
                ? tr.t("Ads.errors.signInFailed", { reason: err.reason })
                : tr.has(`Ads.errors.${err.key}`)
                  ? tr.t(`Ads.errors.${err.key}`)
                  : tr.t("Ads.errors.unknown");

            return { _tag: "Failed" as const, message: msg, workspaceId };
          }

          yield* forgetAdSignInEffect;

          return { _tag: "Connected" as const, workspaceId };
        }).pipe(Effect.provideService(BrowserStorage, storage));
    }),
  );
}

/** Loads the floating Agent panel's open tabs for a `(userId, workspaceId)` pair. */
export class LoadAgentPanelCommand extends Command.Service<LoadAgentPanelCommand>()(
  "peal/Agent/LoadPanelState",
  {
    args: Schema.Struct({
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: PanelStateSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ userId, workspaceId }) =>
        storage.local.get(panelStorageKey({ userId, workspaceId })).pipe(
          Effect.map((stored) => panelStateOf(stored ?? null)),
          Effect.orElseSucceed(() => panelStateOf(null)),
        );
    }),
  );
}

/** Saves the floating Agent panel's open tabs per `(userId, workspaceId)`. */
export class SaveAgentPanelCommand extends Command.Service<SaveAgentPanelCommand>()(
  "peal/Agent/SavePanelState",
  {
    args: Schema.Struct({
      state: PanelStateSchema,
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return ({ state, userId, workspaceId }) =>
        storage.local
          .set(panelStorageKey({ userId, workspaceId }), JSON.stringify(state))
          .pipe(Effect.ignore);
    }),
  );
}

/** Removes an ad network sign-in and disconnects its ad accounts. */
export class RemoveAdSignInCommand extends Command.Service<RemoveAdSignInCommand>()(
  "peal/Ads/RemoveSignIn",
  {
    args: Schema.Struct({
      locale: LocaleSchema,
      signInId: Schema.String,
      workspaceId: Schema.String,
    }),
    success: Schema.Union([
      Schema.TaggedStruct("Removed", { adAccountIds: Schema.Array(Schema.String) }),
      Schema.TaggedStruct("Failed", { message: Schema.String }),
    ]),
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ locale, signInId, workspaceId }) => {
      const tr = createTranslator(locale);

      return removeAdSignIn(workspaceId, signInId).pipe(
        Effect.match({
          onFailure: (refused) => {
            const err = signInErrorOf(refused);
            const msg =
              err.key === "signInFailed"
                ? tr.t("Ads.errors.signInFailed", { reason: err.reason })
                : tr.has(`Ads.errors.${err.key}`)
                  ? tr.t(`Ads.errors.${err.key}`)
                  : tr.t("Ads.errors.unknown");

            return { _tag: "Failed" as const, message: msg };
          },
          onSuccess: ({ adAccountIds }) => ({ _tag: "Removed" as const, adAccountIds }),
        }),
      );
    }),
  );
}

export const BrowserStorageCommandsLayer = Layer.mergeAll(
  LoadAgentPanelCommand.layer,
  SaveAgentPanelCommand.layer,
  LoadAnalyticsWidgetsCommand.layer,
  SaveAnalyticsWidgetsCommand.layer,
  LoadStudioDraftCommand.layer,
  SaveStudioDraftCommand.layer,
  StartAdSignInCommand.layer,
  RemoveAdSignInCommand.layer,
  StartChannelConnectCommand.layer,
  CompletePlatformCallbackCommand.layer,
  RememberConnectLinkCommand.layer,
  SubmitPlatformChoiceCommand.layer,
  CompleteAdsCallbackCommand.layer,
  SubmitAdsChoiceCommand.layer,
);
