import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import type { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import { PartsNotOpen } from "peal-domain-media/Asset/Target.query";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeWorkspaceRestCommandsLayer } from "../src/sync/rest.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-media");
const studio: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("studio"),
  role: "owner",
  twoStepRequired: false,
};

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: "user-media",
          email: "alex@example.com",
          name: "Alex",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("MediaScreen live workflows", () => {
  it.effect(
    "loads media library with storage badge, only fetches Download when ready, handles unsafe download URL, saves alt text, toggles AI flag, blocks held delete, and deletes unheld assets",
    () =>
      Effect.gen(function* () {
        const readyId = MediaAssetId.make("asset-ready-01");
        const pendingId = MediaAssetId.make("asset-pend-02");
        const unsafeId = MediaAssetId.make("asset-unsafe-03");
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");

        let rows: Array<AssetRow> = [
          {
            assetId: readyId,
            workspaceId: wsId,
            contentType: "image/png",
            byteSize: 2_048_000,
            status: "ready",
            aiGenerated: false,
            createdAt: when,
          },
          {
            assetId: pendingId,
            workspaceId: wsId,
            contentType: "video/mp4",
            byteSize: 10_485_760,
            status: "pending",
            aiGenerated: true,
            createdAt: when,
          },
          {
            assetId: unsafeId,
            workspaceId: wsId,
            contentType: "image/jpeg",
            byteSize: 512_000,
            status: "ready",
            aiGenerated: false,
            createdAt: when,
          },
        ];

        const downloadRequests: Array<string> = [];
        let savedAlt: string | null = null;
        let aiMarked: boolean | null = null;
        let deletedId: string | null = null;

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          mediaClient: {
            List: (input: { readonly kind?: string | undefined }) =>
              Effect.succeed({
                entries:
                  input.kind === undefined
                    ? rows
                    : rows.filter((row) =>
                        input.kind === "image"
                          ? row.contentType.startsWith("image/")
                          : row.contentType.startsWith("video/"),
                      ),
                cursor: null,
              }),
            Usage: {
              snapshot: () => Effect.succeed({ state: { bytes: 12_533_760 }, cursor: 1 }),
              watch: () => Stream.never,
            },
            Details: {
              snapshot: (key: MediaAssetId) => {
                if (key === readyId) {
                  return Effect.succeed({
                    state: {
                      workspaceId: wsId,
                      status: "ready",
                      contentType: "image/png",
                      kind: "image",
                      byteSize: 2_048_000,
                      fileName: "hero-banner.png",
                      altText: savedAlt,
                      aiGenerated: aiMarked ?? false,
                      createdAt: when,
                      probe: null,
                      probeFinal: false,
                      metadata: null,
                      rejection: null,
                      holders: [{ type: "post", id: "post-held-99" }],
                    },
                    cursor: 1,
                  });
                }
                if (key === unsafeId) {
                  return Effect.succeed({
                    state: {
                      workspaceId: wsId,
                      status: "ready",
                      contentType: "image/jpeg",
                      kind: "image",
                      byteSize: 512_000,
                      fileName: "unheld-photo.jpg",
                      altText: null,
                      aiGenerated: false,
                      createdAt: when,
                      probe: null,
                      probeFinal: false,
                      metadata: null,
                      rejection: null,
                      holders: [],
                    },
                    cursor: 1,
                  });
                }
                return Effect.succeed({
                  state: {
                    workspaceId: wsId,
                    status: "pending",
                    contentType: "video/mp4",
                    kind: "video",
                    byteSize: 10_485_760,
                    fileName: "teaser.mp4",
                    altText: null,
                    aiGenerated: true,
                    createdAt: when,
                    probe: null,
                    probeFinal: false,
                    metadata: null,
                    rejection: null,
                    holders: [],
                  },
                  cursor: 1,
                });
              },
              watch: () => Stream.never,
            },
            Download: ({ assetId }: { readonly assetId: MediaAssetId }) => {
              downloadRequests.push(assetId);
              return Effect.succeed({
                assetId,
                contentType: "image/png",
                download: {
                  method: "GET",
                  url:
                    assetId === unsafeId
                      ? "javascript:alert(1)"
                      : "https://media.example.com/signed/hero-banner.png",
                  headers: {},
                  expiresAt: DateTime.makeUnsafe("2099-01-01T00:00:00Z"),
                },
              });
            },
            DescribeAsset: ({ altText }: { readonly altText: string }) => {
              savedAlt = altText.trim() || null;
              return Effect.succeed({
                commandId: "cmd-alt",
                reply: { altText: savedAlt },
                receipt: { stream: `Asset/${readyId}`, version: 2 },
                commits: [{ stream: `Asset/${readyId}`, version: 2 }],
              });
            },
            MarkAiGenerated: ({ aiGenerated }: { readonly aiGenerated: boolean }) => {
              aiMarked = aiGenerated;
              return Effect.succeed({
                commandId: "cmd-ai",
                reply: { aiGenerated },
                receipt: { stream: `Asset/${readyId}`, version: 3 },
                commits: [{ stream: `Asset/${readyId}`, version: 3 }],
              });
            },
            DeleteAsset: ({ assetId }: { readonly assetId: MediaAssetId }) => {
              deletedId = assetId;
              rows = rows.filter((r) => r.assetId !== assetId);
              return Effect.succeed({
                commandId: "cmd-delete",
                reply: undefined,
                receipt: { stream: `Asset/${assetId}`, version: 4 },
                commits: [{ stream: `Asset/${assetId}`, version: 4 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(HtmlLocator.role("heading", { name: "Media" })).toHaveCount(1);
          yield* play.expect(Locator.text("12.0 MB used")).toHaveCount(1);
          // Row selection checkboxes render for every visible asset and surface the contextual SelectionBar
          yield* play.expect(HtmlLocator.role("checkbox")).toHaveCount(3);
          yield* play.click(HtmlLocator.role("checkbox", { name: /ASSET-PE/u }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Clear selection" }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(0);

          // Open pending video first -> Download must NOT be requested for non-ready asset
          yield* play.click(HtmlLocator.role("button", { name: /ASSET-PE/u }));
          yield* play
            .expect(Locator.text("Preview available once processing finishes."))
            .toHaveCount(1);
          expect(downloadRequests).toEqual([]);

          // Open ready image -> Download resolves, safe <img> preview renders, holder disables Delete
          yield* play.click(HtmlLocator.role("button", { name: /ASSET-RE/u }));
          expect(downloadRequests).toEqual([readyId]);
          yield* play.expect(Locator.text("hero-banner.png")).toHaveCount(1);
          yield* play.expect(Locator.tag("img")).toHaveAttributes({
            src: "https://media.example.com/signed/hero-banner.png",
          });
          yield* play
            .expect(HtmlLocator.role("button", { name: "Delete file" }))
            .toHaveAttributes({ disabled: "" });

          // Edit alt text & toggle AI-generated switch
          yield* play.type(HtmlLocator.label("Alternative text"), "Product launch hero banner");
          yield* play.click(HtmlLocator.role("button", { name: "Save alt text" }));
          expect(savedAlt).toBe("Product launch hero banner");

          yield* play.click(HtmlLocator.role("switch", { name: /AI-generated or edited/u }));
          expect(aiMarked).toBe(true);

          // Open unheld asset with unsafe download URL -> shows unavailable fallback (not perpetual Loading…) & deletes cleanly via 2-step confirm
          yield* play.click(HtmlLocator.role("button", { name: /ASSET-UN/u }));
          yield* play.expect(Locator.text("Preview unavailable for this file.")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Delete file" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(deletedId).toBe(unsafeId);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/media" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "uploads media end-to-end, retries PartsNotOpen on Target, and retries failed CompleteUpload without duplicating CreateUpload",
    () =>
      Effect.gen(function* () {
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        let createUploadCalls = 0;
        let targetCalls = 0;
        let putCalls = 0;
        let completeCalls = 0;
        let createdAssetId: MediaAssetId | null = null;

        const fetchImpl: typeof fetch = async () => {
          putCalls += 1;
          return new Response(null, { status: 200 });
        };

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          mediaClient: {
            List: () => Effect.succeed({ entries: [], cursor: null }),
            Usage: {
              snapshot: () => Effect.succeed({ state: { bytes: 0 }, cursor: 0 }),
              watch: () => Stream.never,
            },
            Details: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    workspaceId: wsId,
                    status: "uploaded",
                    contentType: "image/png",
                    kind: "image",
                    byteSize: 12,
                    fileName: "launch.png",
                    altText: "Launch graphic",
                    aiGenerated: false,
                    createdAt: when,
                    probe: null,
                    probeFinal: false,
                    metadata: null,
                    rejection: null,
                    holders: [],
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            CreateUpload: (input: { readonly assetId: MediaAssetId }) => {
              createUploadCalls += 1;
              createdAssetId = input.assetId;
              return Effect.succeed({
                commandId: `cmd-create-${createUploadCalls}`,
                reply: undefined,
                receipt: { stream: `Asset/${input.assetId}`, version: 1 },
                commits: [{ stream: `Asset/${input.assetId}`, version: 1 }],
              });
            },
            Target: ({ assetId }: { readonly assetId: MediaAssetId }) => {
              targetCalls += 1;
              // 1st Target call rejects with PartsNotOpen -> MediaTargetFetcher retries cleanly!
              if (targetCalls === 1) {
                return Effect.fail(PartsNotOpen.make({ assetId }));
              }
              return Effect.succeed({
                _tag: "Single" as const,
                assetId,
                contentType: "image/png",
                byteSize: 12,
                request: {
                  method: "PUT" as const,
                  url: "https://storage.example.com/upload/signed-1",
                  headers: { "content-type": "image/png" },
                  expiresAt: DateTime.makeUnsafe("2099-01-01T00:00:00Z"),
                },
              });
            },
            CompleteUpload: ({ assetId }: { readonly assetId: MediaAssetId }) => {
              completeCalls += 1;
              // 1st CompleteUpload fails transiently -> retry must NOT re-declare or re-PUT!
              if (completeCalls === 1) {
                return Effect.fail({ _tag: "TransientFailure" as const });
              }
              return Effect.succeed({
                commandId: `cmd-complete-${completeCalls}`,
                reply: undefined,
                receipt: { stream: `Asset/${assetId}`, version: 2 },
                commits: [{ stream: `Asset/${assetId}`, version: 2 }],
              });
            },
          },
          restCommandsLayer: makeWorkspaceRestCommandsLayer({ fetchImpl }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.click(
            Locator.inside(
              Locator.tag("header"),
              HtmlLocator.role("button", { name: "Upload file" }),
            ),
          );
          yield* play.expect(HtmlLocator.role("heading", { name: "Upload media" })).toHaveCount(1);

          // Submitting without a file shows validation alert
          yield* play.click(HtmlLocator.role("button", { name: "Upload" }));
          yield* play.expect(Locator.text("Choose a file before uploading.")).toHaveCount(1);

          // Pick file & submit
          const file = new File(["syntheticpng"], "launch.png", { type: "image/png" });
          yield* play.fire(HtmlLocator.label("Choose file"), "change", {
            value: "launch.png",
            files: [file],
          });
          yield* play.type(HtmlLocator.label("Alternative text (optional)"), "Launch graphic");
          yield* play.click(HtmlLocator.role("button", { name: "Upload" }));

          // 1st Target returned PartsNotOpen -> advance 500ms tick to retry and complete PUT
          expect(createUploadCalls).toBe(1);
          expect(targetCalls).toBe(1);
          yield* TestClock.adjust("500 millis");
          expect(targetCalls).toBe(2);
          expect(putCalls).toBe(1);
          expect(completeCalls).toBe(1);
          // 1st CompleteUpload failed transiently -> dialog stays open with error alert
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(1);

          // Clicking Upload again resumes directly at CompleteUpload without duplicating CreateUpload or PUT!
          yield* play.click(HtmlLocator.role("button", { name: "Upload" }));
          expect(createUploadCalls).toBe(1);
          expect(putCalls).toBe(1);
          expect(completeCalls).toBe(2);
          expect(createdAssetId).not.toBeNull();
          // Dialog closes cleanly after completion
          yield* play.expect(HtmlLocator.role("heading", { name: "Upload media" })).toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/media" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );
});
