import { afterAll, assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { keyOf } from "peal-domain-media/Asset/Key";
import { Signer } from "peal-domain-media/Systems/Signer";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type S3Settings, s3Signer } from "../../src/Media/S3Bucket.ts";
import { emptyPrefix, liveSettings } from "../Media/live.ts";
import { unique } from "./support.ts";

// Made-up credentials: signing computes, and calls nothing.
const offline: S3Settings = {
  endpoint: "http://127.0.0.1:18333",
  publicEndpoint: "http://127.0.0.1:18333",
  bucket: "peal-media",
  region: "us-east-1",
  accessKeyId: Redacted.make("synthetic-access-key"),
  secretAccessKey: Redacted.make("synthetic-secret-key"),
  prefix: "tests/",
};

const later = DateTime.makeUnsafe(Date.now() + 10 * 60 * 1000);

describe("the S3 signer", () => {
  it.live("a single PUT signs the type, the exact length and if-none-match, under the prefix", () =>
    Effect.gen(function* () {
      const signer = yield* Signer;
      const key = keyOf(WorkspaceId.make("ws-1"), MediaAssetId.make("asset-1"), "image/png");
      const signed = yield* signer.upload({
        key,
        contentType: "image/png",
        byteSize: 1234,
        expiresAt: later,
      });
      const url = new URL(signed.url);
      assert.strictEqual(signed.method, "PUT");
      assert.strictEqual(url.pathname, "/peal-media/tests/media/ws-1/asset-1.png");
      assert.isString(url.searchParams.get("X-Amz-Signature"));
      const headers = Object.fromEntries(
        Object.entries(signed.headers).map(([name, value]) => [name.toLowerCase(), value]),
      );
      assert.deepInclude(headers, {
        "content-type": "image/png",
        "content-length": "1234",
        "if-none-match": "*",
      });
      const expires = Number(url.searchParams.get("X-Amz-Expires"));
      assert.isTrue(expires > 500 && expires <= 600, String(expires));
    }).pipe(Effect.provide(s3Signer(offline))),
  );

  it.live("a GET is a bare signed URL", () =>
    Effect.gen(function* () {
      const signer = yield* Signer;
      const key = keyOf(WorkspaceId.make("ws-1"), MediaAssetId.make("asset-1"), "image/png");
      const signed = yield* signer.download({ key, expiresAt: later });
      assert.strictEqual(signed.method, "GET");
      assert.isString(new URL(signed.url).searchParams.get("X-Amz-Signature"));
    }).pipe(Effect.provide(s3Signer(offline))),
  );
});

/**
 * The signer against a real S3-compatible store, when `PEAL_TEST_S3_ENDPOINT`
 * names one (`test/Media/live.ts`: the development stack's SeaweedFS, or a
 * real bucket under a prefix of the run's own, emptied after). Skipped
 * otherwise.
 */
const live = Option.getOrUndefined(liveSettings);

afterAll(async () => {
  if (live !== undefined) await Effect.runPromise(emptyPrefix(live));
});

describe.skipIf(live === undefined)("the S3 bucket (PEAL_TEST_S3_ENDPOINT)", () => {
  {
    it.live("a file sent to its signed URL is stored once, and read back from its signed GET", () =>
      Effect.gen(function* () {
        const signer = yield* Signer;
        const key = keyOf(
          WorkspaceId.make(`ws-${unique()}`),
          MediaAssetId.make("asset-1"),
          "image/png",
        );
        const bytes = new Uint8Array([1, 2, 3, 4]);
        const signed = yield* signer.upload({
          key,
          contentType: "image/png",
          byteSize: bytes.byteLength,
          expiresAt: later,
        });
        const sent = yield* Effect.promise(() =>
          fetch(signed.url, { method: "PUT", headers: signed.headers, body: bytes }),
        );
        assert.strictEqual(sent.status, 200);
        // A second PUT to the same key is refused: the signature binds `if-none-match: *`.
        const again = yield* Effect.promise(() =>
          fetch(signed.url, { method: "PUT", headers: signed.headers, body: bytes }),
        );
        assert.strictEqual(again.status, 412);
        const read = yield* signer.download({ key, expiresAt: later });
        const fetched = yield* Effect.promise(() =>
          fetch(read.url).then((response) => response.arrayBuffer()),
        );
        assert.deepStrictEqual(new Uint8Array(fetched), bytes);
      }).pipe(Effect.provide(s3Signer(live ?? offline))),
    );
  }
});
