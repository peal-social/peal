import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ConnectConflict, ConnectFailed, ConnectRateLimited } from "peal-contract/ConnectGroup";
import {
  Forbidden,
  InvalidRequest,
  PlatformNotSupported,
  SocialAccountNotFound,
} from "peal-contract/Errors";
import { PlatformUnreachable } from "peal-contract/LookupsGroup";
import { OAuthAppNotFound } from "peal-contract/OAuthAppsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { allowsReturnTo } from "peal-domain-social-accounts/ConnectLink/Rules";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { connectSocialAccounts, readSocialAccounts } from "peal-domain-social-accounts/Permissions";
import { Login, Platform } from "peal-domain-social-accounts/Platform";
import { makesPosts, type AnyAdapter } from "../Platforms/Adapter.ts";
import { ConnectFlow, type Ended } from "../Platforms/Connect/ConnectFlow.ts";
import { OAuthAppsStore } from "../Platforms/Connect/OAuthAppsStore.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";
import { answer, atSurface, callerOf } from "./Domain.ts";
import { validateRedirectUrl } from "./OAuthAppsGroupLive.ts";

const outcomeOf = (ended: Ended) =>
  ended._tag === "Connected"
    ? {
        status: "connected" as const,
        socialAccountIds: [...ended.socialAccountIds],
        accounts: ended.accounts.map((account) => ({
          socialAccountId: account.socialAccountId,
          handle: account.handle,
          displayName: account.displayName,
        })),
      }
    : {
        status: "choose" as const,
        selection: ended.selection,
        expiresAt: ended.expiresAt,
        options: ended.options.map((option) => ({
          platformAccountId: option.platformAccountId,
          handle: option.handle,
          displayName: option.displayName,
        })),
      };

const platformInfoOf = (platform: Platform, adapter: AnyAdapter) => ({
  platform,
  signIn: adapter.signIn._tag === "Redirect" ? ("oauth" as const) : ("secret" as const),
  serverRequired: adapter.capabilities.server,
  logins: [...(adapter.capabilities.logins ?? [])],
  capabilities: {
    posts: makesPosts(adapter),
    threads: adapter.capabilities.threads,
    maxMedia: adapter.capabilities.maxMedia,
    unpublish: adapter.remove !== undefined,
    edit: adapter.edit !== undefined,
    pin: adapter.pin !== undefined,
    commentsEnabled: adapter.setCommentsEnabled !== undefined,
    updateMetadata: adapter.updateMetadata !== undefined,
    listPosts: adapter.listPosts !== undefined,
  },
});

const mapConnectFailure = (platform: string) =>
  answer({
    NotConnectable: () => PlatformNotSupported.make({ platform }),
    AccountNotFound: (rejection: { readonly accountId?: string }) =>
      SocialAccountNotFound.make(
        rejection.accountId === undefined ? {} : { socialAccountId: rejection.accountId },
      ),
    AlreadyConnected: () => ConnectConflict.make({ reason: "alreadyConnected" }),
    AccountIdTaken: () => ConnectConflict.make({ reason: "accountIdTaken" }),
    ReconnectMismatch: () => ConnectConflict.make({ reason: "reconnectMismatch" }),
    ConnectLimited: () => ConnectRateLimited.make({}),
    Unavailable: () => PlatformUnreachable.make({}),
    SignInRefused: (rejection: { readonly reason: string }) =>
      ConnectFailed.make({ reason: rejection.reason }),
    InvalidConnectState: () => ConnectFailed.make({ reason: "invalidState" }),
    NotOffered: () => ConnectFailed.make({ reason: "notOffered" }),
  });

const requireMember = Effect.fn(function* (
  requestHeaders: Parameters<typeof callerOf>[0],
  askedWorkspace: string | undefined,
  permission: string,
  write: boolean,
) {
  const { actor, workspaceId } = yield* callerOf(requestHeaders, askedWorkspace, { write });
  if (
    actor._tag !== "Member" ||
    !actor.permissions.includes(permission) ||
    (write && actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
  ) {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }

  return { actor, workspaceId };
});

export const ConnectGroupLive = HttpApiBuilder.group(PublicApi, "connect", (handlers) =>
  Effect.gen(function* () {
    const adapters = yield* PlatformAdapters;
    const flow = yield* ConnectFlow;
    const internal = yield* SocialAccountsInternalApi.Client;
    const oauthApps = yield* OAuthAppsStore;
    const access = yield* Effect.serviceOption(AccessInternalApi.Client);

    const parsePlatform = (raw: string) =>
      Effect.fromOption(Schema.decodeUnknownOption(Platform)(raw), () =>
        PlatformNotSupported.make({ platform: raw }),
      );

    const parseLogin = (raw: string | undefined) =>
      raw === undefined
        ? Effect.succeed<Login | null>(null)
        : Effect.fromOption(Schema.decodeUnknownOption(Login)(raw), () =>
            InvalidRequest.make({
              field: "body.login",
              issues: [{ message: `Unknown login mode '${raw}'`, path: ["body", "login"] }],
            }),
          );

    return handlers
      .handle(
        "platforms",
        Effect.fn(function* ({ headers, request }) {
          yield* requireMember(
            request.headers,
            headers["peal-workspace"],
            readSocialAccounts,
            false,
          );

          return {
            platforms: adapters.platforms.flatMap((platform) => {
              const adapter = adapters.of(platform);
              return adapter === undefined ? [] : [platformInfoOf(platform, adapter)];
            }),
          };
        }),
      )
      .handle(
        "start",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { actor, workspaceId } = yield* requireMember(
            request.headers,
            headers["peal-workspace"],
            connectSocialAccounts,
            true,
          );
          const platform = yield* parsePlatform(params.platform);
          const login = yield* parseLogin(payload.login);
          if (payload.redirectUrl !== undefined && payload.returnUrl !== undefined) {
            return yield* InvalidRequest.make({
              field: "body.returnUrl",
              issues: [
                {
                  message: "Specify either redirectUrl or returnUrl, not both",
                  path: ["body", "returnUrl"],
                },
              ],
            });
          }
          const redirectUrl =
            payload.redirectUrl === undefined
              ? null
              : yield* validateRedirectUrl(payload.redirectUrl, "body.redirectUrl");
          let handoff: {
            readonly starterUserId: typeof actor.userId;
            readonly returnUrl: string;
            readonly headless: boolean;
            readonly partner: {
              readonly name: string;
              readonly logoUrl: string | null;
              readonly accentColor: string | null;
            } | null;
          } | null = null;
          if (payload.returnUrl !== undefined) {
            const partnerIds = new Set<WorkspaceId>([workspaceId]);
            if (actor.via?._tag === "PartnerKey") {
              partnerIds.add(WorkspaceId.make(actor.via.partnerId));
            }
            if (Option.isSome(access)) {
              const ownerPartner = yield* access.value
                .CustomerOf({ workspaceId })
                .pipe(Effect.orElseSucceed(() => null));
              if (ownerPartner !== null) partnerIds.add(ownerPartner);
            }
            const origins: Array<string> = [];
            let partnerBrand: {
              readonly name: string;
              readonly logoUrl: string | null;
              readonly accentColor: string | null;
            } | null = null;
            if (Option.isSome(access)) {
              for (const partnerId of partnerIds) {
                const tenancy = yield* access.value
                  .Tenancy({ partnerId })
                  .pipe(Effect.orElseSucceed(() => ({ _tag: "Closed" as const })));
                if (tenancy._tag === "Open") {
                  origins.push(...tenancy.returnOrigins);
                  partnerBrand ??= {
                    name: tenancy.name,
                    logoUrl: tenancy.logoUrl,
                    accentColor: tenancy.accentColor,
                  };
                }
              }
            }
            if (!allowsReturnTo(origins, payload.returnUrl)) {
              return yield* InvalidRequest.make({
                field: "body.returnUrl",
                issues: [
                  {
                    message:
                      "Expected an address on one of the return origins the workspace's partner registered",
                    path: ["body", "returnUrl"],
                  },
                ],
              });
            }
            handoff = {
              starterUserId: actor.userId,
              returnUrl: payload.returnUrl,
              headless: payload.headless === true,
              partner: partnerBrand,
            };
          }
          if (payload.oauthAppId !== undefined) {
            let app = yield* oauthApps.get(workspaceId, payload.oauthAppId);
            if (Option.isNone(app) && Option.isSome(access)) {
              const partnerId = yield* access.value
                .CustomerOf({ workspaceId })
                .pipe(Effect.orElseSucceed(() => null));
              if (partnerId !== null) {
                app = yield* oauthApps.get(partnerId, payload.oauthAppId);
              }
            }
            if (Option.isNone(app)) {
              return yield* OAuthAppNotFound.make({ oauthAppId: payload.oauthAppId });
            }
            if (app.value.platform !== platform) {
              return yield* InvalidRequest.make({
                field: "body.oauthAppId",
                issues: [
                  {
                    message: `OAuth app belongs to '${app.value.platform}', not '${platform}'`,
                    path: ["body", "oauthAppId"],
                  },
                ],
              });
            }
          }
          return yield* flow
            .start(internal, atSurface("api", request.headers), {
              workspaceId,
              platform,
              server: payload.server ?? null,
              accountId:
                payload.reconnectAccountId === undefined
                  ? null
                  : SocialAccountId.make(payload.reconnectAccountId),
              login,
              redirectUrl,
              scopes: payload.scopes ?? null,
              oauthAppId: payload.oauthAppId ?? null,
              handoff,
            })
            .pipe(mapConnectFailure(platform));
        }),
      )
      .handle(
        "callback",
        Effect.fn(function* ({ headers, params, payload, request }) {
          yield* requireMember(
            request.headers,
            headers["peal-workspace"],
            connectSocialAccounts,
            true,
          );
          const platform = yield* parsePlatform(params.platform);
          const ended = yield* flow
            .callback(internal, atSurface("api", request.headers), {
              platform,
              state: payload.state,
              code: payload.code ?? null,
              error: payload.error ?? null,
              issuer: payload.iss ?? null,
            })
            .pipe(mapConnectFailure(platform));

          return outcomeOf(ended);
        }),
      )
      .handle(
        "getSelection",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMember(
            request.headers,
            headers["peal-workspace"],
            connectSocialAccounts,
            false,
          );
          const platform = yield* parsePlatform(params.platform);
          const found = yield* flow
            .getSelection({ workspaceId, platform, selection: params.selection })
            .pipe(Effect.mapError(() => ConnectFailed.make({ reason: "invalidState" })));

          return {
            selection: found.selection,
            platform: found.platform,
            expiresAt: found.expiresAt,
            options: found.options.map((option) => ({
              platformAccountId: option.platformAccountId,
              handle: option.handle,
              displayName: option.displayName,
            })),
          };
        }),
      )
      .handle(
        "choose",
        Effect.fn(function* ({ headers, params, payload, request }) {
          yield* requireMember(
            request.headers,
            headers["peal-workspace"],
            connectSocialAccounts,
            true,
          );
          const platform = yield* parsePlatform(params.platform);
          const ended = yield* flow
            .choose(internal, atSurface("api", request.headers), {
              platform,
              selection: payload.selection,
              picked: payload.picked,
            })
            .pipe(mapConnectFailure(platform));

          return outcomeOf(ended);
        }),
      )
      .handle(
        "secret",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireMember(
            request.headers,
            headers["peal-workspace"],
            connectSocialAccounts,
            true,
          );
          const platform = yield* parsePlatform(params.platform);
          const login = yield* parseLogin(payload.login);
          const ended: Ended = yield* flow
            .secret(internal, atSurface("api", request.headers), {
              workspaceId,
              platform,
              identifier: payload.identifier ?? "",
              server: payload.server ?? null,
              secret: payload.secret,
              accountId:
                payload.reconnectAccountId === undefined
                  ? null
                  : SocialAccountId.make(payload.reconnectAccountId),
              login,
            })
            .pipe(mapConnectFailure(platform));

          return outcomeOf(ended);
        }),
      );
  }),
);
