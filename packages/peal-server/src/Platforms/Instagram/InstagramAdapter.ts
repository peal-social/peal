import {
  createIGMediaComments,
  createIGUserMedia,
  createIGUserForIGOnlyAPISubscribedApps,
  createIGUserMediaPublish,
  deleteIGMedia,
  getIGMedia,
  getIGUser,
  getShadowIGMediaBuilder,
  listIGMediaComments,
  listIGUserContentPublishingLimit,
  listIGUserMedia,
  updateIGMedia,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Login } from "peal-domain-social-accounts/Platform";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  ChangeCall,
  ExternalPost,
  ExternalPostsPage,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  ReadRefusal,
  RedirectSignIn,
  Renewed,
  ReplyCall,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { unanswered } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { facebookLogin, type Page } from "../Meta/FacebookLogin.ts";
import {
  type As,
  callRefusal,
  commitFailed,
  decoded,
  defaultPolling,
  type Failed,
  getQuery,
  graph,
  graphGet,
  graphVersion,
  IdText,
  instantOf,
  type Listed,
  Made,
  matching,
  type MetaApp,
  type MetaHosts,
  nextCursor,
  Paging,
  pause,
  type Polling,
  postForm,
  readRefusal,
  renewalRefusal,
  refusalOf,
  TokenText,
  reveal,
  versioned,
} from "../Meta/Graph.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// Unified login's answers ("Instagram API with Unified Login"): the system
// user's token, the system user, `debug_token`, the accounts shared.
const UnifiedToken = Schema.Struct({
  access_token: TokenText,
  expires_in: Schema.optional(Schema.Finite),
});
const UnifiedUser = Schema.Struct({ id: IdText });
const DebugToken = Schema.Struct({
  data: Schema.Struct({
    app_id: Schema.optional(Schema.String),
    is_valid: Schema.optional(Schema.Boolean),
    scopes: Schema.String.pipe(Schema.Array, Schema.optional),
  }),
});
const Assigned = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: IdText,
      username: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      profile_picture_url: Schema.optional(Schema.String),
    }),
  ),
  paging: Paging,
});

// Instagram professional accounts, by either of the old server's two ways
// in: Instagram Login (Business Login for Instagram, the Instagram app's
// own token on `graph.instagram.com`, 60 days, renewed with itself), or
// Facebook Login through the Page the account is linked to (the Page's
// lasting token on `graph.facebook.com`, with the main app's proof). The
// way in is kept with the token set as the account's server
// (`instagramLogin`, `facebookLogin`), so every call knows its host, its
// token and its proof. From Instagram's "Content Publishing" page and the
// IG User Media reference (old server's `instagram-client.ts`, on this
// contract): a container per post (an image, a reel, a story, or a
// carousel whose items are made first), processed by Meta, then
// published. Every step before the publish may be made again; the
// publish is noted first (`CallNotes`, the container's id), and a
// container is published once at most: so a lost answer reads the
// container's status, live when `PUBLISHED`, published again when only
// `FINISHED`, and unknown otherwise.

/** Instagram Login's way in, and Facebook Login's through a Page. */
export type Way = "instagramLogin" | "facebookLogin";

/** What Instagram Login asks for: reading the account and publishing for it, and its insights. */
export const instagramLoginScopes = [
  "instagram_business_basic",
  "instagram_business_content_publish",
] as const;
export const instagramLoginInsightsScope = "instagram_business_manage_insights";
export const instagramLoginCommentScope = "instagram_business_manage_comments";
export const instagramLoginMessageScope = "instagram_business_manage_messages";

/** What Facebook Login asks for, for an Instagram account through its Page. */
export const instagramPageScopes = [
  "instagram_basic",
  "instagram_content_publish",
  "pages_show_list",
  "pages_read_engagement",
] as const;
export const instagramPageInsightsScope = "instagram_manage_insights";
export const instagramPageCommentScope = "instagram_manage_comments";
export const instagramPageMessageScopes = [
  "instagram_manage_messages",
  "pages_manage_metadata",
  "pages_messaging",
] as const;

/** What the adapter needs to know of the server it runs in. */
export interface InstagramSettings {
  /** The Instagram app, for Instagram Login; none where the server connects through Facebook Login only. */
  readonly instagramApp: MetaApp | null;
  /** Meta's main app, for Facebook Login; none where the server connects through Instagram Login only. */
  readonly metaApp: MetaApp | null;
  readonly hosts: MetaHosts;
  /** Whether the server reads Instagram's comments, and its messages: their permissions are asked then. */
  readonly comments: boolean;
  readonly messages: boolean;
  readonly polling?: Polling;
  /** The main app's Facebook Login for Business configuration for Instagram (`META_INSTAGRAM_CONFIG_ID`): unified login; none leaves it out. */
  readonly configId?: string | null;
}

/** What unified login's configuration must grant for publishing: reading the account and publishing for it. */
export const instagramUnifiedRequiredScopes = [
  "instagram_basic",
  "instagram_content_publish",
] as const;

// Instagram takes JPEG images, and MP4 or QuickTime videos.
const formats: ReadonlySet<string> = new Set(["image/jpeg", "video/mp4", "video/quicktime"]);

const graduations = { manual: "MANUAL", performance: "SS_PERFORMANCE" } as const;

const Quota = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      quota_usage: Schema.optional(Schema.Finite),
      config: Schema.optional(Schema.Struct({ quota_total: Schema.optional(Schema.Finite) })),
    }),
  ),
});
const ContainerStatus = Schema.Struct({
  status_code: Schema.Literals(["ERROR", "EXPIRED", "FINISHED", "IN_PROGRESS", "PUBLISHED"]),
  status: Schema.optional(Schema.String),
});
const MediaList = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      caption: Schema.optional(Schema.String),
      permalink: Schema.optional(Schema.String),
      timestamp: Schema.optional(Schema.String),
    }),
  ),
});
const Permalink = Schema.Struct({ permalink: Schema.optional(Schema.String) });
const Comments = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      text: Schema.optional(Schema.String),
      timestamp: Schema.optional(Schema.String),
      from: Schema.optional(Schema.Struct({ id: Schema.String })),
    }),
  ),
});
const ShortLived = Schema.Union([
  Schema.Struct({
    access_token: TokenText,
    user_id: Schema.optional(IdText),
    permissions: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  }),
  Schema.Struct({
    data: Schema.NonEmptyArray(
      Schema.Struct({
        access_token: TokenText,
        user_id: Schema.optional(IdText),
        permissions: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
      }),
    ),
  }),
]);
const LongLived = Schema.Struct({
  access_token: TokenText,
  expires_in: Schema.optional(Schema.Finite),
});
const Profile = Schema.Struct({
  id: IdText,
  user_id: Schema.optional(IdText),
  username: Schema.String,
  name: Schema.optional(Schema.String),
  profile_picture_url: Schema.optional(Schema.String),
});

/** What a call notes before its publish: the container that publishes. */
const Note = Schema.fromJsonString(
  Schema.Struct({ step: Schema.Literal("publish"), containerId: Schema.String }),
);

const idText = (id: string | number) => String(id);

// An error's status reads "Error: … error code 2207026": the code is kept.
const errorCodeOf = (status: string | undefined) => {
  const code = /\b(\d{4,9})\b/u.exec(status ?? "")?.[1];
  return code === undefined ? "processingFailed" : `ig${code}`;
};

const permissionsOf = (
  value: string | ReadonlyArray<string> | undefined,
): ReadonlyArray<string> => {
  if (value === undefined) return [];
  if (Predicate.isString(value)) {
    return value
      .split(",")
      .map((each) => each.trim())
      .filter((each) => each !== "");
  }
  return value;
};

/** A long-lived Instagram Login token: renewed with itself a week before its sixty days run out. */
const lifetimeOf = (expiresIn: number | undefined, now: DateTime.Utc) => {
  const lasts =
    expiresIn === undefined || expiresIn <= 0 ? Duration.days(60) : Duration.seconds(expiresIn);
  const expiresAt = DateTime.addDuration(now, lasts);
  return {
    _tag: "Renewable" as const,
    expiresAt,
    renewAt: DateTime.subtractDuration(expiresAt, Duration.days(7)),
  };
};

/** A sign-in step's failure. */
const signInFailed = (failed: Failed): SignInRefused | Unavailable => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return SignInRefused.make({ reason: "failed" });
  const refusal = refusalOf(failed);
  return refusal._tag === "rateLimited" || refusal._tag === "unavailable"
    ? Unavailable.make({ code: null })
    : SignInRefused.make({ reason: "failed" });
};

export const instagramAdapter = (settings: InstagramSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const polling = settings.polling ?? defaultPolling;
    const { hosts } = settings;

    const wayOf = (secret: Secret): Way =>
      secret.account?.server === "instagramLogin" ? "instagramLogin" : "facebookLogin";
    const asAccount = (secret: Secret): As =>
      wayOf(secret) === "instagramLogin"
        ? { token: secret.accessToken, origin: hosts.instagramGraph, proofOf: null }
        : { token: secret.accessToken, origin: hosts.facebookGraph, proofOf: settings.metaApp };
    const accountOf = (secret: Secret) =>
      secret.account === undefined
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(secret.account.id);

    const call = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, MetaBusinessOpContext>,
      timeout?: Duration.Input,
    ) =>
      effect.pipe(
        graph(asAccount(secret), timeout === undefined ? {} : { timeout }),
        Effect.provideService(PlatformHttp, http),
      );

    // --- Signing in --------------------------------------------------------

    const instagramLogin = (app: MetaApp): RedirectSignIn => {
      const asked = [
        ...instagramLoginScopes,
        instagramLoginInsightsScope,
        ...(settings.comments ? [instagramLoginCommentScope] : []),
        ...(settings.messages ? [instagramLoginMessageScope] : []),
      ];
      return {
        _tag: "Redirect",
        start: ({ state, redirectUri }) =>
          Effect.sync(() => {
            const url = new URL("/oauth/authorize", hosts.instagramAuthorize);
            url.search = new URLSearchParams({
              client_id: app.appId,
              // The member picks the account to connect, not whichever one the browser holds.
              force_reauth: "true",
              redirect_uri: redirectUri,
              response_type: "code",
              scope: asked.join(","),
              state,
            }).toString();
            // What was asked, for an answer that lists no permission.
            return { url: url.href, kept: asked.join(","), server: "instagramLogin" };
          }),
        complete: ({ code, redirectUri, kept }) =>
          Effect.gen(function* () {
            const answered = yield* postForm(
              new URL("/oauth/access_token", hosts.instagramApi),
              {
                client_id: app.appId,
                client_secret: Redacted.value(app.appSecret),
                // The code comes back with `#_` after it, which is not the code's.
                code: code.replace(/#_$/u, ""),
                grant_type: "authorization_code",
                redirect_uri: redirectUri,
              },
              ShortLived,
            );
            const grant = "data" in answered ? answered.data[0] : answered;
            const listed = permissionsOf(grant.permissions);
            const granted =
              listed.length === 0 ? kept.split(",").filter((each) => each !== "") : listed;
            if (!instagramLoginScopes.every((scope) => granted.includes(scope)))
              return yield* SignInRefused.make({ reason: "denied" });
            const long = yield* getQuery(
              new URL("/access_token", hosts.instagramGraph),
              {
                grant_type: "ig_exchange_token",
                client_secret: Redacted.value(app.appSecret),
                access_token: reveal(grant.access_token),
              },
              LongLived,
            );
            const token = reveal(long.access_token);
            const profile = yield* getIGUser({
              ig_user_id: "me",
              fields: ["id", "user_id", "username", "name", "profile_picture_url"],
            }).pipe(
              graph({ token, origin: hosts.instagramGraph, proofOf: null }),
              Effect.flatMap(decoded(Profile)),
            );
            if (settings.messages) {
              // Best effort: Meta signs an event when a message comes (Instagram Login's webhooks, `POST /me/subscribed_apps`).
              yield* createIGUserForIGOnlyAPISubscribedApps({
                ig_user_for_ig_only_api_id: "me",
                subscribed_fields: ["messages"],
              }).pipe(graph({ token, origin: hosts.instagramGraph, proofOf: null }), Effect.ignore);
            }
            // `user_id` is the professional account's id the other APIs name it by; `id` the app-scoped user's.
            const accountId = idText(profile.user_id ?? profile.id);
            const now = yield* DateTime.now;
            const reached: Reached = {
              platformAccountId: accountId,
              handle: `@${profile.username}`,
              displayName:
                profile.name === undefined || profile.name.trim() === "" ? null : profile.name,
              avatarUrl: profile.profile_picture_url ?? null,
              // `grant`: the app-scoped user Meta's deauthorize and data deletion callbacks name, kept sealed with the set.
              secret: {
                accessToken: token,
                refreshToken: null,
                account: { id: accountId, server: "instagramLogin" },
                grant: idText(profile.id),
              },
              lifetime: lifetimeOf(long.expires_in, now),
              scopes: granted,
            };

            return [reached];
          }).pipe(
            Effect.mapError((failure) =>
              failure._tag === "SignInRefused" ? failure : signInFailed(failure),
            ),
            Effect.provideService(PlatformHttp, http),
          ),
      };
    };

    const throughPage = (app: MetaApp) =>
      facebookLogin(http, app, hosts, {
        scopes: instagramPageScopes,
        optionalScopes: [
          instagramPageInsightsScope,
          ...(settings.comments ? [instagramPageCommentScope] : []),
          ...(settings.messages ? instagramPageMessageScopes : []),
        ],
        server: "facebookLogin",
        // The Page's subscription carries the Instagram account linked to it.
        subscribedFields: settings.messages ? ["messages", "message_echoes"] : [],
        accountsOf: (page: Page) => {
          const linked = page.instagram_business_account;
          return linked === undefined
            ? []
            : [
                {
                  platformAccountId: linked.id,
                  handle: `@${linked.username}`,
                  displayName:
                    linked.name === undefined || linked.name.trim() === "" ? null : linked.name,
                  avatarUrl: linked.profile_picture_url ?? null,
                },
              ];
        },
      });

    /**
     * Unified login (Meta's "Instagram API with Unified Login"): Facebook
     * Login for Business on the main app, opened with the operator's
     * configuration (`config_id`), which holds the permissions and the
     * assets, so no `scope` is sent. The member signs in with Instagram or
     * Facebook and picks a business portfolio and the accounts to share; no
     * Page is needed. The code buys the portfolio's system user token, set
     * in the configuration to never expire, which serves every account
     * shared (`/me/assigned_instagram_accounts`, whose `id` is Instagram
     * Login's `user_id`); `debug_token`, read with the app's own token,
     * says it is valid, for this app, and what it holds: one without
     * reading and publishing is refused. Its calls go to the Graph API with
     * the main app's proof; it is never renewed, only connected again.
     */
    const unifiedLogin = (app: MetaApp, configId: string): RedirectSignIn => ({
      _tag: "Redirect",
      start: ({ state, redirectUri }) =>
        Effect.sync(() => {
          const url = versioned(hosts.facebookDialog, graphVersion, "/dialog/oauth");
          url.search = new URLSearchParams({
            client_id: app.appId,
            config_id: configId,
            override_default_response_type: "true",
            // Shows the Instagram and the Facebook sign-in alike.
            prompt: "login",
            redirect_uri: redirectUri,
            response_type: "code",
            state,
          }).toString();
          return { url: url.href, kept: "", server: "unifiedLogin" };
        }),
      complete: ({ code, redirectUri }) =>
        Effect.gen(function* () {
          const issued = yield* getQuery(
            versioned(hosts.facebookGraph, graphVersion, "/oauth/access_token"),
            {
              code,
              redirect_uri: redirectUri,
              client_id: app.appId,
              client_secret: Redacted.value(app.appSecret),
            },
            UnifiedToken,
          );
          const token = reveal(issued.access_token);
          const asSystemUser: As = { token, origin: hosts.facebookGraph, proofOf: app };
          const systemUser = yield* graphGet(asSystemUser, "/me", { fields: "id" }, UnifiedUser);
          // The app's own token, which `debug_token` is read with, with its proof.
          const debugged = yield* graphGet(
            {
              token: `${app.appId}|${Redacted.value(app.appSecret)}`,
              origin: hosts.facebookGraph,
              proofOf: app,
            },
            "/debug_token",
            { input_token: token },
            DebugToken,
          );
          if (debugged.data.is_valid !== true || debugged.data.app_id !== app.appId)
            return yield* SignInRefused.make({ reason: "failed" });
          const granted = debugged.data.scopes ?? [];
          if (!instagramUnifiedRequiredScopes.every((scope) => granted.includes(scope)))
            return yield* SignInRefused.make({ reason: "denied" });
          const now = yield* DateTime.now;
          const lifetime: Reached["lifetime"] =
            issued.expires_in === undefined || issued.expires_in <= 0
              ? { _tag: "Lasting" }
              : {
                  _tag: "Expiring",
                  issuedAt: now,
                  expiresAt: DateTime.addDuration(now, Duration.seconds(issued.expires_in)),
                };
          const reached: Array<Reached> = [];
          let after: string | null = null;
          for (let round = 0; round < 10; round += 1) {
            const listed = yield* graphGet(
              asSystemUser,
              "/me/assigned_instagram_accounts",
              {
                fields: "id,username,name,profile_picture_url",
                limit: "100",
                ...(after === null ? {} : { after }),
              },
              Assigned,
            );
            for (const account of listed.data) {
              const username = account.username?.trim() ?? "";
              // No handle to show it by: left out.
              if (
                username === "" ||
                reached.some((each) => each.platformAccountId === idText(account.id))
              )
                continue;
              const accountId = idText(account.id);
              reached.push({
                platformAccountId: accountId,
                handle: `@${username}`,
                displayName:
                  account.name === undefined || account.name.trim() === "" ? null : account.name,
                avatarUrl: account.profile_picture_url ?? null,
                // `grant`: the system user, the app-scoped id Meta's callbacks name for this sign-in.
                secret: {
                  accessToken: token,
                  refreshToken: null,
                  account: { id: accountId, server: "unifiedLogin" },
                  grant: idText(systemUser.id),
                },
                lifetime,
                scopes: granted,
              });
            }
            after = nextCursor(listed.paging);
            if (after === null) break;
          }

          return reached;
        }).pipe(
          Effect.mapError((failure) =>
            failure._tag === "SignInRefused" ? failure : signInFailed(failure),
          ),
          Effect.provideService(PlatformHttp, http),
        ),
    });

    const ways: Partial<Record<Login, RedirectSignIn>> = {
      ...(settings.instagramApp === null
        ? {}
        : { instagramLogin: instagramLogin(settings.instagramApp) }),
      ...(settings.metaApp === null ? {} : { facebookLogin: throughPage(settings.metaApp) }),
      ...(settings.metaApp === null || settings.configId === undefined || settings.configId === null
        ? {}
        : { unifiedLogin: unifiedLogin(settings.metaApp, settings.configId) }),
    };
    // The ways in offered, in the order the docs give: unified login first, then Instagram Login, which need no Page.
    const logins = (["unifiedLogin", "instagramLogin", "facebookLogin"] as const).filter(
      (login) => ways[login] !== undefined,
    );
    // The member's choice (`login`), which the connect flow checked against `logins`; else the first offered.
    const chosenWay = (login: Login | null | undefined): RedirectSignIn | undefined =>
      ways[login ?? logins[0] ?? "instagramLogin"];

    const signIn: RedirectSignIn = {
      _tag: "Redirect",
      start: (request) => {
        const way = chosenWay(request.login);
        return way === undefined
          ? Effect.fail(SignInRefused.make({ reason: "failed" }))
          : way.start(request);
      },
      complete: (request) => {
        const way = chosenWay(request.login);
        return way === undefined
          ? Effect.fail(SignInRefused.make({ reason: "failed" }))
          : way.complete(request);
      },
    };

    /** Renews an Instagram Login token with itself; a Page's token is never renewed, only connected again. */
    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        if (wayOf(grant.secret) !== "instagramLogin") return yield* TokenRefused.make();
        const renewed = yield* getQuery(
          new URL("/refresh_access_token", hosts.instagramGraph),
          { grant_type: "ig_refresh_token", access_token: grant.secret.accessToken },
          LongLived,
        ).pipe(Effect.provideService(PlatformHttp, http), Effect.mapError(renewalRefusal));
        const now = yield* DateTime.now;
        const answer: Renewed = {
          secret: { ...grant.secret, accessToken: reveal(renewed.access_token) },
          lifetime: lifetimeOf(renewed.expires_in, now),
          scopes: grant.secret.scopes ?? [],
        };

        return answer;
      });

    // --- Publishing --------------------------------------------------------

    const optionsOf = (publishCall: PublishCall) =>
      publishCall.options?.platform === "instagram" ? publishCall.options : undefined;

    const fileOf = (publishCall: PublishCall, assetId: PublishCall["media"][number]["assetId"]) =>
      Effect.gen(function* () {
        const file = yield* files.deliver({ workspaceId: publishCall.workspaceId, assetId });
        if (!formats.has(file.contentType))
          return yield* MediaRefused.make({ code: "unsupportedType" });

        return file;
      });

    /** Room in the account's publishing quota over the moving day; a quota Meta will not tell is not one to stop for. */
    const quotaCheck = (secret: Secret, accountId: string) =>
      call(
        secret,
        listIGUserContentPublishingLimit({
          ig_user_id: accountId,
          fields: ["quota_usage", "config"],
        }),
      ).pipe(
        Effect.flatMap(decoded(Quota)),
        Effect.matchEffect({
          onFailure: (failed) => {
            const refusal = readRefusal(failed);
            return refusal._tag === "TokenRefused" ? Effect.fail(refusal) : Effect.void;
          },
          onSuccess: ({ data }) => {
            const usage = data[0];
            const total = usage?.config?.quota_total;
            return usage?.quota_usage !== undefined &&
              total !== undefined &&
              usage.quota_usage >= total
              ? Effect.fail(RateLimited.make({ code: "publishingLimit", retryAfterMillis: null }))
              : Effect.void;
          },
        }),
      );

    const container = (
      secret: Secret,
      accountId: string,
      params: Omit<Parameters<typeof createIGUserMedia>[0], "ig_user_id">,
    ) =>
      call(
        secret,
        createIGUserMedia({ ig_user_id: accountId, ...params }),
        Duration.minutes(2),
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.mapBoth({
          onFailure: (failed) => callRefusal(failed, "media"),
          onSuccess: ({ id }) => idText(id),
        }),
      );

    const statusOf = (secret: Secret, containerId: string) =>
      call(
        secret,
        getShadowIGMediaBuilder({
          shadow_ig_media_builder_id: containerId,
          fields: ["status_code", "status"],
        }),
      ).pipe(Effect.flatMap(decoded(ContainerStatus)));

    /** Waits until Meta has processed the containers: an error refuses the media, an expired one lets a later call make new ones. */
    const processed = (secret: Secret, containerIds: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        for (let round = 0; round < polling.times; round += 1) {
          const statuses = yield* Effect.forEach(
            containerIds,
            (id) => statusOf(secret, id).pipe(Effect.mapError(readRefusal)),
            { concurrency: 1 },
          );
          const failed = statuses.find((each) => each.status_code === "ERROR");
          if (failed !== undefined)
            return yield* MediaRefused.make({ code: errorCodeOf(failed.status) });
          if (statuses.some((each) => each.status_code === "EXPIRED"))
            return yield* Unavailable.make({ code: "containerExpired" });
          if (
            statuses.every(
              (each) => each.status_code === "FINISHED" || each.status_code === "PUBLISHED",
            )
          )
            return;
          yield* pause(polling);
        }
        // Nothing was published: a later call makes new containers.
        return yield* Unavailable.make({ code: "processingTimeout" });
      });

    /** The containers of a post, processed, and the one that publishes. */
    const prepared = (publishCall: PublishCall, accountId: string) =>
      Effect.gen(function* () {
        const secret = publishCall.grant.secret;
        const options = optionsOf(publishCall);
        const caption = publishCall.text.trim() === "" ? {} : { caption: publishCall.text };
        const collaborators =
          options?.collaborators !== undefined && options.collaborators.length > 0
            ? { collaborators: [...options.collaborators] }
            : {};
        const [first, ...others] = publishCall.media;
        if (first === undefined) return yield* ContentRefused.make({ code: "mediaRequired" });
        if (options?.format === "story") {
          if (others.length > 0) return yield* ContentRefused.make({ code: "tooManyMedia" });
          const file = yield* fileOf(publishCall, first.assetId);
          const id = yield* container(
            secret,
            accountId,
            file.kind === "video"
              ? { media_type: "STORIES", video_url: file.download.url }
              : { media_type: "STORIES", image_url: file.download.url },
          );
          yield* processed(secret, [id]);
          return id;
        }
        if (others.length === 0) {
          const file = yield* fileOf(publishCall, first.assetId);
          if (file.kind === "image") {
            const id = yield* container(secret, accountId, {
              image_url: file.download.url,
              ...(first.altText.trim() === "" ? {} : { alt_text: first.altText }),
              ...caption,
              ...collaborators,
            });
            yield* processed(secret, [id]);
            return id;
          }
          const cover =
            options?.coverMediaId === undefined
              ? undefined
              : (yield* fileOf(publishCall, options.coverMediaId)).download.url;
          const coverField = cover !== undefined ? { cover_url: cover } : {};
          const thumbField =
            cover === undefined && options?.thumbOffsetMs !== undefined
              ? { thumb_offset: String(options.thumbOffsetMs) }
              : {};
          const id = yield* container(secret, accountId, {
            media_type: "REELS",
            video_url: file.download.url,
            ...caption,
            ...collaborators,
            ...(options?.shareToFeed === undefined ? {} : { share_to_feed: options.shareToFeed }),
            ...coverField,
            ...thumbField,
            ...(options?.audioName === undefined ? {} : { audio_name: options.audioName }),
            ...(options?.trialReel === undefined
              ? {}
              : { trial_params: { graduation_strategy: graduations[options.trialReel] } }),
          });
          yield* processed(secret, [id]);
          return id;
        }
        // A carousel: each item first, in the post's order, then its own container.
        const items: Array<string> = [];
        for (const attached of publishCall.media) {
          const file = yield* fileOf(publishCall, attached.assetId);
          const itemId = yield* container(
            secret,
            accountId,
            file.kind === "image"
              ? {
                  image_url: file.download.url,
                  is_carousel_item: true,
                  ...(attached.altText.trim() === "" ? {} : { alt_text: attached.altText }),
                }
              : { media_type: "VIDEO", video_url: file.download.url, is_carousel_item: true },
          );
          items.push(itemId);
        }
        yield* processed(secret, items);
        const id = yield* container(secret, accountId, {
          media_type: "CAROUSEL",
          children: items,
          ...caption,
          ...collaborators,
        });
        yield* processed(secret, [id]);

        return id;
      });

    const isStory = (publishCall: PublishCall) => optionsOf(publishCall)?.format === "story";

    /** The account's latest posts, by caption: what finds a post whose publish answer was lost. */
    const lookUp = (publishCall: PublishCall, accountId: string) =>
      call(
        publishCall.grant.secret,
        listIGUserMedia({
          ig_user_id: accountId,
          fields: ["id", "caption", "permalink", "timestamp"],
          limit: 25,
        }),
      ).pipe(
        Effect.flatMap(decoded(MediaList)),
        Effect.map(({ data }) =>
          matching(
            publishCall.text,
            DateTime.toEpochMillis(publishCall.startedAt),
            data.map((each): Listed => ({
              id: each.id,
              text: each.caption ?? "",
              at: instantOf(each.timestamp),
              permalink: each.permalink ?? null,
            })),
          ),
        ),
        Effect.orElseSucceed(() => null),
      );

    const liveWithPermalink = (publishCall: PublishCall, mediaId: string) =>
      isStory(publishCall)
        ? Effect.succeed<Outcome>({ _tag: "Live", platformPostId: mediaId, permalink: null })
        : call(
            publishCall.grant.secret,
            getIGMedia({ ig_media_id: mediaId, fields: ["permalink"] }),
          ).pipe(
            Effect.flatMap(decoded(Permalink)),
            Effect.map(({ permalink }): Outcome => ({
              _tag: "Live",
              platformPostId: mediaId,
              permalink: permalink ?? null,
            })),
            Effect.orElseSucceed((): Outcome => ({
              _tag: "Live",
              platformPostId: mediaId,
              permalink: null,
            })),
          );

    /** The publish of a container, sent once per call of this function. */
    const publishContainer = (publishCall: PublishCall, accountId: string, containerId: string) =>
      call(
        publishCall.grant.secret,
        createIGUserMediaPublish({ ig_user_id: accountId, creation_id: containerId }),
      ).pipe(
        Effect.flatMap(decoded(Made)),
        Effect.matchEffect({
          onFailure: commitFailed,
          onSuccess: ({ id }) => liveWithPermalink(publishCall, idText(id)),
        }),
      );

    /**
     * What a container whose publish may have gone says: published, the
     * post is found among the account's latest by its caption, else it is
     * unknown (a story, which no listing tells, always is); only finished, it
     * was never published, and publishing it again posts it once at most;
     * anything else is not known.
     */
    const settle = (
      publishCall: PublishCall,
      accountId: string,
      containerId: string,
      again: boolean,
    ) =>
      Effect.gen(function* () {
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        const status = yield* statusOf(publishCall.grant.secret, containerId).pipe(Effect.option);
        if (status._tag === "None") return unknown;
        if (status.value.status_code === "PUBLISHED") {
          // No listing finds a story, and a container's id is no post's: a person confirms it.
          if (isStory(publishCall)) return unknown;
          // Published, but only a post the lookup found is named: a container's id is no post's.
          const found = yield* lookUp(publishCall, accountId);
          return found === null
            ? unknown
            : ({
                _tag: "Live",
                platformPostId: found.id,
                permalink: found.permalink,
              } satisfies Outcome);
        }
        if (status.value.status_code === "FINISHED" && again)
          return yield* publishContainer(publishCall, accountId, containerId);

        return unknown;
      });

    const publish = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const accountId = yield* accountOf(publishCall.grant.secret);
        yield* quotaCheck(publishCall.grant.secret, accountId);
        const containerId = yield* prepared(publishCall, accountId);
        const encodedNote = yield* Schema.encodeEffect(Note)({
          step: "publish",
          containerId,
        }).pipe(Effect.orDie);
        yield* notes.note(publishCall.idempotencyKey, encodedNote);
        const outcome = yield* publishContainer(publishCall, accountId, containerId);

        // No answer: the container says whether it went, and is published again only when it did not.
        return outcome._tag === "Unknown" && outcome.reason === "noResponse"
          ? yield* settle(publishCall, accountId, containerId, true)
          : outcome;
      });

    const resume = (publishCall: PublishCall) =>
      Effect.gen(function* () {
        const accountId = yield* accountOf(publishCall.grant.secret);
        const kept = yield* notes.read(publishCall.idempotencyKey);
        // No note: the publish never left, and the post is made anew.
        if (Option.isNone(kept)) return yield* publish(publishCall);
        const note = Schema.decodeOption(Note)(kept.value);
        if (Option.isNone(note)) return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        return yield* settle(publishCall, accountId, note.value.containerId, true);
      });

    const remove = (changeCall: ChangeCall) =>
      call(changeCall.grant.secret, deleteIGMedia({ ig_media_id: changeCall.platformPostId })).pipe(
        Effect.as({ alreadyGone: false }),
        Effect.catch((failed) => {
          if (failed._tag === "Answered" && refusalOf(failed)._tag === "gone") {
            return Effect.succeed({ alreadyGone: true });
          }
          if (failed._tag === "NoAnswer" && failed.noAnswer.sent === "lost") {
            return Effect.die(failed.noAnswer);
          }
          return Effect.fail(callRefusal(failed));
        }),
      );

    const setCommentsEnabled = (changeCall: ChangeCall & { readonly enabled: boolean }) =>
      call(
        changeCall.grant.secret,
        updateIGMedia({
          ig_media_id: changeCall.platformPostId,
          comment_enabled: changeCall.enabled,
        }),
      ).pipe(
        Effect.asVoid,
        Effect.catch((failed) =>
          failed._tag === "NoAnswer" && failed.noAnswer.sent === "lost"
            ? Effect.die(failed.noAnswer)
            : Effect.fail(callRefusal(failed)),
        ),
      );

    const reply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        if (replyCall.kind === "repost")
          return yield* ContentRefused.make({ code: "repostNotSupported" });
        yield* notes.note(replyCall.idempotencyKey, "comment");
        return yield* call(
          replyCall.grant.secret,
          createIGMediaComments({
            ig_media_id: replyCall.platformPostId,
            message: replyCall.text ?? "",
          }),
        ).pipe(
          Effect.flatMap(decoded(Made)),
          Effect.matchEffect({
            onFailure: commitFailed,
            onSuccess: ({ id }) =>
              Effect.succeed<Outcome>({
                _tag: "Live",
                platformPostId: idText(id),
                permalink: null,
              }),
          }),
        );
      });

    /** The account's own comment under its post, by its text since the call began: never sent blindly. */
    const findReply = (replyCall: ReplyCall) =>
      Effect.gen(function* () {
        if (replyCall.kind === "repost")
          return yield* ContentRefused.make({ code: "repostNotSupported" });
        const kept = yield* notes.read(replyCall.idempotencyKey);
        if (Option.isNone(kept)) return yield* reply(replyCall);
        const accountId = yield* accountOf(replyCall.grant.secret);
        return yield* call(
          replyCall.grant.secret,
          listIGMediaComments({
            ig_media_id: replyCall.platformPostId,
            fields: ["id", "text", "timestamp", "from"],
            limit: 50,
          }),
        ).pipe(
          Effect.flatMap(decoded(Comments)),
          Effect.map(({ data }): Outcome => {
            const own = data
              .filter((each) => each.from?.id === accountId)
              .map((each): Listed => ({
                id: each.id,
                text: each.text ?? "",
                at: instantOf(each.timestamp),
                permalink: null,
              }));
            const found = matching(
              replyCall.text ?? "",
              DateTime.toEpochMillis(replyCall.startedAt),
              own,
            );
            return found === null
              ? { _tag: "Unknown", reason: "noResponse" }
              : { _tag: "Live", platformPostId: found.id, permalink: null };
          }),
          Effect.orElseSucceed((): Outcome => ({ _tag: "Unknown", reason: "noResponse" })),
        );
      });

    const ExternalMediaPage = Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          caption: Schema.optional(Schema.String),
          media_type: Schema.optional(Schema.String),
          permalink: Schema.optional(Schema.String),
          timestamp: Schema.optional(Schema.String),
          like_count: Schema.optional(Schema.Int),
          comments_count: Schema.optional(Schema.Int),
        }),
      ),
      paging: Schema.optional(
        Schema.Struct({
          cursors: Schema.optional(Schema.Struct({ after: Schema.optional(Schema.String) })),
          next: Schema.optional(Schema.String),
        }),
      ),
    });

    const listPosts = (
      grant: Grant,
      query: { readonly limit: number; readonly cursor: string | null },
    ): Effect.Effect<ExternalPostsPage, ReadRefusal> =>
      Effect.gen(function* () {
        const accountId = yield* accountOf(grant.secret);
        const listed = yield* call(
          grant.secret,
          listIGUserMedia({
            ig_user_id: accountId,
            fields: [
              "id",
              "caption",
              "media_type",
              "permalink",
              "timestamp",
              "like_count",
              "comments_count",
            ],
            limit: Math.min(Math.max(query.limit, 1), 100),
            ...(query.cursor === null ? {} : { after: query.cursor }),
          }),
        ).pipe(Effect.flatMap(decoded(ExternalMediaPage)), Effect.mapError(readRefusal));

        const mediaTypeOf = (mediaType: string | undefined): ExternalPost["mediaType"] => {
          if (mediaType === "CAROUSEL_ALBUM") return "carousel";
          if (mediaType === "VIDEO") return "video";
          if (mediaType === "IMAGE") return "image";
          return "unknown";
        };
        const items: ReadonlyArray<ExternalPost> = listed.data.map((media) => ({
          platformPostId: media.id,
          permalink: media.permalink ?? null,
          text: media.caption ?? "",
          publishedAt:
            media.timestamp === undefined ? null : Option.getOrNull(DateTime.make(media.timestamp)),
          mediaType: mediaTypeOf(media.media_type),
          likes: media.like_count ?? null,
          comments: media.comments_count ?? null,
          shares: null,
        }));
        return {
          items,
          nextCursor:
            listed.paging?.next === undefined ? null : (listed.paging.cursors?.after ?? null),
        };
      });

    const adapter: PlatformAdapter = {
      platform: "instagram",
      capabilities: { server: false, threads: false, maxMedia: 10, lookUp: true, logins },
      signIn,
      renew,
      publish: (publishCall) =>
        publish(publishCall).pipe(Effect.provideService(PlatformHttp, http)),
      resume: (publishCall) => resume(publishCall).pipe(Effect.provideService(PlatformHttp, http)),
      remove,
      setCommentsEnabled,
      reply,
      findReply,
      listPosts,
    };
    return adapter;
  });
