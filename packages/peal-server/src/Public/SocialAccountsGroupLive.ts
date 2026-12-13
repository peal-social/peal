import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import {
  ConnectLinkNotFound,
  ContentRejected,
  Forbidden,
  IdempotencyKeyReused,
  InvalidCursor,
  InvalidRequest,
  MessagesUnavailable,
  PlatformNotSupported,
  SocialAccountNotFound,
  TooManyConnectLinks,
} from "peal-contract/Errors";
import {
  PlatformRateLimited,
  PlatformUnreachable,
  SocialAccountCannotPost,
} from "peal-contract/LookupsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { defaultSocialAccountPageSize } from "peal-contract/SocialAccountsGroup";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { readPosts, updatePosts } from "peal-domain-publishing/Permissions";
import { TargetOptionsSchema } from "peal-domain-publishing/Rules/TargetOptions";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Label } from "peal-domain-social-accounts/Account/Profile";
import { ConnectLinkId } from "peal-domain-social-accounts/ConnectLink/ConnectLink.id";
import { Locale } from "peal-domain-social-accounts/ConnectLink/CreateLink.command";
import { defaultHours } from "peal-domain-social-accounts/ConnectLink/Rules";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { Login, SocialPlatform } from "peal-domain-social-accounts/Platform";
import * as Hashes from "../Hashes.ts";
import { makesPosts, type ReadRefusal } from "../Platforms/Adapter.ts";
import { type GateFailure, PlatformCalls } from "../Platforms/Calls.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";
import { missingScopesOf } from "../Platforms/RequiredScopes.ts";
import { publicUrlConfig } from "../PublicUrl.ts";
import { randomBase64Url } from "../RandomIds.ts";
import { SocialAccountAnswers } from "./Answering.ts";
import { answer, atSurface, callerOf, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

const notFound = (rejection: { readonly accountId: string }) =>
  SocialAccountNotFound.make({ socialAccountId: rejection.accountId });

// A page of the roster ends at an id; the next starts after it.
const Cursor = Schema.StringFromBase64Url;
const encodeCursor = (id: string) => Schema.encodeEffect(Cursor)(id).pipe(Effect.orDie);
const decodeCursor = Schema.decodeUnknownOption(Cursor);

/**
 * The social accounts and connect links groups: the social accounts Api,
 * in process, as the request's caller, in the contract's shapes.
 */
export const SocialAccountsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "socialAccounts",
  (handlers) =>
    Effect.gen(function* () {
      const socialAccounts = yield* SocialAccountsApi.Client;
      const publishing = yield* PublishingApi.Client;
      const inbox = yield* InboxApi.Client;
      // A command answers the account it changed through `answers` (`Answering.ts`).
      const answers = yield* SocialAccountAnswers;
      const calls = yield* PlatformCalls;
      const adapters = yield* PlatformAdapters;

      const healthOf = (
        id: string,
        state: {
          readonly platform: string;
          readonly login: string | null;
          readonly handle: string;
          readonly status: "pending" | "active" | "reconnectNeeded" | "disabled";
          readonly reconnectNeeded: boolean;
          readonly reconnectReason?: "tokenRejected" | "tokenExpired" | null;
          readonly scopes: ReadonlyArray<string>;
          readonly tokenExpiresAt: DateTime.Utc | null;
          readonly tokenRenews: boolean;
        },
        now: DateTime.Utc,
      ) => {
        const missingScopes = [...missingScopesOf(state.platform, state.login, state.scopes)];
        const expiredNow =
          state.tokenExpiresAt !== null &&
          !state.tokenRenews &&
          DateTime.isLessThanOrEqualTo(state.tokenExpiresAt, now);
        const tokenValid = !state.reconnectNeeded && !expiredNow && state.status !== "pending";
        let fallbackReconnectReason: "tokenRejected" | "tokenExpired" | null = null;
        if (expiredNow) fallbackReconnectReason = "tokenExpired";
        else if (state.reconnectNeeded) fallbackReconnectReason = "tokenRejected";
        const reconnectReason = state.reconnectReason ?? fallbackReconnectReason;
        const healthy =
          state.status === "active" &&
          tokenValid &&
          !state.reconnectNeeded &&
          missingScopes.length === 0;
        return {
          id,
          platform: state.platform,
          handle: state.handle,
          status: state.status,
          healthy,
          tokenValid,
          tokenExpiresAt: state.tokenExpiresAt,
          tokenRenews: state.tokenRenews,
          scopes: [...state.scopes],
          missingScopes,
          reconnectNeeded: state.reconnectNeeded || expiredNow,
          reconnectReason,
        };
      };

      const readFailure = (failure: ReadRefusal | GateFailure) =>
        Match.value(failure).pipe(
          Match.tag("TokenRefused", "Unusable", () => SocialAccountCannotPost.make({})),
          Match.tags({
            RateLimited: () => PlatformRateLimited.make({}),
          }),
          Match.orElse(() => PlatformUnreachable.make({})),
        );

      const details = Effect.fn(function* (
        id: string,
        headers: Parameters<typeof atSurface>[1],
        from: typeof socialAccounts = socialAccounts,
      ) {
        const state = yield* from.Details.get(SocialAccountId.make(id), {
          headers: atSurface("api", headers),
        }).pipe(answer({ AccountNotFound: notFound }));
        if (state === null || state._tag !== "Present")
          return yield* SocialAccountNotFound.make({ socialAccountId: id });

        return {
          id,
          platform: state.platform,
          login: state.login,
          handle: state.handle,
          displayName: state.displayName,
          avatarUrl: state.avatarUrl,
          label: state.label,
          status: state.status,
          scopes: [...state.scopes],
          tokenExpiresAt: state.tokenExpiresAt,
          connectedAt: state.connectedAt,
        };
      });

      const commandOptions = <T>(
        workspaceId: string,
        operation: string,
        headers: { readonly "idempotency-key"?: string },
        requestHeaders: Parameters<typeof atSurface>[1],
        body: T,
      ) =>
        Effect.map(
          idempotency(workspaceId, operation, headers["idempotency-key"], body),
          ({ commandId }) => ({
            headers: atSurface("api", requestHeaders),
            consistency: "strong" as const,
            ...(commandId === undefined ? {} : { commandId }),
          }),
        ).pipe(Effect.withSpan("commandOptions"));

      return handlers
        .handle(
          "list",
          Effect.fn(function* ({ headers, query, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
            if (decoded !== undefined && decoded._tag === "None")
              return yield* InvalidCursor.make({});
            const after = decoded?._tag === "Some" ? decoded.value : undefined;
            const roster = yield* socialAccounts.Roster.get(workspaceId, {
              headers: atSurface("api", request.headers),
            }).pipe(answer({}));

            const take = query.limit ?? defaultSocialAccountPageSize;
            const all = Object.entries(roster?.accounts ?? {})
              .toSorted(([a], [b]) => Order.String(a, b))
              .filter(([id]) => after === undefined || id > after);
            const page = all.slice(0, take);
            const last = page.at(-1);
            return {
              items: page.map(([id, entry]) => ({ id, ...entry })),
              nextCursor:
                all.length > take && last !== undefined ? yield* encodeCursor(last[0]) : null,
            };
          }),
        )
        .handle(
          "healthSummary",
          Effect.fn(function* ({ headers, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const asCaller = { headers: atSurface("api", request.headers) };
            const roster = yield* socialAccounts.Roster.get(workspaceId, asCaller).pipe(answer({}));
            const now = yield* DateTime.now;
            const ids = Object.keys(roster?.accounts ?? {}).toSorted();
            const items = (yield* Effect.forEach(
              ids,
              (id) =>
                socialAccounts.Details.get(SocialAccountId.make(id), asCaller).pipe(
                  answer({ AccountNotFound: notFound }),
                  Effect.map((state) =>
                    state !== null && state._tag === "Present" ? [healthOf(id, state, now)] : [],
                  ),
                  Effect.catchTag("SocialAccountNotFound", () => Effect.succeed([])),
                ),
              { concurrency: 8 },
            )).flat();

            const healthyCount = items.filter((item) => item.healthy).length;
            return {
              summary: {
                total: items.length,
                healthy: healthyCount,
                unhealthy: items.length - healthyCount,
                reconnectNeeded: items.filter((item) => item.reconnectNeeded).length,
                disabled: items.filter((item) => item.status === "disabled").length,
                pending: items.filter((item) => item.status === "pending").length,
              },
              items,
            };
          }),
        )
        .handle(
          "get",
          Effect.fn(function* ({ headers, params, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            return yield* details(params.socialAccountId, request.headers);
          }),
        )
        .handle(
          "rename",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const label =
              payload.label === null
                ? null
                : yield* decodeWith(Label, ["body", "label"])(payload.label);
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.rename",
              headers,
              request.headers,
              {
                params,
                payload,
              },
            );
            yield* socialAccounts
              .RenameAccount(
                { accountId: SocialAccountId.make(params.socialAccountId), label },
                options,
              )
              .pipe(answer({ AccountNotFound: notFound }));
            return yield* details(params.socialAccountId, request.headers, answers);
          }),
        )
        .handle(
          "disable",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.disable",
              headers,
              request.headers,
              params,
            );
            yield* socialAccounts
              .DisableAccount({ accountId: SocialAccountId.make(params.socialAccountId) }, options)
              .pipe(answer({ AccountNotFound: notFound }));
            return yield* details(params.socialAccountId, request.headers, answers);
          }),
        )
        .handle(
          "enable",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.enable",
              headers,
              request.headers,
              params,
            );
            yield* socialAccounts
              .EnableAccount({ accountId: SocialAccountId.make(params.socialAccountId) }, options)
              .pipe(answer({ AccountNotFound: notFound }));
            return yield* details(params.socialAccountId, request.headers, answers);
          }),
        )
        .handle(
          "disconnect",
          Effect.fn(function* ({ headers, params, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.disconnect",
              headers,
              request.headers,
              params,
            );
            yield* socialAccounts
              .DisconnectAccount(
                { accountId: SocialAccountId.make(params.socialAccountId) },
                options,
              )
              .pipe(answer({ AccountNotFound: notFound }));
          }),
        )
        .handle(
          "health",
          Effect.fn(function* ({ headers, params, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const state = yield* socialAccounts.Details.get(
              SocialAccountId.make(params.socialAccountId),
              { headers: atSurface("api", request.headers) },
            ).pipe(answer({ AccountNotFound: notFound }));
            if (state === null || state._tag !== "Present") {
              return yield* SocialAccountNotFound.make({ socialAccountId: params.socialAccountId });
            }
            const now = yield* DateTime.now;

            return healthOf(params.socialAccountId, state, now);
          }),
        )
        .handle(
          "listPosts",
          Effect.fn(function* ({ headers, params, query, request }) {
            yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const state = yield* socialAccounts.Details.get(
              SocialAccountId.make(params.socialAccountId),
              { headers: atSurface("api", request.headers) },
            ).pipe(answer({ AccountNotFound: notFound }));
            if (state === null || state._tag !== "Present") {
              return yield* SocialAccountNotFound.make({ socialAccountId: params.socialAccountId });
            }
            const adapter = adapters.of(state.platform);
            if (adapter === undefined || !makesPosts(adapter) || adapter.listPosts === undefined) {
              return yield* PlatformNotSupported.make({ platform: state.platform });
            }
            const readPostsFromPlatform = adapter.listPosts;
            const page = yield* calls
              .withToken(
                SocialAccountId.make(params.socialAccountId),
                (grant) =>
                  readPostsFromPlatform(grant, {
                    limit: query.limit ?? 20,
                    cursor: query.cursor ?? null,
                  }),
                (failure) => failure._tag === "TokenRefused",
              )
              .pipe(Effect.mapError(readFailure));

            return {
              items: [...page.items],
              nextCursor: page.nextCursor,
            };
          }),
        )
        .handle(
          "getDefaults",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor } = yield* callerOf(request.headers, headers["peal-workspace"], {
              write: false,
            });
            if (actor._tag === "Member" && !actor.permissions.includes(readPosts)) {
              return yield* Forbidden.make({ reason: "missingPermission", permission: readPosts });
            }
            yield* details(params.socialAccountId, request.headers, answers);
            const state = yield* publishing.DefaultOptions.get(
              SocialAccountId.make(params.socialAccountId),
              { headers: atSurface("api", request.headers) },
            ).pipe(
              answer({ DefaultsNotFound: () => SocialAccountNotFound.make({}) }),
              Effect.catchTag("SocialAccountNotFound", () => Effect.succeed(null)),
            );

            return {
              socialAccountId: params.socialAccountId,
              options: state !== null && state._tag === "Kept" ? { ...state.options } : null,
            };
          }),
        )
        .handle(
          "setDefaults",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            if (actor._tag === "Member" && !actor.permissions.includes(updatePosts)) {
              return yield* Forbidden.make({
                reason: "missingPermission",
                permission: updatePosts,
              });
            }
            const account = yield* details(params.socialAccountId, request.headers, answers);
            const decoded = yield* decodeWith(TargetOptionsSchema, ["body", "options"])(
              payload.options,
            );
            if (decoded.platform !== account.platform) {
              return yield* ContentRejected.make({
                violations: [
                  {
                    _tag: "optionsForOtherPlatform",
                    socialAccountId: params.socialAccountId,
                    platform: account.platform,
                    optionsPlatform: decoded.platform,
                  },
                ],
              });
            }
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.setDefaults",
              headers,
              request.headers,
              { params, payload },
            );
            yield* publishing
              .SetDefaults(
                {
                  socialAccountId: SocialAccountId.make(params.socialAccountId),
                  workspaceId,
                  options: decoded,
                },
                options,
              )
              .pipe(
                answer({
                  DefaultsNotFound: () =>
                    SocialAccountNotFound.make({ socialAccountId: params.socialAccountId }),
                  ContentRejected: (rejection: { readonly violations: ReadonlyArray<object> }) =>
                    ContentRejected.make({
                      violations: rejection.violations.map((violation) => ({ ...violation })),
                    }),
                }),
              );

            return {
              socialAccountId: params.socialAccountId,
              options: { ...decoded },
            };
          }),
        )
        .handle(
          "clearDefaults",
          Effect.fn(function* ({ headers, params, request }) {
            const { actor, workspaceId } = yield* callerOf(
              request.headers,
              headers["peal-workspace"],
              { write: true },
            );
            if (actor._tag === "Member" && !actor.permissions.includes(updatePosts)) {
              return yield* Forbidden.make({
                reason: "missingPermission",
                permission: updatePosts,
              });
            }
            yield* details(params.socialAccountId, request.headers, answers);
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.clearDefaults",
              headers,
              request.headers,
              params,
            );
            yield* publishing
              .ClearDefaults(
                { socialAccountId: SocialAccountId.make(params.socialAccountId), workspaceId },
                options,
              )
              .pipe(
                answer({
                  DefaultsNotFound: () =>
                    SocialAccountNotFound.make({ socialAccountId: params.socialAccountId }),
                }),
                Effect.catchTag("SocialAccountNotFound", () => Effect.void),
              );
          }),
        )
        .handle(
          "setMessages",
          Effect.fn(function* ({ headers, params, payload, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const socialAccountId = SocialAccountId.make(params.socialAccountId);
            const options = yield* commandOptions(
              workspaceId,
              "socialAccounts.setMessages",
              headers,
              request.headers,
              { params, payload },
            );
            if (payload.enabled) {
              yield* inbox.TurnOnMessages({ socialAccountId, workspaceId }, options).pipe(
                answer({
                  SocialAccountNotFound,
                  MessagesUnavailable,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
            } else {
              yield* inbox.TurnOffMessages({ socialAccountId }, options).pipe(
                answer({
                  SocialAccountNotFound,
                  CommandIdReused: () => IdempotencyKeyReused.make({}),
                }),
              );
            }
            const state = yield* inbox.Messaging.get(socialAccountId, {
              headers: atSurface("api", request.headers),
            }).pipe(Effect.orElseSucceed(() => null));

            return {
              socialAccountId: params.socialAccountId,
              enabled: state !== null ? state._tag === "On" : payload.enabled,
              nextReadAt: state?._tag === "On" ? state.nextReadAt : null,
            };
          }),
        );
    }),
);

export const ConnectLinksGroupLive = HttpApiBuilder.group(PublicApi, "connectLinks", (handlers) =>
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccountsApi.Client;
    const access = yield* Effect.serviceOption(AccessInternalApi.Client);
    const publicUrl = (yield* publicUrlConfig).replace(/\/+$/u, "");

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const asCaller = { headers: atSurface("api", request.headers) };
          const pending = yield* socialAccounts.PendingLinks.get(workspaceId, asCaller).pipe(
            answer({}),
          );
          const items = yield* Effect.forEach(
            pending?.pending ?? [],
            (id) =>
              socialAccounts.LinkStatus.get(id, asCaller).pipe(
                answer({ LinkNotFound: ConnectLinkNotFound }),
                Effect.map((state) =>
                  state === null || state._tag !== "Known"
                    ? []
                    : [
                        {
                          id,
                          status: state.status,
                          platforms: [...state.platforms],
                          connectedPlatforms: [...state.connectedPlatforms],
                          socialAccountIds: [...state.accountIds],
                          socialAccountId: state.accountId,
                          expiresAt: state.expiresAt,
                        },
                      ],
                ),
                // A link that ended since the list was read is left out.
                Effect.catchTag("ConnectLinkNotFound", () => Effect.succeed([])),
              ),
            { concurrency: 8 },
          );

          return { items: items.flat() };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const key = headers["idempotency-key"];
          const { commandId } = yield* idempotency(
            workspaceId,
            "connectLinks.create",
            key,
            payload,
          );
          // The token is the link's credential, shown once and never kept: only its digest names the link. Sent
          // again under the same key with the same request, the same token comes back, so a retry answers the
          // same address.
          const token =
            commandId === undefined
              ? yield* randomBase64Url(32)
              : yield* Hashes.sha256Base64Url(`connect-link\u0000${commandId}`);
          const linkDigest = yield* Hashes.sha256Hex(token);
          const linkId = ConnectLinkId.make(linkDigest);
          // The model's own schemas check the platforms, the login and the locale.
          const input = yield* decodeWith(CreateLinkInput)({
            platforms: payload.platforms,
            accountId: payload.socialAccountId ?? null,
            login: payload.login ?? null,
            returnUrl: payload.returnUrl ?? null,
            locale: payload.locale ?? null,
          });
          const receipt = yield* socialAccounts
            .CreateLink(
              { ...input, linkId, workspaceId, hours: payload.hours ?? defaultHours },
              {
                headers: atSurface("api", request.headers),
                consistency: "strong",
                ...(commandId === undefined ? {} : { commandId }),
              },
            )
            .pipe(
              answer({
                TooManyLinks: (rejection: { readonly max: number }) =>
                  TooManyConnectLinks.make({ maximum: rejection.max }),
                NotSupported: PlatformNotSupported,
                AccountNotFound: notFound,
                // Off the origins the workspace's partner registered: the request's own fault.
                ReturnUrlRefused: () =>
                  InvalidRequest.make({
                    field: "body.returnUrl",
                    issues: [
                      {
                        message:
                          "Expected an address on one of the return origins the workspace's partner registered",
                        path: ["body", "returnUrl"],
                      },
                    ],
                  }),
              }),
            );
          let connectBaseUrl = publicUrl;
          if (Option.isSome(access)) {
            const ownerPartnerId = yield* access.value
              .CustomerOf({ workspaceId })
              .pipe(Effect.orElseSucceed(() => null));
            const tenancy = yield* access.value
              .Tenancy({ partnerId: ownerPartnerId ?? workspaceId })
              .pipe(Effect.orElseSucceed(() => ({ _tag: "NotOpen" as const })));
            if (
              tenancy._tag === "Open" &&
              tenancy.connectOrigin !== undefined &&
              tenancy.connectOrigin !== null
            ) {
              connectBaseUrl = tenancy.connectOrigin;
            }
          }

          return {
            id: linkId,
            url: `${connectBaseUrl}/connect/link#${token}`,
            expiresAt: receipt.reply.expiresAt,
          };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const id = Schema.decodeOption(ConnectLinkId)(params.connectLinkId);
          if (id._tag === "None") return yield* ConnectLinkNotFound.make({});
          const state = yield* socialAccounts.LinkStatus.get(id.value, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ LinkNotFound: ConnectLinkNotFound }));
          if (state === null || state._tag !== "Known") return yield* ConnectLinkNotFound.make({});

          return {
            id: id.value,
            status: state.status,
            platforms: [...state.platforms],
            connectedPlatforms: [...state.connectedPlatforms],
            socialAccountIds: [...state.accountIds],
            socialAccountId: state.accountId,
            expiresAt: state.expiresAt,
          };
        }),
      )
      .handle(
        "revoke",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const id = Schema.decodeOption(ConnectLinkId)(params.connectLinkId);
          if (id._tag === "None") return yield* ConnectLinkNotFound.make({});
          const { commandId } = yield* idempotency(
            workspaceId,
            "connectLinks.revoke",
            headers["idempotency-key"],
            params,
          );
          yield* socialAccounts
            .RevokeLink(
              { linkId: id.value },
              {
                headers: atSurface("api", request.headers),
                consistency: "strong",
                ...(commandId === undefined ? {} : { commandId }),
              },
            )
            .pipe(answer({ LinkNotFound: ConnectLinkNotFound }));
        }),
      );
  }),
);

/** What of CreateLink's input a request says, checked by the model's schemas. */
const CreateLinkInput = Schema.Struct({
  platforms: Schema.NonEmptyArray(SocialPlatform),
  accountId: Schema.NullOr(SocialAccountId),
  login: Schema.NullOr(Login),
  returnUrl: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Locale),
});
