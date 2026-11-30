import { Range } from "peal-domain-analytics/Range";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { atSurface } from "../Public/Domain.ts";
import { contentTypes, exportLines } from "./Export.ts";

const Query = Schema.Struct({
  kind: Schema.Literals(["posts", "days"]),
  format: Schema.Literals(["csv", "ndjson"]),
  ...Range.fields,
});

const refusalOf = (error: unknown): string | null =>
  typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string" ? error._tag : null;

/**
 * `GET /api/v1/analytics/export?kind=posts|days&format=csv|ndjson&from=&to=`:
 * a workspace's report as a file, read through the analytics member Api with
 * the caller's own headers (session or key, `peal-workspace`), so the model
 * judges it as any read. The file is read whole before it is answered, so a
 * refusal answers 4xx with its tag rather than a file cut short.
 */
export const AnalyticsExportRoute = HttpRouter.add(
  "GET",
  "/api/v1/analytics/export",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const query = Schema.decodeUnknownOption(Query)(
      Object.fromEntries(new URL(request.url, "http://localhost").searchParams),
    );
    if (query._tag === "None") return yield* HttpServerResponse.json({ code: "InvalidRequest" }, { status: 400 });
    const { kind, format, from, to } = query.value;
    const lines = exportLines(kind, format, { from, to }, atSurface("api", request.headers));
    // Read whole before answering, so a refusal is an answer and never a broken file.
    const read = yield* Stream.runCollect(lines);
    return HttpServerResponse.text(read.join(""), {
      contentType: contentTypes[format],
      headers: {
        "cache-control": "private, no-store",
        "content-disposition": `attachment; filename="analytics-${kind}-${from}-${to}.${format}"`,
      },
    });
  }).pipe(
    Effect.catch((error) => {
      const tag = refusalOf(error);
      if (tag === null || tag === "RpcClientError") return Effect.die(error);
      const status = tag.endsWith("NotFound") ? 404 : tag === "MissingPermission" || tag === "Unauthorized" ? 403 : 400;
      return HttpServerResponse.json({ code: tag }, { status });
    }),
  ),
);
