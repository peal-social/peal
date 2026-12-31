import { defineRequestState } from "@better-auth/core/context";
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { AuthContext, BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getSessionFromCtx,
  sessionMiddleware,
} from "better-auth/api";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { OperationalStoreShape } from "../db/OperationalStore.ts";
import { sha256Hex } from "../db/OperationalStore.ts";
import { toMs } from "../shared/ServerHelpers.ts";

type AuthAdapter = Pick<AuthContext["adapter"], "deleteMany" | "findMany" | "findOne">;

/** Access token claim naming the one workspace the grant was approved for. */
export const OAUTH_WORKSPACE_CLAIM = "workspace_id";

/**
 * Reference for an authorization request that has no chosen workspace yet. The space makes it an
 * impossible workspace id, so no stored consent matches it and Better Auth always shows the page.
 */
const WORKSPACE_NOT_CHOSEN = "workspace not chosen";

const MAX_CLIENT_NAME_CHARS = 80;
/** Better Auth returns only 100 rows unless told otherwise, and a hidden grant can't be revoked. */
const MAX_LISTED_GRANTS = 10_000;

const DateColumn = Schema.optional(Schema.NullOr(Schema.Union([Schema.Date, Schema.String])));
const ScopesColumn = Schema.Union([Schema.Array(Schema.String), Schema.String]);

const ConsentRowSchema = Schema.Struct({
  clientId: Schema.String,
  createdAt: DateColumn,
  id: Schema.String,
  referenceId: Schema.String,
  scopes: ScopesColumn,
  userId: Schema.String,
});

const RefreshTokenRowSchema = Schema.Struct({
  clientId: Schema.String,
  createdAt: DateColumn,
  referenceId: Schema.optional(Schema.NullOr(Schema.String)),
  userId: Schema.String,
});

const ClientRowSchema = Schema.Struct({
  clientId: Schema.String,
  disabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
});

const UserRowSchema = Schema.Struct({ email: Schema.String, id: Schema.String });

const ApprovalBodySchema = Schema.Struct({ accept: Schema.Literal(true) });
const WorkspaceChoiceSchema = Schema.Struct({ workspace_id: Schema.NonEmptyString });

/**
 * Leaves out `grant_type`: hooks see the body before Better Auth trims it, so comparing it here
 * could miss a request that Better Auth then treats as a refresh.
 */
const RefreshBodySchema = Schema.Struct({ refresh_token: Schema.String });

const decodeConsentRow = Schema.decodeUnknownOption(ConsentRowSchema);
const decodeRefreshTokenRow = Schema.decodeUnknownOption(RefreshTokenRowSchema);
const decodeClientRow = Schema.decodeUnknownOption(ClientRowSchema);
const decodeUserRow = Schema.decodeUnknownOption(UserRowSchema);
const isApprovalBody = Schema.is(ApprovalBodySchema);
const decodeWorkspaceChoice = Schema.decodeUnknownOption(WorkspaceChoiceSchema);
const decodeRefreshBody = Schema.decodeUnknownOption(RefreshBodySchema);

export const splitScopes = (scopes: string | readonly string[]): readonly string[] =>
  Schema.is(Schema.String)(scopes)
    ? scopes.split(/\s+/u).filter((entry) => entry.length > 0)
    : scopes;

/** Workspace picked on the consent page, checked against membership before it is set. */
const chosenWorkspace = defineRequestState<string | null>(() => null);

export const consentReferenceId = async (): Promise<string> =>
  (await chosenWorkspace.get()) ?? WORKSPACE_NOT_CHOSEN;

/**
 * A client picks its own name when it registers. Drops the characters that could reorder or break
 * the text around it, such as line breaks and direction overrides.
 */
const displayClientName = (name: string | null | undefined, clientId: string): string => {
  const cleaned = (name ?? "").replace(/[\p{C}\s]+/gu, " ").trim();

  return cleaned.length > 0
    ? globalThis.Array.from(cleaned).slice(0, MAX_CLIENT_NAME_CHARS).join("")
    : clientId;
};

/** Where the browser is sent after consent: `host[:port]`, or `scheme://host` for an app link. */
const redirectHostOf = (redirectUri: string): string => {
  if (!URL.canParse(redirectUri)) {
    return redirectUri;
  }
  const url = new URL(redirectUri);

  return url.protocol === "https:" || url.protocol === "http:"
    ? url.host
    : `${url.protocol}//${url.host}`;
};

export interface OAuthGrantKey {
  readonly clientId: string;
  readonly issuedAtMs: number | null;
  readonly userId: string;
  readonly workspaceId: string | null | undefined;
}

/**
 * Finds the consent behind a token. The consent row is the grant: without it, every token issued
 * from it is dead, and approving the same client again doesn't revive tokens issued before.
 */
export const findOAuthGrant = async (
  adapter: AuthAdapter,
  key: OAuthGrantKey,
): Promise<{ readonly scopes: readonly string[]; readonly workspaceId: string } | null> => {
  if (key.workspaceId === null || key.workspaceId === undefined || key.issuedAtMs === null) {
    return null;
  }

  const row = decodeConsentRow(
    await adapter.findOne<object>({
      model: "oauthConsent",
      where: [
        { field: "clientId", value: key.clientId },
        { field: "userId", value: key.userId },
        { field: "referenceId", value: key.workspaceId },
      ],
    }),
  );
  if (Option.isNone(row)) {
    return null;
  }

  const grantedAtMs = toMs(row.value.createdAt);

  return grantedAtMs !== null && key.issuedAtMs >= grantedAtMs
    ? { scopes: splitScopes(row.value.scopes), workspaceId: row.value.referenceId }
    : null;
};

export interface OAuthGrant {
  readonly clientId: string;
  readonly clientName: string;
  readonly createdAtMs: number | null;
  readonly id: string;
  readonly memberEmail: string;
  readonly scopes: readonly string[];
  readonly selfRegistered: boolean;
  readonly userId: string;
  readonly workspaceId: string;
}

/** Narrows grants to one user, one workspace, or a user's grants in one workspace. */
export type OAuthGrantOwner =
  | { readonly userId: string; readonly workspaceId?: string }
  | { readonly userId?: undefined; readonly workspaceId: string };

const ownerWhere = (owner: OAuthGrantOwner) => [
  ...(owner.userId !== undefined ? [{ field: "userId", value: owner.userId }] : []),
  ...(owner.workspaceId !== undefined ? [{ field: "referenceId", value: owner.workspaceId }] : []),
];

export const listOAuthGrants = async (
  adapter: AuthAdapter,
  store: OperationalStoreShape,
  owner: OAuthGrantOwner,
): Promise<readonly OAuthGrant[]> => {
  const grants = (
    await adapter.findMany<object>({
      limit: MAX_LISTED_GRANTS,
      model: "oauthConsent",
      sortBy: { direction: "desc", field: "createdAt" },
      where: ownerWhere(owner),
    })
  ).flatMap((row) => Option.toArray(decodeConsentRow(row)));
  if (Array.isReadonlyArrayEmpty(grants)) {
    return [];
  }

  const clientIds = [...new Set(grants.map((row) => row.clientId))];
  const userIds = [...new Set(grants.map((row) => row.userId))];
  const [clientRows, userRows, workspaceApps] = await Promise.all([
    adapter.findMany<object>({
      limit: clientIds.length,
      model: "oauthClient",
      where: [{ field: "clientId", operator: "in", value: clientIds }],
    }),
    adapter.findMany<object>({
      limit: userIds.length,
      model: "user",
      where: [{ field: "id", operator: "in", value: userIds }],
    }),
    Effect.runPromise(
      Effect.forEach(clientIds, (clientId) => store.findOAuthAppByClientId(clientId), {
        concurrency: 8,
      }),
    ),
  ]);
  const clientNames = new Map(
    clientRows.flatMap((row) =>
      Option.toArray(decodeClientRow(row)).map((client) => [client.clientId, client.name] as const),
    ),
  );
  const emails = new Map(
    userRows.flatMap((row) =>
      Option.toArray(decodeUserRow(row)).map((user) => [user.id, user.email] as const),
    ),
  );
  const workspaceClientIds = new Set(
    pipe(
      workspaceApps,
      Array.filter(Predicate.isNotNull),
      Array.map((app) => app.clientId),
    ),
  );

  return grants.map((row) => ({
    clientId: row.clientId,
    clientName: displayClientName(clientNames.get(row.clientId), row.clientId),
    createdAtMs: toMs(row.createdAt),
    id: row.id,
    memberEmail: emails.get(row.userId) ?? "",
    scopes: splitScopes(row.scopes),
    selfRegistered: !workspaceClientIds.has(row.clientId),
    userId: row.userId,
    workspaceId: row.referenceId,
  }));
};

type GrantWhere = NonNullable<Parameters<AuthAdapter["deleteMany"]>[0]["where"]>;

/**
 * Deletes grants with all their tokens. The consent goes first because it alone decides whether a
 * token works, so access ends even if deleting the token rows then fails.
 */
export const deleteOAuthGrants = async (
  adapter: Pick<AuthAdapter, "deleteMany">,
  where: GrantWhere,
): Promise<void> => {
  for (const model of ["oauthConsent", "oauthAccessToken", "oauthRefreshToken"]) {
    await adapter.deleteMany({ model, where });
  }
};

export const memberGrantsWhere = (workspaceId: string, userId: string): GrantWhere =>
  ownerWhere({ userId, workspaceId });

/** Revokes one grant, or returns null when it isn't one of the owner's grants. */
export const revokeOAuthGrant = async (
  adapter: AuthAdapter,
  grantId: string,
  owner: OAuthGrantOwner,
): Promise<{
  readonly clientId: string;
  readonly userId: string;
  readonly workspaceId: string;
} | null> => {
  const row = decodeConsentRow(
    await adapter.findOne<object>({
      model: "oauthConsent",
      where: [{ field: "id", value: grantId }, ...ownerWhere(owner)],
    }),
  );
  if (Option.isNone(row)) {
    return null;
  }

  const { clientId, referenceId: workspaceId, userId } = row.value;
  await deleteOAuthGrants(adapter, [
    { field: "clientId", value: clientId },
    { field: "userId", value: userId },
    { field: "referenceId", value: workspaceId },
  ]);

  return { clientId, userId, workspaceId };
};

/**
 * Notes that someone approved an app, which `pruneUnusedOAuthClients` must then keep. A client row
 * starts with both of its dates the same.
 */
const markOAuthClientUsed = async (
  adapter: Pick<AuthContext["adapter"], "updateMany">,
  clientId: string,
): Promise<void> => {
  const now = await Effect.runPromise(DateTime.now);
  await adapter.updateMany({
    model: "oauthClient",
    update: { updatedAt: DateTime.toDate(now) },
    where: [{ field: "clientId", value: clientId }],
  });
};

const invalidGrant = () =>
  new APIError("BAD_REQUEST", {
    error: "invalid_grant",
    error_description: "This access was revoked or has no workspace. Connect to Peal again.",
  });

/**
 * Binds each OAuth grant to the workspace the user picks at consent. Register it after
 * `oauthProvider`, whose hook verifies the signed authorization request these hooks read.
 */
export const oauthGrants = (store: OperationalStoreShape) =>
  ({
    endpoints: {
      /** What the consent page shows, read from the signed request and not from the page's URL. */
      oauth2ConsentDetails: createAuthEndpoint(
        "/oauth2/consent-details",
        { method: "POST", use: [sessionMiddleware] },
        async (context) => {
          const request = await getOAuthProviderState();
          const query = new URLSearchParams(request?.query ?? "");
          const clientId = query.get("client_id") ?? "";
          const client = decodeClientRow(
            await context.context.adapter.findOne<object>({
              model: "oauthClient",
              where: [{ field: "clientId", value: clientId }],
            }),
          );
          if (Option.isNone(client) || client.value.disabled === true) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_AUTHORIZATION_REQUEST",
              message: "This authorization link is no longer valid. Start again from the app.",
            });
          }

          const [memberships, workspaceApp] = await Promise.all([
            Effect.runPromise(store.listMembershipsForUser(context.context.session.user.id)),
            Effect.runPromise(store.findOAuthAppByClientId(clientId)),
          ]);

          return context.json({
            clientName: displayClientName(client.value.name, clientId),
            redirectHost: redirectHostOf(query.get("redirect_uri") ?? ""),
            scopes: splitScopes(query.get("scope") ?? ""),
            selfRegistered: workspaceApp === null,
            workspaceIds: memberships
              .filter((membership) => membership.role === "owner")
              .map((membership) => membership.workspaceId)
              .filter((id) => workspaceApp === null || workspaceApp.workspaceId === id),
          });
        },
      ),
    },
    hooks: {
      before: [
        {
          handler: createAuthMiddleware(async (context) => {
            const request = await getOAuthProviderState();
            const session = await getSessionFromCtx(context);
            // Refusing access needs no workspace. Better Auth rejects the other two cases itself.
            if (!isApprovalBody(context.body) || request === null || session === null) {
              return;
            }

            const choice = decodeWorkspaceChoice(context.body);
            if (Option.isNone(choice)) {
              throw new APIError("BAD_REQUEST", {
                code: "WORKSPACE_REQUIRED",
                message: "Choose the workspace this app can use.",
              });
            }

            const workspaceId = choice.value.workspace_id;
            const clientId = new URLSearchParams(request.query).get("client_id") ?? "";
            const [membership, workspaceApp] = await Promise.all([
              Effect.runPromise(store.getMembership(workspaceId, session.user.id)),
              Effect.runPromise(store.findOAuthAppByClientId(clientId)),
            ]);
            if (
              membership === null ||
              membership.role !== "owner" ||
              (workspaceApp !== null && workspaceApp.workspaceId !== workspaceId)
            ) {
              throw new APIError("FORBIDDEN", {
                code: "WORKSPACE_NOT_ALLOWED",
                message: "Only workspace owners can authorize apps for this workspace.",
              });
            }

            await markOAuthClientUsed(context.context.adapter, clientId);
            await chosenWorkspace.set(workspaceId);
          }),
          matcher: (context) => context.path === "/oauth2/consent",
        },
        {
          handler: createAuthMiddleware(async (context) => {
            const body = decodeRefreshBody(context.body);
            if (Option.isNone(body)) {
              return;
            }

            // Better Auth stores refresh tokens as unpadded base64url SHA-256 digests.
            const digest = await Effect.runPromise(sha256Hex(body.value.refresh_token));
            const token = decodeRefreshTokenRow(
              await context.context.adapter.findOne<object>({
                model: "oauthRefreshToken",
                where: [
                  { field: "token", value: Buffer.from(digest, "hex").toString("base64url") },
                ],
              }),
            );
            if (Option.isNone(token)) {
              return;
            }

            const grant = await findOAuthGrant(context.context.adapter, {
              clientId: token.value.clientId,
              issuedAtMs: toMs(token.value.createdAt),
              userId: token.value.userId,
              workspaceId: token.value.referenceId,
            });
            if (
              grant === null ||
              (await Effect.runPromise(
                store.getMembership(grant.workspaceId, token.value.userId),
              )) === null
            ) {
              throw invalidGrant();
            }
          }),
          matcher: (context) => context.path === "/oauth2/token",
        },
      ],
    },
    id: "peal-oauth-grants",
  }) satisfies BetterAuthPlugin;
