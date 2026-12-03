import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { InvalidDateRange } from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { contentTypes, exportLines } from "../Analytics/Export.ts";
import { answer, atSurface, workspaceOf } from "./Domain.ts";
import { PublicMiddlewareLive } from "./Middleware.ts";

const invalidRange = ({ maxDays }: { readonly maxDays: number }) =>
  InvalidDateRange.make({
    message: `The range of days must run forwards and cover ${maxDays} days at most.`,
  });

/**
 * The analytics group: `GET /api/v1/analytics/export`, a workspace's
 * report as a file, read through the analytics member Api with the
 * caller's own headers, so the model judges it as any read. The file is
 * read whole before it is answered, so a refusal is an error of the
 * contract and never a file cut short.
 */
const Group = HttpApiBuilder.group(PublicApi, "analytics", (handlers) =>
  Effect.succeed(
    handlers.handle(
      "export",
      Effect.fn(function* ({ headers, query, request }) {
        yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const { kind, format, from, to } = query;
        const read = yield* Stream.runCollect(
          exportLines(kind, format, { from, to }, atSurface("api", request.headers)),
        ).pipe(answer({ InvalidRange: invalidRange }));
        return HttpServerResponse.text(read.join(""), {
          contentType: contentTypes[format],
          headers: {
            "cache-control": "private, no-store",
            "content-disposition": `attachment; filename="analytics-${kind}-${from}-${to}.${format}"`,
          },
        });
      }),
    ),
  ),
);

/** The analytics group, with the middlewares the public API declares. */
export const AnalyticsGroupLive = Group.pipe(Layer.provide(PublicMiddlewareLive));
