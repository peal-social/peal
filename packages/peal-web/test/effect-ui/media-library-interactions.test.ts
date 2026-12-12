import { assert, describe, it } from "@effect/vitest";
import { DateTime, Deferred, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Component, Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene, TestFiles } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import type { DetailsState } from "peal-domain-media/Asset/Details.view";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MediaUI, UploadMediaAssetCommand } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { pickerAccept } from "#media/content-type.ts";
import { searchDelayMs } from "#media/library-search.ts";
import { UploadFailed } from "#media/upload-failed.ts";
import { MediaPage } from "#pages/media.ts";
import { AppRoute } from "#routes.ts";

const wsId = WorkspaceId.make("ws_00000000000000000000000000000001");
const imageAssetId = MediaAssetId.make("med_00000000000000000000000000000001");
const audioAssetId = MediaAssetId.make("med_00000000000000000000000000000002");

const tr = createTranslator("en");

const imageRow: AssetRow = {
  aiGenerated: false,
  assetId: imageAssetId,
  byteSize: 2 * 1024 * 1024,
  contentType: "image/jpeg",
  createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
  status: "ready",
  workspaceId: wsId,
};

const audioRow: AssetRow = {
  aiGenerated: true,
  assetId: audioAssetId,
  byteSize: 512 * 1024,
  contentType: "audio/mpeg",
  createdAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
  status: "ready",
  workspaceId: wsId,
};

const sampleDetails = (
  row: AssetRow,
  overrides?: Partial<typeof DetailsState.Type>,
): typeof DetailsState.Type => ({
  aiGenerated: row.aiGenerated,
  altText: "Harbour view",
  byteSize: row.byteSize,
  contentType: row.contentType,
  createdAt: row.createdAt,
  fileName: "harbour.jpg",
  holders: [{ id: PostId.make("pst_00000000000000000000000000000001"), type: "post" }],
  kind: row.contentType.startsWith("audio/") ? "audio" : "image",
  metadata: {
    codec: null,
    durationMs: null,
    height: 800,
    pages: null,
    width: 1200,
  },
  probe: null,
  probeFinal: false,
  rejection: null,
  status: row.status,
  workspaceId: wsId,
  ...overrides,
});

type DescribeSuccess = typeof MediaUI.DescribeAsset.success.Type;

interface MockMediaOptions {
  readonly rows?: readonly AssetRow[];
  readonly onList?: (input: { readonly kind?: string; readonly name?: string }) => void;
  readonly onDownload?: (assetId: MediaAssetId) => Effect.Effect<{
    readonly assetId: MediaAssetId;
    readonly contentType: AssetRow["contentType"];
    readonly download: {
      readonly expiresAt: DateTime.Utc;
      readonly headers: Record<string, string>;
      readonly method: "GET";
      readonly url: string;
    };
  }>;
  readonly onDetails?: (assetId: MediaAssetId) => typeof DetailsState.Type;
  readonly onDescribe?: (args: {
    readonly altText: string;
    readonly assetId: MediaAssetId;
    readonly commandId: string | undefined;
  }) => Effect.Effect<DescribeSuccess, typeof MediaUI.DescribeAsset.error.Type>;
  readonly onUpload?: (args: {
    readonly altText: string | undefined;
    readonly file: File;
    readonly workspaceId: string;
  }) => Effect.Effect<{ readonly assetId: string }, UploadFailed>;
}

const makeMediaLayer = (options: MockMediaOptions = {}) => {
  const rows = options.rows ?? [imageRow, audioRow];

  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: `/${wsId}/media` }),
    MediaUI.List.toLayer(
      Effect.succeed(({ input }) =>
        Effect.sync(() => {
          options.onList?.(input);

          return {
            cursor: null,
            entries: [...rows],
          };
        }),
      ),
    ),
    MediaUI.Download.toLayer(
      Effect.succeed(({ input }) =>
        options.onDownload !== undefined
          ? options.onDownload(input.assetId)
          : Effect.gen(function* () {
              const now = yield* DateTime.now;

              return {
                assetId: input.assetId,
                contentType: input.assetId === audioAssetId ? "audio/mpeg" : "image/jpeg",
                download: {
                  expiresAt: DateTime.addDuration(now, Duration.minutes(15)),
                  headers: {},
                  method: "GET" as const,
                  url: `https://cdn.example.invalid/${input.assetId}`,
                },
              };
            }),
      ),
    ),
    MediaUI.Details.toLayer(
      Effect.succeed(({ key }) => {
        const matched = rows.find((r) => r.assetId === key) ?? imageRow;
        const details = options.onDetails ? options.onDetails(key) : sampleDetails(matched);

        return Stream.make({
          cursor: 1,
          state: Option.some(details),
        });
      }),
    ),
    MediaUI.DescribeAsset.toLayer(
      Effect.succeed(({ commandId, input }) =>
        options.onDescribe !== undefined
          ? options.onDescribe({
              altText: input.altText,
              assetId: input.assetId,
              commandId,
            })
          : Effect.succeed({
              commandId: commandId ?? "cmd_describe_1",
              commits: [{ stream: `asset:${input.assetId}`, version: 1 }],
              receipt: { stream: `asset:${input.assetId}`, version: 1 },
              reply: { altText: input.altText.trim() === "" ? null : input.altText.trim() },
            }),
      ),
    ),
    MediaUI.MarkAiGenerated.toLayer(
      Effect.succeed(({ commandId, input }) =>
        Effect.succeed({
          commandId: commandId ?? "cmd_mark_ai_1",
          commits: [{ stream: `asset:${input.assetId}`, version: 1 }],
          receipt: { stream: `asset:${input.assetId}`, version: 1 },
          reply: { aiGenerated: input.aiGenerated },
        }),
      ),
    ),
    MediaUI.DeleteAsset.toLayer(
      Effect.succeed(({ commandId, input }) =>
        Effect.succeed({
          commandId: commandId ?? "cmd_delete_1",
          commits: [{ stream: `asset:${input.assetId}`, version: 1 }],
          receipt: { stream: `asset:${input.assetId}`, version: 1 },
          reply: undefined,
        }),
      ),
    ),
    UploadMediaAssetCommand.toLayer(
      Effect.succeed(({ altText, file, workspaceId }) =>
        options.onUpload !== undefined
          ? options.onUpload({ altText, file, workspaceId })
          : Effect.succeed({ assetId: imageAssetId }),
      ),
    ),
  ).pipe(Layer.provideMerge(Query.layer()));
};

describe("MediaPage wired #media/* behaviors", () => {
  it.effect(
    "with no file at all, shows the page empty state as one drop target with its picker as the way in",
    () =>
      Effect.gen(function* () {
        const uploaded: string[] = [];
        const layer = makeMediaLayer({
          onUpload: ({ file }) =>
            Effect.sync(() => {
              uploaded.push(file.name);

              return { assetId: imageAssetId };
            }),
          rows: [],
        });
        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        // The block keeps the page's copy: its heading, its description and
        // the accepted formats and limits as its second paragraph.
        yield* play
          .expect(HtmlLocator.role("heading", { level: 2, name: tr.t("Media.library.emptyTitle") }))
          .toExist();
        yield* play.expect(Locator.text(tr.t("Media.library.empty"))).toExist();
        yield* play.expect(Locator.text(tr.t("Media.uploader.accepted"))).toExist();
        // When libraryEmpty, the view-bar Upload files CTA hides so Choose files to upload is the single CTA.
        yield* play
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "view-bar"),
              Locator.text(tr.t("Media.library.upload")),
            ),
          )
          .toBeAbsent();
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Media.uploader.choose") }))
          .toHaveCount(1);

        // A file dropped anywhere in it, here on the heading, uploads.
        yield* play.drop(HtmlLocator.role("heading", { name: tr.t("Media.library.emptyTitle") }), {
          files: [new File(["png"], "harbour.png", { type: "image/png" })],
        });
        yield* play.expect(Locator.text("harbour.png")).toExist();

        // A file it can't take keeps the page's error.
        yield* play.drop(Locator.attr("data-slot", "file-drop-area"), {
          files: [new File(["hello"], "notes.txt", { type: "text/plain" })],
        });
        yield* play.expect(Locator.text(tr.t("Media.uploader.errors.unsupportedType"))).toExist();

        // The keyboard's way in: Choose files to upload, the block's primary action.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Media.uploader.choose") }));
        yield* TestFiles.choose([new File(["png"], "boats.png", { type: "image/png" })]);
        yield* play.expect(Locator.text("boats.png")).toExist();
        assert.deepStrictEqual(uploaded, ["harbour.png", "boats.png"]);
      }).pipe(Effect.provide([TestHost.layer(), TestFiles.layer])),
  );

  it.effect(
    "debounces search queries with NFC normalization and supports all four media kind filters",
    () =>
      Effect.gen(function* () {
        const queries: Array<{ readonly kind?: string; readonly name?: string }> = [];
        const layer = makeMediaLayer({
          onList: (input) => {
            queries.push(input);
          },
        });

        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        // Initial mount fetches the whole library immediately without waiting for debounce.
        assert.deepStrictEqual(queries, [{}]);

        // Typing into search debounces for searchDelayMs (300ms) and NFC-normalizes + trims.
        const searchBox = HtmlLocator.role("searchbox", { name: tr.t("Media.library.search") });

        yield* play.type(searchBox, "  e\u0301te\u0301  ");
        assert.strictEqual(queries.length, 1);

        yield* TestClock.adjust(Duration.millis(searchDelayMs - 10));
        assert.strictEqual(queries.length, 1);

        yield* TestClock.adjust(Duration.millis(20));
        yield* TestHost.settle;
        assert.deepStrictEqual(queries.at(-1), { name: "\u00E9t\u00E9" });

        // Audio and PDF document kind filters narrow the query.
        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("Media.library.kind", { kind: "audio" }) }),
        );
        yield* TestClock.adjust(Duration.millis(searchDelayMs + 10));
        yield* TestHost.settle;
        assert.deepStrictEqual(queries.at(-1), { kind: "audio", name: "\u00E9t\u00E9" });

        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("Media.library.kind", { kind: "document" }) }),
        );
        yield* TestClock.adjust(Duration.millis(searchDelayMs + 10));
        yield* TestHost.settle;
        assert.deepStrictEqual(queries.at(-1), { kind: "document", name: "\u00E9t\u00E9" });

        // Clearing search resets both kind and text to `everything`.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.clear") }));
        yield* TestClock.adjust(Duration.millis(searchDelayMs + 10));
        yield* TestHost.settle;
        yield* play.expect(searchBox).toHaveValue("");
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "skips Download for non-image/video card thumbnails and refreshes signed URLs before expiry",
    () =>
      Effect.gen(function* () {
        const downloadedIds: MediaAssetId[] = [];
        let imageVersion = 0;

        const layer = makeMediaLayer({
          onDownload: (assetId) =>
            Effect.gen(function* () {
              downloadedIds.push(assetId);
              const now = yield* DateTime.now;
              const version = assetId === imageAssetId ? (imageVersion += 1) : 1;

              return {
                assetId,
                contentType: assetId === audioAssetId ? "audio/mpeg" : "image/jpeg",
                download: {
                  expiresAt: DateTime.addDuration(now, Duration.minutes(15)),
                  headers: {},
                  method: "GET" as const,
                  url: `https://cdn.example.invalid/${assetId}?v=${String(version)}`,
                },
              };
            }),
        });

        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        // Only the ready image card calls MediaUI.Download (`readsAddress` is false for audio cards).
        assert.deepStrictEqual(downloadedIds, [imageAssetId]);
        yield* play
          .expect(Locator.tag("img"))
          .toHaveAttributes({ src: `https://cdn.example.invalid/${imageAssetId}?v=1` });

        // 13 minutes in: still more than the 60s refresh margin before 15m expiry.
        yield* TestClock.adjust(Duration.minutes(13));
        yield* TestHost.settle;
        assert.strictEqual(imageVersion, 1);

        // Crossing 14 minutes triggers `readAgainIn` refresh and updates the signed image URL.
        yield* TestClock.adjust(Duration.seconds(65));
        yield* TestHost.settle;
        assert.strictEqual(imageVersion, 2);
        yield* play
          .expect(Locator.tag("img"))
          .toHaveAttributes({ src: `https://cdn.example.invalid/${imageAssetId}?v=2` });

        // Inspecting the audio asset fetches its signed URL for the inspector <audio> player.
        yield* play.click(Locator.text("Audio file · MPEG"));
        assert.isTrue(downloadedIds.includes(audioAssetId));
        yield* play
          .expect(Locator.tag("audio"))
          .toHaveAttributes({ src: `https://cdn.example.invalid/${audioAssetId}?v=1` });
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "tracks alt-text drafts with whitespace-insensitive dirty check, edits during save, and failure state",
    () =>
      Effect.gen(function* () {
        const firstSaveGate = yield* Deferred.make<
          DescribeSuccess,
          typeof MediaUI.DescribeAsset.error.Type
        >();
        const sentDescriptions: string[] = [];
        let callCount = 0;

        const layer = makeMediaLayer({
          onDescribe: ({ altText }) =>
            Effect.gen(function* () {
              sentDescriptions.push(altText);
              callCount += 1;

              if (callCount === 1) {
                return yield* Deferred.await(firstSaveGate);
              }

              return yield* Effect.fail({
                _tag: "Unknown" as const,
                commandId: "cmd_alt_retry_1",
              });
            }),
        });

        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        // Open inspector for the image asset.
        yield* play.click(Locator.text("Image · JPEG"));

        // Metadata renders interpolated dimensions (no raw `{width}` placeholder).
        yield* play.expect(Locator.text("1200")).toExist();

        const textarea = HtmlLocator.label(tr.t("Media.uploader.altText"));
        const saveButton = HtmlLocator.role("button", { name: tr.t("Articles.editor.save") });

        yield* play.expect(textarea).toHaveValue("Harbour view");
        yield* play.expect(saveButton).toHaveAttributes({ disabled: "" });

        // Adding only surrounding whitespace keeps Save disabled (`hasChange` trims).
        yield* play.type(textarea, "  Harbour view  ");
        yield* play.expect(saveButton).toHaveAttributes({ disabled: "" });

        // Changing text enables Save; keep typing while the first save is in flight.
        yield* play.type(textarea, "Harbour at dusk");
        yield* play.click(saveButton);
        assert.deepStrictEqual(sentDescriptions, ["Harbour at dusk"]);

        yield* play.type(textarea, "Harbour at dusk, warm light");

        // Completing the first save uses `savedAs`: keeps the newer edit dirty so Save stays enabled.
        yield* Deferred.succeed(firstSaveGate, {
          commandId: "cmd_alt_1",
          commits: [{ stream: `asset:${imageAssetId}`, version: 2 }],
          receipt: { stream: `asset:${imageAssetId}`, version: 2 },
          reply: { altText: "Harbour at dusk" },
        });
        yield* TestHost.settle;

        yield* play.expect(textarea).toHaveValue("Harbour at dusk, warm light");
        yield* play.click(saveButton);

        // Second save fails -> `saveFailed` surfaces localized failure notice.
        assert.deepStrictEqual(sentDescriptions, [
          "Harbour at dusk",
          "Harbour at dusk, warm light",
        ]);
        yield* play.expect(Locator.text(tr.t("Media.uploader.altTextFailed"))).toExist();
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "wires pickerAccept, validates MIME aliases and sizes up front, and retries failed uploads",
    () =>
      Effect.gen(function* () {
        let uploadAttempts = 0;
        let listCalls = 0;

        const layer = makeMediaLayer({
          onList: () => {
            listCalls += 1;
          },
          onUpload: () =>
            Effect.suspend(() => {
              uploadAttempts += 1;

              if (uploadAttempts === 1) {
                return Effect.fail(UploadFailed.make({ reason: "network" }));
              }

              return Effect.succeed({ assetId: audioAssetId });
            }),
        });

        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        const fileInput = Locator.attr("data-slot", "file-input");

        yield* play.expect(fileInput).toHaveAttributes({ accept: pickerAccept });

        // 1. Unsupported MIME type fails locally without calling UploadMediaAssetCommand.
        const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });

        yield* play.change(fileInput, { files: [badFile] });
        assert.strictEqual(uploadAttempts, 0);
        yield* play.expect(Locator.text(tr.t("Media.uploader.errors.unsupportedType"))).toExist();

        // 2. Oversized image fails locally with its kind limit (16 MB).
        const oversizedImage = new File([new Uint8Array(16 * 1024 * 1024 + 1)], "huge.png", {
          type: "image/png",
        });

        yield* play.change(fileInput, { files: [oversizedImage] });
        assert.strictEqual(uploadAttempts, 0);
        yield* play
          .expect(Locator.text(tr.t("Media.uploader.errors.tooLarge", { limit: 16 })))
          .toExist();

        // 3. Browser-aliased `audio/x-wav` passes `declaredTypeOf`, fails with `network`, then succeeds on Retry.
        const wavFile = new File([new Uint8Array(1024)], "clip.wav", { type: "audio/x-wav" });
        const listCallsBefore = listCalls;

        yield* play.change(fileInput, { files: [wavFile] });
        assert.strictEqual(uploadAttempts, 1);
        yield* play.expect(Locator.text(tr.t("Media.uploader.errors.network"))).toExist();

        const retryButton = HtmlLocator.role("button", {
          name: tr.t("Media.uploader.retryLabel", { name: "clip.wav" }),
        });

        yield* play.expect(retryButton).toExist();
        yield* play.click(retryButton);

        assert.strictEqual(uploadAttempts, 2);
        yield* play.expect(Locator.text(tr.t("Media.uploader.phase.done"))).toExist();
        assert.isAbove(listCalls, listCallsBefore);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "MediaPage Display popover orders assets by size and active filter chips remove kind cleanly",
    () =>
      Effect.gen(function* () {
        const listInputs: { readonly kind?: string; readonly name?: string }[] = [];
        const layer = makeMediaLayer({
          onList: (input) => {
            listInputs.push(input);
          },
        });
        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          initialKind: "audio",
          initialLayout: "list",
          initialOrder: "largest",
          locale: "en",
          workspaceId: wsId,
        });

        // Initial kind filter sends kind="audio" and surfaces a removable chip in active-filters-bar.
        assert.strictEqual(listInputs.at(-1)?.kind, "audio");
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();

        // Removing the kind chip clears the kind query parameter and hides the chip bar.
        yield* play.click(
          HtmlLocator.role("button", {
            name: tr.t("Lists.remove", { property: tr.t("Media.library.kindFilter") }),
          }),
        );
        yield* TestClock.adjust(Duration.millis(searchDelayMs + 10));
        yield* TestHost.settle;
        assert.strictEqual(listInputs.at(-1)?.kind, undefined);
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toBeAbsent();

        const rows = Locator.attr("data-slot", "data-row");
        const firstRow = Locator.make("first media row", (root) => {
          const match = Locator.all(root, rows)[0];

          return match === undefined ? [] : [match];
        });

        // Under "largest", 2 MB image comes before 512 KB audio.
        yield* play.expect(firstRow).toHaveText(/Image · JPEG/u);

        // Display popover switches direction from descending ("largest") to ascending ("smallest") -> 512 KB audio comes first.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.display") }));
        yield* play.click(
          HtmlLocator.role("button", { name: tr.t("Lists.direction", { direction: "desc" }) }),
        );
        yield* play.expect(firstRow).toHaveText(/Audio file · MPEG/u);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "MediaPage grid cards are keyboard-accessible selection buttons that open the inspector with MIME, size, and dimensions",
    () =>
      Effect.gen(function* () {
        const layer = makeMediaLayer();
        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        const cards = Locator.attr("data-slot", "media-card");
        yield* play.expect(cards).toHaveCount(2);
        // Valid HTML5 phrasing content inside <button data-slot="media-card">: no nested <div>s.
        yield* play.expect(Locator.inside(cards, Locator.tag("div"))).toBeAbsent();

        const imageCard = HtmlLocator.role("button", { name: /Image · JPEG/u });
        yield* play.expect(imageCard).toHaveAttributes({ "aria-pressed": "false" });

        // Selecting a grid card marks it pressed and opens the inspector pane.
        yield* play.click(imageCard);
        yield* play.expect(imageCard).toHaveAttributes({ "aria-pressed": "true" });
        yield* play.expect(Locator.text("image/jpeg")).toExist();
        yield* play.expect(Locator.text("1200")).toExist();

        // Clicking the same card again toggles the inspector closed.
        yield* play.click(imageCard);
        yield* play.expect(imageCard).toHaveAttributes({ "aria-pressed": "false" });
        yield* play.expect(Locator.text("image/jpeg")).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "MediaPage keeps active-filters-bar visible on zero matches, marks Display for non-default list layout, and syncs Back/Forward via FollowedAddress",
    () =>
      Effect.gen(function* () {
        const layer = makeMediaLayer({ rows: [] });
        const HostMsg = UiSchema.TaggedEnum({
          SimulateBack: {},
        });
        const Host = Html.component({
          message: HostMsg,
          model: Schema.Struct({
            kind: Schema.optionalKey(Schema.Literals(["audio", "image", "video"])),
            layout: Schema.Literals(["grid", "list"]),
            order: Schema.Literals(["largest", "newest", "oldest", "smallest"]),
          }),
          name: "MediaPageAddressHost",
        }).make({
          init: () => ({
            kind: "video" as const,
            layout: "list" as const,
            order: "newest" as const,
          }),
          update: {
            SimulateBack: ($) =>
              $.set({
                kind: "audio",
                layout: "grid",
                order: "oldest",
              }),
          },
          view: (h, model) =>
            h.div.children(
              h.button
                .attr("type", "button")
                .on("click", HostMsg.SimulateBack())
                .children("simulate-back"),
              MediaPage(h, {
                key: "media",
                props: {
                  ...(model.kind !== undefined ? { initialKind: model.kind } : {}),
                  initialLayout: model.layout,
                  initialOrder: model.order,
                  locale: "en",
                  workspaceId: wsId,
                },
              }),
            ),
        });

        const play = yield* HtmlPlay.make(Component.provide(Host, layer), {});

        // Active-filters-bar stays visible even when 0 assets match the filter, with consistent "Clear" label.
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();
        yield* play.expect(HtmlLocator.role("button", { name: tr.t("Lists.clear") })).toExist();

        // Display trigger reflects non-default layout ("list") even with default order ("newest").
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Lists.display") }))
          .toHaveAttribute("aria-description", tr.t("Lists.customDisplay"));

        // Clearing filters removes the chip bar.
        yield* play.click(HtmlLocator.role("button", { name: tr.t("Lists.clear") }));
        yield* TestClock.adjust(Duration.millis(searchDelayMs + 10));
        yield* TestHost.settle;
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toBeAbsent();

        // Back/Forward address change while mounted updates MediaPage via FollowedAddress.
        yield* play.click(HtmlLocator.role("button", { name: "simulate-back" }));
        yield* play.expect(Locator.attr("data-slot", "active-filters-bar")).toExist();
        yield* play
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "active-filters-bar"),
              Locator.text(tr.t("Media.library.kind", { kind: "audio" })),
            ),
          )
          .toExist();
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "MediaPage clears ?q= from URL when removing search chip and ignores trimmed-equal FollowedAddress search",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MediaPage, {
          initialQuery: "hero",
          locale: "en",
          workspaceId: wsId,
        });

        scene.loaded("assets", [{ cursor: null, entries: [] }] as never);

        // Removing the search chip replaces URL without ?q=.
        scene
          .click(
            HtmlLocator.role("button", {
              name: tr.t("Lists.remove", { property: tr.t("Lists.filter") }),
            }),
          )
          .expectHas(
            Router.replace(
              AppRoute,
              AppRoute.WorkspaceMedia({ params: { workspaceId: wsId }, search: {} }),
            ),
          )
          .resolve(Router.Replace, "navigated")
          .loaded("assets", [{ cursor: null, entries: [] }] as never);

        // Trimmed-equal FollowedAddress search update leaves trailing space intact.
        scene
          .type(HtmlLocator.role("searchbox", { name: tr.t("Media.library.search") }), "hero ")
          .loaded("assets", [{ cursor: null, entries: [] }] as never)
          .subscription(`media-address:${JSON.stringify("|grid|newest|hero")}`, {
            _tag: "FollowedAddress",
            kind: null,
            layout: "grid",
            order: "newest",
            search: "hero",
          } as never)
          .expect(HtmlLocator.role("searchbox", { name: tr.t("Media.library.search") }))
          .toHaveValue("hero ");
      }),
  );

  it.effect(
    "when non-empty, MediaPage keeps ONE view-bar upload CTA without a duplicate Upload media button and accepts drag-and-drop on the grid",
    () =>
      Effect.gen(function* () {
        const uploaded: string[] = [];
        const layer = makeMediaLayer({
          onUpload: ({ file }) =>
            Effect.sync(() => {
              uploaded.push(file.name);

              return { assetId: imageAssetId };
            }),
        });
        const play = yield* HtmlPlay.make(Component.provide(MediaPage, layer), {
          locale: "en",
          workspaceId: wsId,
        });

        yield* play
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "view-bar"),
              Locator.text(tr.t("Media.library.upload")),
            ),
          )
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("button", { name: tr.t("Media.uploader.title") }))
          .toBeAbsent();

        // Drag-and-drop directly onto the non-empty library grid uploads without a toggle dropzone.
        yield* play.drop(Locator.attr("data-slot", "file-drop-area"), {
          files: [new File(["png"], "grid-drop.png", { type: "image/png" })],
        });
        yield* play.expect(Locator.text("grid-drop.png")).toExist();
        assert.deepStrictEqual(uploaded, ["grid-drop.png"]);
      }).pipe(Effect.provide([TestHost.layer(), TestFiles.layer])),
  );

  it.effect(
    "MediaPage hides the view-bar Upload files CTA during initial unfiltered load and keeps it on zero-match filtered state",
    () =>
      Effect.gen(function* () {
        const pendingLayer = Layer.mergeAll(
          makeMediaLayer({ rows: [] }),
          MediaUI.List.toLayer(Effect.succeed(() => Effect.never)),
        );

        const loadingPlay = yield* HtmlPlay.make(Component.provide(MediaPage, pendingLayer), {
          locale: "en",
          workspaceId: wsId,
        });

        yield* loadingPlay
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "view-bar"),
              Locator.text(tr.t("Media.library.upload")),
            ),
          )
          .toBeAbsent();

        const filteredEmptyLayer = makeMediaLayer({ rows: [] });
        const filteredPlay = yield* HtmlPlay.make(
          Component.provide(MediaPage, filteredEmptyLayer),
          {
            initialKind: "video",
            locale: "en",
            workspaceId: wsId,
          },
        );

        yield* filteredPlay
          .expect(
            Locator.inside(
              Locator.attr("data-slot", "view-bar"),
              Locator.text(tr.t("Media.library.upload")),
            ),
          )
          .toHaveCount(1);
      }).pipe(Effect.provide(TestHost.layer())),
  );
});
