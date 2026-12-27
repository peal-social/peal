import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import type { MediaAssetRecord } from "../src/db/OperationalStore.ts";
import { makeMediaServer, seedWorkspaceWithKey, withS3 } from "./media-harness.ts";

const assetOf = (workspaceId: string): MediaAssetRecord => ({
  byteSize: 2048,
  contentType: "image/png",
  createdAtIso: "2026-12-20T00:00:00.000Z",
  fileName: "approved.png",
  mediaAssetId: "med_first",
  objectKey: `workspaces/${workspaceId}/media/med_first/approved.png`,
  publicUrl: `https://cdn.peal.example/workspaces/${workspaceId}/media/med_first/approved.png`,
  workspaceId,
});

describe("a media id is never given to another file", () => {
  for (const strictDomainSync of [true, false]) {
    it.live(
      `reserve, delete and resend leave the id without a file (strict sync ${String(strictDomainSync)})`,
      () =>
        Effect.gen(function* () {
          const server = yield* makeMediaServer({ config: { ...withS3, strictDomainSync } });
          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const { apiKey, wsId } = yield* seedWorkspaceWithKey({
              scopes: ["workspace:read", "workspace:write"],
              workspaceId: `ws_reuse_${String(strictDomainSync)}`,
            });
            const asset = assetOf(wsId);
            yield* store.saveMediaAsset(asset);
            const send = (
              command: string,
              {
                commandId,
                input,
              }: { readonly commandId: string; readonly input: Record<string, string | number> },
            ) =>
              server
                .request(`/v1/${command}`, {
                  body: {
                    commandId,
                    consistency: "strong",
                    input: { ...input, workspaceId: wsId },
                  },
                  key: apiKey,
                  method: "POST",
                })
                .pipe(Effect.map((response) => response.status));
            const reserve = (commandId: string, storageKey: string) =>
              send("ReserveMediaUpload", {
                commandId,
                input: {
                  byteSize: 9,
                  contentType: "image/png",
                  fileName: "other.png",
                  mediaId: "med_first",
                  storageKey,
                },
              });
            const otherKey = `workspaces/${wsId}/media/med_second/other.png`;

            const current = store.getMediaAsset(wsId, "med_first");

            // Another file's key is refused before the command is accepted.
            const swapped = yield* reserve("c1", otherKey);
            const afterSwap = yield* current;
            expect(swapped).toBe(403);
            expect(afterSwap).toEqual(asset);

            // The upload's own key is accepted, and names the same file again.
            const same = yield* reserve("c2", asset.objectKey);
            const deleted = yield* send("DeleteMediaAsset", {
              commandId: "d1",
              input: { mediaId: "med_first" },
            });
            const afterDelete = yield* current;
            expect([same, deleted, afterDelete]).toEqual([200, 200, null]);

            yield* reserve("c1", otherKey);
            yield* reserve("c2", asset.objectKey);
            const afterResend = yield* current;
            const listed = yield* store.listMediaAssets(wsId);
            const saved = yield* store.saveMediaAsset(asset);
            expect([afterResend, listed, saved]).toEqual([null, [], "exists"]);
          }).pipe(Effect.provide(server.services));
        }).pipe(Effect.scoped),
    );
  }
});
