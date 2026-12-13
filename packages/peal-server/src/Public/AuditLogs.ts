import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { InvalidCursor } from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { defaultPageSize } from "peal-domain-audit-logs/List.query";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { answer, atSurface, workspaceOf } from "./Domain.ts";

/** The audit logs group: the audit logs Api's list, in the public API's shapes. */
export const AuditLogsLive = HttpApiBuilder.group(PublicApi, "auditLogs", (handlers) =>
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
          .pipe(answer({ InvalidCursor }));

        return {
          items: page.entries.map(({ workspaceId: _, day: __, ...log }) => log),
          nextCursor: page.cursor,
        };
      }),
    );
  }),
);
