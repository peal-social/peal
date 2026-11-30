import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { defaultPageSize } from "peal-domain-audit-logs/List.query";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import {
  atSurface,
  ConsistencyTimeout,
  InvalidCursor,
  MissingPermission,
  RpcClientError,
  SecondStepRequired,
  Unauthorized,
  WorkspaceNotFound,
  workspaceOf,
} from "./Domain.ts";
import { PublicApi } from "peal-contract/PublicApi";

/** The audit logs group: the audit logs Api's list, in the public API's shapes. */
export const AuditLogsGroupLive = HttpApiBuilder.group(PublicApi, "auditLogs", (handlers) =>
  Effect.gen(function* () {
    const auditLogs = yield* AuditLogsApi.Client;
    return handlers.handle(
      "list",
      Effect.fn(function* ({ headers, query, request }) {
        // A 401 without a credential, as the other groups answer, before the model is asked.
        yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const page = yield* auditLogs
          .List(
            {
              ...(query.actor === undefined ? {} : { actor: query.actor }),
              ...(query.action === undefined ? {} : { action: query.action }),
            },
            {
              headers: atSurface("api", request.headers),
              take: query.limit ?? defaultPageSize,
              ...(query.cursor === undefined ? {} : { after: query.cursor }),
            },
          )
          .pipe(Effect.catchTags({ Unauthorized, WorkspaceNotFound, SecondStepRequired, MissingPermission, InvalidCursor, RpcClientError, ConsistencyTimeout }));
        return {
          items: page.entries.map(({ workspaceId: _, day: __, ...log }) => log),
          nextCursor: page.cursor,
        };
      }),
    );
  }),
);
