import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { MediaStorage, MediaStorageLive } from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { S3_BUCKET, withS3 } from "./media-harness.ts";

const erased = WorkspaceId.make("ws_erased");

const keyOf = (name: string) => `workspaces/${erased}/media/${name}/clip.mp4`;

const xml = { "content-type": "application/xml" };

/** Lists two unfinished uploads, one a page, and records what storage was asked in order. */
const makeStorage = (abortStatus: number) => {
  const asked: string[] = [];
  const listing = (upload: string, next: string) => ({
    body: `<?xml version="1.0"?><ListMultipartUploadsResult><Bucket>${S3_BUCKET}</Bucket>${next}<Upload><Key>${keyOf(upload)}</Key><UploadId>mpu-${upload}</UploadId></Upload></ListMultipartUploadsResult>`,
    headers: xml,
    status: 200,
  });
  const http = PublicHttpFake((request) => {
    const url = new URL(request.url);
    const query = new Map([
      ...url.searchParams,
      ...request.urlParams.params.map(
        ([name, value]) => [name, Redacted.isRedacted(value) ? "" : value] as const,
      ),
    ]);
    if (request.method === "DELETE") {
      asked.push(`abort ${decodeURIComponent(url.pathname)} ${query.get("uploadId") ?? ""}`);

      return abortStatus === 204
        ? { status: 204 }
        : {
            body: `<?xml version="1.0"?><Error><Code>${abortStatus === 404 ? "NoSuchUpload" : "AccessDenied"}</Code></Error>`,
            headers: xml,
            status: abortStatus,
          };
    }
    if (query.has("uploads")) {
      const after = query.get("key-marker");
      asked.push(`uploads ${query.get("prefix") ?? ""} after ${after ?? "nothing"}`);

      return after === undefined
        ? listing(
            "one",
            `<IsTruncated>true</IsTruncated><NextKeyMarker>${keyOf("one")}</NextKeyMarker><NextUploadIdMarker>mpu-one</NextUploadIdMarker>`,
          )
        : listing("two", "<IsTruncated>false</IsTruncated>");
    }
    asked.push(`files ${query.get("prefix") ?? ""}`);

    return {
      body: `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`,
      headers: xml,
      status: 200,
    };
  });

  return { asked, http };
};

const erase = (storage: ReturnType<typeof makeStorage>) =>
  Effect.gen(function* () {
    const media = yield* MediaStorage;
    const { client } = yield* PublicHttp;

    return yield* media.deleteWorkspaceMedia(erased, client);
  }).pipe(
    Effect.provide([MediaStorageLive.pipe(Layer.provide(ServerConfigTest(withS3))), storage.http]),
  );

describe("erasing a workspace while someone uploads in parts", () => {
  const prefix = `workspaces/${erased}/`;
  const abort = (upload: string) => `abort /${S3_BUCKET}/${keyOf(upload)} mpu-${upload}`;

  it.effect("drops the parts of every unfinished upload before it deletes the files", () =>
    Effect.gen(function* () {
      const storage = makeStorage(204);
      yield* erase(storage);

      expect(storage.asked).toEqual([
        `uploads ${prefix} after nothing`,
        abort("one"),
        `uploads ${prefix} after ${keyOf("one")}`,
        abort("two"),
        `files ${prefix}`,
      ]);
    }),
  );

  it.effect("goes on when an upload ended meanwhile, and fails when storage refuses", () =>
    Effect.gen(function* () {
      const gone = makeStorage(404);
      yield* erase(gone);
      expect(gone.asked.at(-1)).toBe(`files ${prefix}`);

      const refusing = makeStorage(403);
      const failure = yield* Effect.flip(erase(refusing));
      expect(failure._tag).toBe("MediaStorageError");
    }),
  );
});
