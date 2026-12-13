import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import {
  Forbidden,
  IdempotencyKeyReused,
  InvalidCursor,
  Unauthenticated,
} from "peal-contract/Errors";
import {
  CustomerWorkspaceNotFound,
  defaultPartnerWorkspacePageSize,
  ExternalIdInUse,
  SlugInUse,
} from "peal-contract/PartnerWorkspacesGroup";
import { PublicApi } from "peal-contract/PublicApi";
import type { PartnerScope } from "peal-domain-access/Partner/Scope";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  createPartnerWorkspace,
  listPartnerWorkspaces,
  offboardPartnerWorkspace,
} from "../Access/PartnerRoutes.ts";
import { Authenticator } from "../Auth/Authenticator.ts";
import { idempotency } from "./Domain.ts";

const Cursor = Schema.StringFromBase64Url;
const encodeCursor = (id: string) => Schema.encodeEffect(Cursor)(id).pipe(Effect.orDie);
const decodeCursor = Schema.decodeUnknownOption(Cursor);

/** Authenticates a partner key holding `scope`, failing with contract 401/403 otherwise. */
const requirePartnerScope = Effect.fn(function* (headers: Headers.Headers, scope: PartnerScope) {
  const authenticator = yield* Authenticator;
  const caller = yield* authenticator
    .partnerKey(headers)
    .pipe(Effect.mapError(() => Unauthenticated.make({})));
  if (!caller.scopes.includes(scope)) {
    return yield* Forbidden.make({ reason: "missingPermission", permission: scope });
  }

  return caller;
});

/** Public API `/api/v1/partner/workspaces`: SDK-typed customer workspace CRUD over PartnerRoutes helpers. */
export const PartnerWorkspacesGroupLive = HttpApiBuilder.group(
  PublicApi,
  "partnerWorkspaces",
  (handlers) =>
    Effect.succeed(
      handlers
        .handle(
          "list",
          Effect.fn(function* ({ query, request }) {
            const caller = yield* requirePartnerScope(request.headers, "workspaces:read");
            const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
            if (decoded !== undefined && decoded._tag === "None") {
              return yield* InvalidCursor.make({});
            }
            const after = decoded?._tag === "Some" ? decoded.value : undefined;
            const limit = query.limit ?? defaultPartnerWorkspacePageSize;
            const { items, nextAfter } = yield* listPartnerWorkspaces(caller, { after, limit });

            return {
              items,
              nextCursor: nextAfter === null ? null : yield* encodeCursor(nextAfter),
            };
          }),
        )
        .handle(
          "create",
          Effect.fn(function* ({ headers, payload, request }) {
            const caller = yield* requirePartnerScope(request.headers, "workspaces:write");
            const keys = yield* idempotency(
              caller.partnerId,
              "partnerWorkspaces.create",
              headers["idempotency-key"],
              payload,
            );
            let workspaceId: WorkspaceId | undefined;
            if (headers["idempotency-key"] !== undefined) {
              const rawWorkspaceId = yield* keys.idOf("workspace");
              workspaceId = WorkspaceId.make(rawWorkspaceId);
            }

            return yield* createPartnerWorkspace(caller, {
              name: payload.name,
              externalId: payload.externalId ?? null,
              slug: payload.slug === undefined ? undefined : Slug.make(payload.slug),
              workspaceId,
              commandId: keys.commandId,
            }).pipe(
              Effect.catch(
                (error): Effect.Effect<never, ExternalIdInUse | SlugInUse | IdempotencyKeyReused> =>
                  Match.value(error).pipe(
                    Match.tags({
                      ExternalIdTaken: (e) =>
                        Effect.fail(ExternalIdInUse.make({ workspaceId: e.workspaceId })),
                      SlugTaken: () => Effect.fail(SlugInUse.make({})),
                      CommandIdReused: () => Effect.fail(IdempotencyKeyReused.make({})),
                      WorkspaceExists: () => Effect.fail(IdempotencyKeyReused.make({})),
                    }),
                    Match.orElse((e) => Effect.die(e)),
                  ),
              ),
            );
          }),
        )
        .handle(
          "remove",
          Effect.fn(function* ({ headers, params, request }) {
            const caller = yield* requirePartnerScope(request.headers, "workspaces:delete");
            const workspaceId = WorkspaceId.make(params.workspaceId);
            const keys = yield* idempotency(
              caller.partnerId,
              "partnerWorkspaces.remove",
              headers["idempotency-key"],
              {},
              workspaceId,
            );
            return yield* offboardPartnerWorkspace(caller, workspaceId, keys.commandId).pipe(
              Effect.catch(
                (error): Effect.Effect<never, CustomerWorkspaceNotFound | IdempotencyKeyReused> =>
                  Match.value(error).pipe(
                    Match.tags({
                      CustomerNotFound: () =>
                        Effect.fail(CustomerWorkspaceNotFound.make({ workspaceId })),
                      CommandIdReused: () => Effect.fail(IdempotencyKeyReused.make({})),
                    }),
                    Match.orElse((e) => Effect.die(e)),
                  ),
              ),
            );
          }),
        ),
    ),
);
