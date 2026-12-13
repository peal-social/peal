import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import type { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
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
    "loads media library with storage badge, only fetches Download when ready, saves alt text, toggles AI flag, and blocks deleting held assets",
    () =>
      Effect.gen(function* () {
        const readyId = MediaAssetId.make("asset-ready-01");
        const pendingId = MediaAssetId.make("asset-pend-02");
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");

        const rows: ReadonlyArray<AssetRow> = [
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
        ];

        const downloadRequests: Array<string> = [];
        let savedAlt: string | null = null;
        let aiMarked: boolean | null = null;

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
              snapshot: (key: MediaAssetId) =>
                Effect.succeed({
                  state:
                    key === readyId
                      ? {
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
                        }
                      : {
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
                }),
              watch: () => Stream.never,
            },
            Download: ({ assetId }: { readonly assetId: MediaAssetId }) => {
              downloadRequests.push(assetId);
              return Effect.succeed({
                assetId,
                contentType: "image/png",
                download: {
                  method: "GET",
                  url: "https://media.example.com/signed/hero-banner.png",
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
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.expect(HtmlLocator.role("heading", { name: "Media" })).toHaveCount(1);
          yield* play.expect(Locator.text("12.0 MB used")).toHaveCount(1);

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
