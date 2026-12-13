import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Forbidden, InvalidRequest, PlatformNotSupported } from "peal-contract/Errors";
import { OAuthAppNotFound } from "peal-contract/OAuthAppsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { connectSocialAccounts } from "peal-domain-social-accounts/Permissions";
import { Platform } from "peal-domain-social-accounts/Platform";
import { OAuthAppsStore } from "../Platforms/Connect/OAuthAppsStore.ts";
import { randomUuid } from "../RandomIds.ts";
import { callerOf, idempotency } from "./Domain.ts";

/** Validates a redirect URI: HTTPS anywhere, or HTTP only on loopback (`localhost`/`127.0.0.1`), with no embedded credentials. */
export const validateRedirectUrl = (raw: string, field: string) =>
  Effect.gen(function* () {
    const parsed = URL.parse(raw.trim());
    const loopback =
      parsed !== null && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (
      parsed === null ||
      (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      return yield* InvalidRequest.make({
        field,
        issues: [
          {
            message:
              "Expected an https:// URL (or http://localhost / http://127.0.0.1 in development) with no credentials",
            path: field.split("."),
          },
        ],
      });
    }

    return parsed.href;
  });

const requireConnectMember = Effect.fn(function* (
  requestHeaders: Parameters<typeof callerOf>[0],
  askedWorkspace: string | undefined,
  write: boolean,
) {
  const { actor, workspaceId } = yield* callerOf(requestHeaders, askedWorkspace, { write });
  if (
    actor._tag !== "Member" ||
    !actor.permissions.includes(connectSocialAccounts) ||
    (write && actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
  ) {
    return yield* Forbidden.make({
      reason: "missingPermission",
      permission: connectSocialAccounts,
    });
  }

  return { actor, workspaceId };
});

const summaryResponse = (app: {
  readonly id: string;
  readonly platform: string;
  readonly name: string;
  readonly clientId: string;
  readonly redirectUri: string | null;
  readonly scopes: ReadonlyArray<string>;
  readonly createdAt: Parameters<typeof Object>[0];
  readonly updatedAt: Parameters<typeof Object>[0];
}) => ({
  id: app.id,
  platform: app.platform,
  name: app.name,
  clientId: app.clientId,
  redirectUri: app.redirectUri,
  scopes: [...app.scopes],
  createdAt: app.createdAt,
  updatedAt: app.updatedAt,
});

export const OAuthAppsGroupLive = HttpApiBuilder.group(PublicApi, "oauthApps", (handlers) =>
  Effect.gen(function* () {
    const store = yield* OAuthAppsStore;

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const { workspaceId } = yield* requireConnectMember(
            request.headers,
            headers["peal-workspace"],
            false,
          );
          const apps = yield* store.list(workspaceId);

          return { items: apps.map(summaryResponse) };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId } = yield* requireConnectMember(
            request.headers,
            headers["peal-workspace"],
            true,
          );
          const platform = Schema.decodeUnknownOption(Platform)(payload.platform);
          if (Option.isNone(platform)) {
            return yield* PlatformNotSupported.make({ platform: payload.platform });
          }
          const redirectUri =
            payload.redirectUri === undefined || payload.redirectUri === null
              ? null
              : yield* validateRedirectUrl(payload.redirectUri, "body.redirectUri");
          const keys = yield* idempotency(
            workspaceId,
            "oauthApps.create",
            headers["idempotency-key"],
            payload,
          );
          const id =
            headers["idempotency-key"] === undefined
              ? `oa_${(yield* randomUuid).replaceAll("-", "")}`
              : `oa_${(yield* keys.idOf("oauth-app")).replaceAll("-", "")}`;
          const existing = yield* store.get(workspaceId, id);
          if (Option.isSome(existing)) return summaryResponse(existing.value);
          const created = yield* store.create({
            id,
            workspaceId,
            platform: platform.value,
            name: payload.name.trim(),
            clientId: payload.clientId.trim(),
            clientSecret: payload.clientSecret,
            redirectUri,
            scopes: payload.scopes ?? [],
          });

          return summaryResponse(created);
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireConnectMember(
            request.headers,
            headers["peal-workspace"],
            false,
          );
          const found = yield* store.get(workspaceId, params.oauthAppId);
          if (Option.isNone(found)) {
            return yield* OAuthAppNotFound.make({ oauthAppId: params.oauthAppId });
          }

          return summaryResponse(found.value);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireConnectMember(
            request.headers,
            headers["peal-workspace"],
            true,
          );
          let redirectUri: string | null | undefined;
          if (payload.redirectUri === null) {
            redirectUri = null;
          } else if (payload.redirectUri !== undefined) {
            redirectUri = yield* validateRedirectUrl(payload.redirectUri, "body.redirectUri");
          }
          const updated = yield* store.update(workspaceId, params.oauthAppId, {
            ...(payload.name === undefined ? {} : { name: payload.name.trim() }),
            ...(payload.clientId === undefined ? {} : { clientId: payload.clientId.trim() }),
            ...(payload.clientSecret === undefined ? {} : { clientSecret: payload.clientSecret }),
            ...(redirectUri === undefined ? {} : { redirectUri }),
            ...(payload.scopes === undefined ? {} : { scopes: payload.scopes }),
          });
          if (Option.isNone(updated)) {
            return yield* OAuthAppNotFound.make({ oauthAppId: params.oauthAppId });
          }

          return summaryResponse(updated.value);
        }),
      )
      .handle(
        "remove",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireConnectMember(
            request.headers,
            headers["peal-workspace"],
            true,
          );
          const removed = yield* store.remove(workspaceId, params.oauthAppId);
          if (!removed) {
            return yield* OAuthAppNotFound.make({ oauthAppId: params.oauthAppId });
          }
        }),
      );
  }),
);
