import { ActivityApi } from "peal-activity/ActivityApi.api";
import { defaultActivityPageSize } from "peal-activity/Log/ActivityList.query";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { ConsistencyTimeout, InvalidCursor, MissingPermission, RpcClientError, Unauthorized, workspaceOf } from "./Domain.ts";
import { PublicApi } from "./PublicApi.ts";

/** The workspace activity group: the activity Api's list, in the contract's shapes. */
export const ActivityGroupLive = HttpApiBuilder.group(PublicApi, "workspace.activity", (handlers) =>
  Effect.gen(function* () {
    const activity = yield* ActivityApi.Client;
    return handlers.handle(
      "list",
      Effect.fn(function* ({ headers, query, request }) {
        // A 401 without a credential, as the other groups answer, before the model is asked.
        yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const page = yield* activity
          .ActivityList(
            {
              ...(query.actor === undefined ? {} : { actor: query.actor }),
              ...(query.operation === undefined ? {} : { operation: query.operation }),
            },
            {
              headers: request.headers,
              take: query.limit ?? defaultActivityPageSize,
              ...(query.cursor === undefined ? {} : { after: query.cursor }),
            },
          )
          .pipe(Effect.catchTags({ Unauthorized, MissingPermission, InvalidCursor, RpcClientError, ConsistencyTimeout }));
        return {
          items: page.entries.map(({ workspaceId: _, day: __, ...entry }) => entry),
          nextCursor: page.cursor,
        };
      }),
    );
  }),
);
