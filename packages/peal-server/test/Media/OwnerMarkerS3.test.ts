import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { memoryFolderRecord } from "../../src/Media/FolderRecord.ts";
import { MarkerStore, s3MarkerStore } from "../../src/Media/OwnerMarker.ts";
import { Ownership, ownershipWith } from "../../src/Media/Ownership.ts";

const body = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

const failed = (code: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>synthetic</Message></Error>`;

/**
 * One object of an S3-compatible store behind Cloudflare's edge, as R2
 * answers: `GetObject` gives the ETag weakened (`W/"…"`, the edge
 * compresses the JSON), `PutObject` and `HeadObject` the strong one, and
 * a conditional write compares strongly, so `If-Match: W/"…"` never holds.
 */
const weakeningStore = Effect.acquireRelease(
  Effect.promise(async () => {
    let object: { readonly text: string; readonly tag: string } | undefined;
    let versions = 0;
    const server = createServer(async (request, response) => {
      const text = await body(request);
      if (request.method === "GET" || request.method === "HEAD") {
        if (object === undefined) {
          response.writeHead(404, { "content-type": "application/xml" });
          response.end(request.method === "GET" ? failed("NoSuchKey") : "");
          return;
        }
        const tag = request.method === "GET" ? `W/${object.tag}` : object.tag;
        response.writeHead(200, { "content-type": "application/json", etag: tag });
        response.end(request.method === "GET" ? object.text : "");
        return;
      }
      if (request.method === "PUT") {
        const ifNoneMatch = request.headers["if-none-match"];
        const ifMatch = request.headers["if-match"];
        const refused =
          (ifNoneMatch === "*" && object !== undefined) ||
          (ifMatch !== undefined && (object === undefined || ifMatch !== object.tag));
        if (refused) {
          response.writeHead(412, { "content-type": "application/xml" });
          response.end(failed("PreconditionFailed"));
          return;
        }
        object = { text, tag: `"v${++versions}"` };
        response.writeHead(200, { etag: object.tag });
        response.end();
        return;
      }
      response.writeHead(405);
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }),
  ({ server }) =>
    Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
);

const cluster = { system: "7300000000000000001", timeline: 1 };

describe("the owner marker on a store that weakens the ETag it reads with (R2)", () => {
  it.effect("is replaced over the version read, so a stage's claim takes a foreign folder", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* weakeningStore;
        const markers = s3MarkerStore({
          endpoint: store.url,
          publicEndpoint: store.url,
          bucket: "peal-media",
          region: "auto",
          accessKeyId: Redacted.make("synthetic-access-key"),
          secretAccessKey: Redacted.make("synthetic-secret-key"),
          prefix: "stage/",
        });
        // A dropped database's marker, as a recreated stage finds it.
        yield* Effect.flatMap(MarkerStore, (marker) =>
          marker.create({ id: "dropped-database", epoch: 4, ...cluster }),
        ).pipe(Effect.provide(markers));
        const record = memoryFolderRecord(cluster);
        const layer = ownershipWith(Option.some("2026-12-01")).pipe(
          Layer.provideMerge(Layer.mergeAll(record.layer, markers)),
        );
        const verdict = yield* Effect.flatMap(Ownership, (ownership) => ownership.check).pipe(
          Effect.provide(layer),
        );
        assert.strictEqual(verdict._tag, "Owned");
        const written = yield* Effect.flatMap(MarkerStore, (marker) => marker.read).pipe(
          Effect.provide(markers),
        );
        assert.deepStrictEqual(
          Option.map(
            Option.flatMap(written, (it) => it.marker),
            (marker) => marker.claim,
          ),
          Option.some("2026-12-01"),
        );
      }),
    ),
  );
});
