import { assert, describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Fiber, Ref } from "effect";
import { TestClock } from "effect/testing";
import { AltTextTooLong } from "peal-domain-media/Asset/AltTextTooLong.rejection";
import { AssetNotFound } from "peal-domain-media/Asset/AssetNotFound.rejection";
import { AssetExpired, AssetRejected } from "peal-domain-media/Asset/CompleteUpload.command";
import {
  StorageFull,
  TooLarge,
  UnsupportedType,
} from "peal-domain-media/Asset/CreateUpload.command";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { MediaApi } from "#api/domain.ts";
import { UnknownOutcome } from "#api/unknown-outcome.ts";
import { Transfer } from "#media/transfer.ts";
import { failureOf, uploadApiOf } from "#media/upload-api.ts";
import { UploadFailed } from "#media/upload-failed.ts";
import { uploadFile } from "#media/upload-file.ts";

const assetId = MediaAssetId.make("synthetic-file");
const workspaceId = "ws_00000000000000000000000000000001";
const createdAt = DateTime.makeUnsafe("2026-06-15T07:00:00Z");

describe("failureOf", () => {
  it.each([
    [UnsupportedType.make({ contentType: "image/svg+xml" }), "unsupportedType"],
    [AssetRejected.make({ assetId, reason: "sizeMismatch" }), "rejectedSize"],
    [AssetRejected.make({ assetId, reason: "typeMismatch" }), "rejectedType"],
    [AssetExpired.make({ assetId }), "linkExpired"],
    [AssetNotFound.make({ assetId }), "unexpected"],
    [{ _tag: "Busy" }, "busy"],
    [{ _tag: "RateLimited" }, "busy"],
    [{ _tag: "RpcClientError" }, "network"],
    [new UnknownOutcome({ commandId: "synthetic" }), "network"],
    [{ _tag: "SomethingNew" }, "unexpected"],
  ] as const)("explains %o as %s", (answer, reason) => {
    expect(failureOf(answer)).toStrictEqual(UploadFailed.make({ reason }));
  });

  it("explains the session's refusals", () => {
    expect(failureOf({ _tag: "MissingPermission" }).reason).toBe("forbidden");
    expect(failureOf({ _tag: "Unauthorized" }).reason).toBe("signedOut");
  });

  it("gives the limit a file, the storage or a description went past", () => {
    expect(
      failureOf(
        TooLarge.make({
          byteSize: 20000000,
          kind: "image",
          maxByteSize: 16777216,
        }),
      ),
    ).toStrictEqual(UploadFailed.make({ limit: 16777216, reason: "tooLarge" }));
    expect(failureOf(AltTextTooLong.make({ length: 2100, maxLength: 2000 }))).toStrictEqual(
      UploadFailed.make({ limit: 2000, reason: "altTextTooLong" }),
    );
    expect(
      failureOf(
        StorageFull.make({
          allowance: 500000000,
          requested: 30000000,
          used: 480000000,
        }),
      ),
    ).toStrictEqual(UploadFailed.make({ limit: 500000000, reason: "storageFull" }));
  });
});

describe("uploadApiOf CompleteUpload resilience", () => {
  it.effect(
    "preserves the completed asset and reuses commandId when CompleteUpload hits UnknownOutcome",
    () =>
      Effect.gen(function* () {
        const commandIds = yield* Ref.make<readonly (string | undefined)[]>([]);
        const deleted = yield* Ref.make<readonly string[]>([]);

        const client = {
          CompleteUpload: (_input: unknown, options?: { readonly commandId?: string }) =>
            Ref.update(commandIds, (all) => [...all, options?.commandId]).pipe(
              Effect.andThen(Effect.fail({ _tag: "RpcClientError" })),
            ),
          CreateUpload: () => Effect.succeed({ status: "pending" }),
          DeleteAsset: (input: { readonly assetId: string }) =>
            Ref.update(deleted, (all) => [...all, input.assetId]).pipe(Effect.asVoid),
          Details: {
            get: () => Effect.succeed(null),
          },
          Target: () =>
            Effect.succeed({
              _tag: "Single" as const,
              request: {
                expiresAt: createdAt,
                headers: { "content-type": "video/mp4" },
                method: "PUT" as const,
                url: "https://store.example.test/file",
              },
            }),
        } as unknown as (typeof MediaApi.Client)["Service"];

        const transfer = Transfer.of({
          put: () => Effect.void,
        });

        const fiber = yield* uploadFile(
          uploadApiOf(client, workspaceId),
          new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" }),
          {
            altText: "",
            events: {
              onCompleting: () => {},
              onPrepared: () => {},
              onProgress: () => {},
            },
          },
        ).pipe(Effect.provideService(Transfer, transfer), Effect.forkChild);

        yield* TestClock.adjust("10 minutes");

        const failure = yield* fiber.pipe(Fiber.join, Effect.flip);
        const ids = yield* Ref.get(commandIds);

        assert.deepStrictEqual(failure, UploadFailed.make({ reason: "network" }));
        assert.deepStrictEqual(yield* Ref.get(deleted), []);
        assert.isAbove(ids.length, 3);
        assert.strictEqual(new Set(ids).size, 1);
      }),
  );

  it.effect(
    "retries RateLimited CompleteUpload via completeRetrySchedule and succeeds without discarding",
    () =>
      Effect.gen(function* () {
        const attempts = yield* Ref.make(0);
        const deleted = yield* Ref.make<readonly string[]>([]);

        const client = {
          CompleteUpload: () =>
            Ref.updateAndGet(attempts, (count) => count + 1).pipe(
              Effect.flatMap((count) =>
                count <= 2
                  ? Effect.fail({ _tag: "RateLimited" })
                  : Effect.succeed({ probe: null, status: "ready" }),
              ),
            ),
          CreateUpload: () => Effect.succeed({ status: "pending" }),
          DeleteAsset: (input: { readonly assetId: string }) =>
            Ref.update(deleted, (all) => [...all, input.assetId]).pipe(Effect.asVoid),
          Details: {
            get: () =>
              Effect.succeed({
                aiGenerated: false,
                altText: null,
                byteSize: 4,
                contentType: "video/mp4",
                createdAt,
                fileName: null,
                holders: [],
                kind: "video",
                metadata: null,
                probe: null,
                probeFinal: false,
                rejection: null,
                status: "ready",
                workspaceId,
              }),
          },
          Target: () =>
            Effect.succeed({
              _tag: "Single" as const,
              request: {
                expiresAt: createdAt,
                headers: { "content-type": "video/mp4" },
                method: "PUT" as const,
                url: "https://store.example.test/file",
              },
            }),
        } as unknown as (typeof MediaApi.Client)["Service"];

        const transfer = Transfer.of({
          put: () => Effect.void,
        });

        const fiber = yield* uploadFile(
          uploadApiOf(client, workspaceId),
          new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" }),
          {
            altText: "",
            events: {
              onCompleting: () => {},
              onPrepared: () => {},
              onProgress: () => {},
            },
          },
        ).pipe(Effect.provideService(Transfer, transfer), Effect.forkChild);

        yield* TestClock.adjust("1 minute");

        const media = yield* Fiber.join(fiber);

        assert.strictEqual(media.status, "ready");
        assert.strictEqual(yield* Ref.get(attempts), 3);
        assert.deepStrictEqual(yield* Ref.get(deleted), []);
      }),
  );
});
