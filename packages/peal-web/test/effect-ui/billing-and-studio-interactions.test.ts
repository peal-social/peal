import { assert, describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import {
  Checkbox,
  CheckboxEvents,
  Form,
  FormEvents,
  Popover,
  PopoverEvents,
  RadioGroup,
  RadioGroupEvents,
  Select,
  SelectEvents,
} from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { rateCard } from "peal-contract/rate-card";
import { GenerationId } from "peal-domain-assistant/Generation/Generation.id";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AssistantUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { ladderOf } from "#billing/ladder.ts";
import { LoadStudioDraftCommand, SaveStudioDraftCommand } from "#browser/storage-commands.ts";
import { makeMemoryBrowserStorage } from "#browser/storage.ts";
import {
  BillingCustomerPanel,
  BillingPage,
  StudioEditorPage,
  StudioGenerationProgress,
} from "#pages/billing-notifications-studio.ts";
import { captionClipOf } from "#studio/captions.ts";
import { draftKeyOf, draftOf, storedDraftOf } from "#studio/draft.ts";
import { emptyEdit, mediaRefOf } from "#studio/edit-document.ts";
import type { StudioClip, StudioEdit } from "#studio/edit-document.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const origin = "https://app.example.com";
const imageAssetId = MediaAssetId.make("med_00000000000000000000000000000001");
const videoAssetId = MediaAssetId.make("med_00000000000000000000000000000002");
const docAssetId = MediaAssetId.make("med_00000000000000000000000000000003");

const sampleMediaPage = [
  {
    cursor: null,
    entries: [
      {
        aiGenerated: false,
        assetId: imageAssetId,
        byteSize: 2048,
        contentType: "image/png" as const,
        createdAt: DateTime.makeUnsafe("2026-12-01T10:00:00Z"),
        status: "ready" as const,
        workspaceId: wsId,
      },
      {
        aiGenerated: false,
        assetId: videoAssetId,
        byteSize: 8192,
        contentType: "video/mp4" as const,
        createdAt: DateTime.makeUnsafe("2026-12-02T10:00:00Z"),
        status: "ready" as const,
        workspaceId: wsId,
      },
      {
        aiGenerated: false,
        assetId: docAssetId,
        byteSize: 4096,
        contentType: "application/pdf" as const,
        createdAt: DateTime.makeUnsafe("2026-12-03T10:00:00Z"),
        status: "ready" as const,
        workspaceId: wsId,
      },
    ],
  },
];

// A tool pill's popover asks to open, as a press on the pill makes it.
const opened = PopoverEvents.RequestedOpen({ reason: "trigger-press", triggerId: null });

// A popover's form is submitted, by its button or by Enter in its field.
const submitted = FormEvents.Submitted({ entries: [], fields: {} });

const hasPromptKey = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (Array.isArray(value)) {
    return value.some(hasPromptKey);
  }

  for (const [key, entry] of Object.entries(value)) {
    if (key === "prompt" || hasPromptKey(entry)) {
      return true;
    }
  }

  return false;
};

describe("BillingPage and graduated pricing ladder", () => {
  it.effect(
    "renders every rate-card band, next-account ordinal cost, and French consumer disclosures on Metered billing",
    () =>
      Effect.gen(function* () {
        const page = yield* HtmlScene.make(BillingPage, {
          locale: "en",
          origin,
          workspaceId: wsId,
        });

        page
          .loaded("billed", { cursor: 1, state: Option.none() } as never)
          .loaded("today", CalendarDay.make("2026-12-07"))
          .loaded("prices", { _tag: "Metered", card: {} } as never);

        // Mandatory Code de la consommation L215-1-1 / L221-21 links on BillingPage
        page
          .expect(HtmlLocator.role("link", { name: "Cancel your contract" }))
          .toHaveAttribute("href", "/cancel")
          .expect(HtmlLocator.role("link", { name: "Withdraw from contract here" }))
          .toHaveAttribute("href", "/withdraw");

        const panel = yield* HtmlScene.make(BillingCustomerPanel, {
          customerId: wsId,
          locale: "en",
          month: CalendarMonth.make("2026-12"),
          origin,
          workspaceId: wsId,
        });

        panel
          .loaded("standing", {
            cursor: 1,
            state: Option.some({
              connected: 2,
              freeTier: true,
              paid: false,
              plan: "free" as const,
              spendCaps: { assistant: null, x: null },
              standing: "free" as const,
              subscriptions: {},
              workspaces: 1,
            }),
          } as never)
          .loaded("usage", {
            cursor: 1,
            state: Option.some({ charge: 0 }),
          } as never)
          .loaded("requests", {
            cursor: 1,
            state: Option.some({ requests: {} }),
          } as never);

        const rows = ladderOf(rateCard);

        panel
          .expect(Locator.attr("data-slot", "metric-tile"))
          .toBeAbsent()
          .expect(Locator.attr("data-slot", "list-frame"))
          .toBeAbsent()
          .expect(Locator.attr("data-slot", "widget-card"))
          .toHaveCount(1)
          .expect(Locator.attr("data-slot", "widget-metric"))
          .toHaveCount(3)
          .expect(HtmlLocator.role("heading", { level: 3, name: "Usage" }))
          .toExist()
          .expect(Locator.text("Rates", { exact: true }))
          .toExist()
          .expect(Locator.attr("data-slot", "table-row"))
          .toHaveCount(rows.length + 1)
          .expect(Locator.text("Accounts 1 to 2"))
          .toExist()
          .expect(Locator.text("Accounts 3 to 10"))
          .toExist()
          .expect(Locator.text("Accounts 11 to 100"))
          .toExist()
          .expect(Locator.text("From account 101"))
          .toExist()
          // 2 connected -> next account is the 3rd (selectordinal) in the $4.00 / $4.80 band
          .expect(Locator.text("One more account, the 3rd, costs a month:"))
          .toExist();
      }),
  );

  it.effect("omits consumer cancellation links on Unmetered self-hosted servers", () =>
    Effect.gen(function* () {
      const page = yield* HtmlScene.make(BillingPage, {
        locale: "en",
        origin,
        workspaceId: wsId,
      });

      page
        .loaded("billed", { cursor: 1, state: Option.none() } as never)
        .loaded("today", CalendarDay.make("2026-12-07"))
        .loaded("prices", { _tag: "Unmetered" } as never);

      page
        .expect(Locator.text("Nothing is limited"))
        .toExist()
        .expect(HtmlLocator.role("link", { name: "Cancel your contract" }))
        .toBeAbsent()
        .expect(HtmlLocator.role("link", { name: "Withdraw from contract here" }))
        .toBeAbsent();
    }),
  );
});

const DraftProbeMsg = UiSchema.TaggedEnum({
  Loaded: { payload: Schema.NullOr(Schema.String) },
  RunClear: { userId: Schema.String },
  RunLoad: { userId: Schema.String },
  RunSave: { payload: Schema.String, userId: Schema.String },
});

const DraftProbe = Html.component({
  message: DraftProbeMsg,
  model: Schema.Struct({ loaded: Schema.NullOr(Schema.String) }),
  name: "DraftProbe",
  props: Schema.Struct({
    payload: Schema.String,
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({ loaded: null }),
  update: {
    Loaded: ($, { payload }) => $.evolve({ loaded: payload }),
    RunClear: ($, { userId }) =>
      $.run(
        SaveStudioDraftCommand.make({
          payload: null,
          userId,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      ),
    RunLoad: ($, { userId }) =>
      $.run(
        LoadStudioDraftCommand.make({
          userId,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.map((payload) => DraftProbeMsg.Loaded({ payload }))),
      ),
    RunSave: ($, { payload, userId }) =>
      $.run(
        SaveStudioDraftCommand.make({
          payload,
          userId,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) =>
    h.div.children(
      h.button
        .on("click", () => DraftProbeMsg.RunSave({ payload: h.props.payload, userId: "ada" }))
        .children("Save Ada"),
      h.button.on("click", () => DraftProbeMsg.RunLoad({ userId: "ada" })).children("Load Ada"),
      h.button.on("click", () => DraftProbeMsg.RunLoad({ userId: "bob" })).children("Load Bob"),
      h.button.on("click", () => DraftProbeMsg.RunClear({ userId: "ada" })).children("Clear Ada"),
      h.p.attr("data-loaded", model.loaded ?? "none").children(model.loaded ?? "none"),
    ),
});

describe("Studio draft commands with BrowserStorage", () => {
  it.live(
    "round-trips full StudioEdit JSON per person via writeDraftEffect and readDraftEffect",
    () =>
      Effect.gen(function* () {
        const mem = makeMemoryBrowserStorage();
        const filmClip: StudioClip = {
          alias: "clip_1",
          asset: { src: mediaRefOf(videoAssetId), type: "video", volume: 1 },
          fit: "crop",
          length: 6,
          start: 0,
        };
        const savedEdit: StudioEdit = {
          ...emptyEdit([filmClip]),
          output: { aspectRatio: "9:16", format: "mp4", fps: 25, resolution: "1080" },
        };
        const payload = storedDraftOf(savedEdit);

        const play = yield* HtmlPlay.make(DraftProbe, { payload, workspaceId: wsId }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            Layer.merge(LoadStudioDraftCommand.layer, SaveStudioDraftCommand.layer).pipe(
              Layer.provide(mem.layer),
            ),
          ]),
        );

        yield* play.click(HtmlLocator.role("button", { name: "Save Ada" }));
        yield* play.click(HtmlLocator.role("button", { name: "Load Ada" }));
        yield* play.expect(Locator.attr("data-loaded", payload)).toExist();
        expect(
          draftOf(mem.localMap.get(draftKeyOf({ userId: "ada", workspaceId: wsId })) ?? null),
        ).toStrictEqual(Option.some(savedEdit));

        // Different person on the same workspace sees no draft (per-person isolation).
        yield* play.click(HtmlLocator.role("button", { name: "Load Bob" }));
        yield* play.expect(Locator.attr("data-loaded", "none")).toExist();

        // Clearing Ada's draft removes the key from BrowserStorage.
        yield* play.click(HtmlLocator.role("button", { name: "Clear Ada" }));
        yield* play.click(HtmlLocator.role("button", { name: "Load Ada" }));
        yield* play.expect(Locator.attr("data-loaded", "none")).toExist();
        assert.strictEqual(
          mem.localMap.has(draftKeyOf({ userId: "ada", workspaceId: wsId })),
          false,
        );
      }),
  );
});

describe("StudioEditorPage document, captions, relay, drafts, and prompt stripping", () => {
  it.effect("restores full saved draft clips and aspect ratio from LoadStudioDraftCommand", () =>
    Effect.gen(function* () {
      const filmClip: StudioClip = {
        alias: "clip_1",
        asset: { src: mediaRefOf(videoAssetId), type: "video", volume: 1 },
        fit: "crop",
        length: 6,
        start: 0,
      };
      const base = emptyEdit([filmClip]);
      const caption = captionClipOf(base);

      if (caption === null) {
        throw new Error("expected caption clip");
      }

      const persisted: StudioEdit = {
        ...base,
        output: { aspectRatio: "9:16", format: "mp4", fps: 25, resolution: "1080" },
        timeline: {
          ...base.timeline,
          tracks: [{ clips: [caption] }, ...base.timeline.tracks],
        },
      };

      const scene = yield* HtmlScene.make(StudioEditorPage, {
        locale: "en",
        origin,
        userId: "ada",
        workspaceId: wsId,
      });

      scene
        .loaded("media", sampleMediaPage as never)
        .resolve(LoadStudioDraftCommand, storedDraftOf(persisted))
        .expect(Locator.text(`video · ${videoAssetId}`))
        .toExist()
        .expect(Locator.text("alias://clip_1"))
        .toExist()
        .expect(Locator.text("9:16 · Portrait"))
        .toExist()
        .expect(Locator.attr("data-format", "9:16"))
        .toExist()
        .expect(Locator.attr("data-studio-font-relay"))
        .toHaveAttribute(
          "data-studio-font-relay",
          /url\("https:\/\/app\.example\.com\/studio-assets\/fonts\.gstatic\.com\//,
        );
    }),
  );

  it.effect(
    "adds files via laidEnd, manages captions lifecycle, blocks ungenerated AI prompts, and strips prompts before render",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(StudioEditorPage, {
          locale: "en",
          origin,
          userId: "ada",
          workspaceId: wsId,
        });

        scene.loaded("media", sampleMediaPage as never).resolve(LoadStudioDraftCommand, null);

        // Attempting to add captions before any video/audio clip shows Studio.captionsNeedVoice.
        scene
          .click(HtmlLocator.role("button", { name: "Add captions" }))
          .expect(Locator.text("Add a video or a sound first"))
          .toExist();

        // Selecting image + video in the library and confirming lays both end-to-end via laidEnd
        // (documents are never selectable / skipped).
        scene
          .childEmit(
            Checkbox,
            `studio-pick-${imageAssetId}`,
            CheckboxEvents.Toggled({ checked: true }),
          )
          .childEmit(
            Checkbox,
            `studio-pick-${videoAssetId}`,
            CheckboxEvents.Toggled({ checked: true }),
          )
          .click(HtmlLocator.role("button", { name: "Add these files" }))
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text(imageAssetId))
          .toExist()
          .expect(Locator.text(videoAssetId))
          .toExist();

        // Add Shotstack auto-captions linked to the video clip's alias.
        scene
          .click(HtmlLocator.role("button", { name: "Add captions" }))
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("alias://clip_2"))
          .toExist();

        // Removing the voiced video clip triggers captionsLackSource warning and disables Export.
        scene
          .click(HtmlLocator.role("button", { name: `Remove “Video · ${videoAssetId}”` }))
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("The captions' video or sound was deleted"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Export video" }))
          .toBeDisabled();

        // Remove the orphaned caption clip so the timeline is healthy again.
        scene
          .click(HtmlLocator.role("button", { name: "Remove “Captions”" }))
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("The captions' video or sound was deleted"))
          .toBeAbsent();

        // Add a prompted AI image clip -> waitsToBeGenerated blocks Export with Studio.generateFirst.
        // The Generate pill opens its popover: the prompt field and the button.
        scene
          .expect(HtmlLocator.role("button", { name: "Generate" }))
          .toExist()
          .childEmit(Popover, "studio-generate-popover", opened)
          .type(HtmlLocator.label("Prompt"), "A calm sea at sunrise")
          .expect(HtmlLocator.role("button", { name: "Generate an image" }))
          .toBeDisabled(false)
          .childEmit(Form, "studio-generate-form", submitted)
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(HtmlLocator.label("Prompt"))
          .toBeAbsent()
          .expect(Locator.text("Generate or delete the AI clips that have no picture yet"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Export video" }))
          .toBeDisabled();

        // Fulfill the AI image clip with the ready library image -> Export becomes enabled.
        scene
          .childEmit(
            Select,
            "studio-picture-clip_4",
            SelectEvents.Picked({ reason: "item-press", value: imageAssetId }),
          )
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("Generate or delete the AI clips that have no picture yet"))
          .toBeAbsent()
          .expect(HtmlLocator.role("button", { name: "Export video" }))
          .toBeDisabled(false);

        // Trigger Export -> verify AssistantUI.RequestGeneration receives an edit with ZERO prompts,
        // matching aspect ratio, and deduplicated assetIds from mediaIdsOf.
        scene
          .click(HtmlLocator.role("button", { name: "Export video" }))
          .resolve(AllocateIdCommand, "gen_00000000000000000000000000000001");

        const pendingRender = scene.current.pending.find(
          (entry) => entry.command.name === AssistantUI.RequestGeneration.key,
        );

        assert.isDefined(pendingRender);

        const requestInput = pendingRender.command.args as {
          readonly input: {
            readonly brief: {
              readonly aspect: string;
              readonly plan: {
                readonly assetIds: readonly string[];
                readonly edit: StudioEdit;
              };
            };
          };
        };

        assert.strictEqual(requestInput.input.brief.aspect, "16:9");
        assert.strictEqual(requestInput.input.brief.plan.edit.output.aspectRatio, "16:9");
        assert.deepStrictEqual(requestInput.input.brief.plan.assetIds, [imageAssetId]);
        // Non-negotiable invariant: ALL AI prompts must be stripped before rendering!
        assert.strictEqual(hasPromptKey(requestInput.input.brief.plan.edit), false);

        scene
          .resolve(AssistantUI.RequestGeneration, { _tag: "CommandDone" } as never)
          .resolve(ShowToastCommand, Component.noop);
      }),
  );

  it.effect("adds text from its popover, shapes from the tool row, and changes the format", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(StudioEditorPage, {
        locale: "en",
        origin,
        userId: "ada",
        workspaceId: wsId,
      });

      scene.loaded("media", sampleMediaPage as never).resolve(LoadStudioDraftCommand, null);

      // No clip yet: the page empty state, Start over and Export disabled.
      scene
        .expect(HtmlLocator.role("heading", { name: "Add files" }))
        .toExist()
        .expect(HtmlLocator.role("toolbar", { name: "Tools" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Start over" }))
        .toBeDisabled()
        .expect(HtmlLocator.role("button", { name: "Export video" }))
        .toBeDisabled();

      // "Add text" opens its popover; "Add" adds the text and closes it.
      scene
        .expect(HtmlLocator.label("Your text"))
        .toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Add text" }))
        .toExist()
        .childEmit(Popover, "studio-text-popover", opened)
        .type(HtmlLocator.label("Your text"), "Hello harbour")
        .expect(HtmlLocator.role("button", { name: "Add" }))
        .toBeDisabled(false)
        .childEmit(Form, "studio-text-form", submitted)
        .resolve(SaveStudioDraftCommand, undefined)
        .expect(HtmlLocator.label("Your text"))
        .toBeAbsent()
        // A second submit (a double press) finds the field emptied: no
        // second clip.
        .childEmit(Popover, "studio-text-popover", opened)
        .childEmit(Form, "studio-text-form", submitted)
        .expect(HtmlLocator.role("button", { name: "Remove “Hello harbour”" }))
        .toHaveCount(1)
        .expect(HtmlLocator.role("heading", { name: "Add files" }))
        .toBeAbsent()
        .expect(HtmlLocator.role("list", { name: "Clips" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Remove “Hello harbour”" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Export video" }))
        .toBeDisabled(false);

      // A shape from its pill, named by what it does.
      scene
        .click(HtmlLocator.role("button", { name: "Add a rectangle" }))
        .resolve(SaveStudioDraftCommand, undefined)
        .expect(HtmlLocator.role("button", { name: "Remove “Rectangle”" }))
        .toExist();

      // The format select: the stage takes the format and the draft is saved.
      scene
        .expect(Locator.text("16:9 · Landscape"))
        .toExist()
        .childEmit(
          Select,
          "studio-format",
          SelectEvents.Picked({ reason: "item-press", value: "1:1" }),
        )
        .resolve(SaveStudioDraftCommand, undefined)
        .expect(Locator.text("1:1 · Square"))
        .toExist()
        .expect(Locator.attr("data-format", "1:1"))
        .toExist();

      // A file of the library goes on the timeline from its thumbnail.
      scene
        .click(HtmlLocator.role("button", { name: `Add “Image · ${imageAssetId}”` }))
        .resolve(SaveStudioDraftCommand, undefined)
        .expect(HtmlLocator.role("button", { name: `Remove “Image · ${imageAssetId}”` }))
        .toExist();

      // A document can't go on the timeline.
      scene
        .expect(HtmlLocator.role("button", { name: `Add “PDF document · ${docAssetId}”` }))
        .toBeDisabled();
    }),
  );

  it.effect("keeps the chosen kind when it is picked again, and adds one clip per prompt", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(StudioEditorPage, {
        locale: "en",
        origin,
        userId: "ada",
        workspaceId: wsId,
      });

      scene
        .loaded("media", sampleMediaPage as never)
        .resolve(LoadStudioDraftCommand, null)
        .childEmit(Popover, "studio-generate-popover", opened)
        .expect(HtmlLocator.role("dialog", { name: "Generate" }))
        .toExist()
        .expect(HtmlLocator.role("radiogroup", { name: "What to generate" }))
        .toExist()
        .childEmit(RadioGroup, "studio-ai-kind", RadioGroupEvents.Picked({ value: "aiVoice" }))
        .expect(HtmlLocator.role("button", { name: "Generate a voice-over" }))
        .toExist()
        // Picking the chosen kind again keeps it.
        .childEmit(RadioGroup, "studio-ai-kind", RadioGroupEvents.Picked({ value: "aiVoice" }))
        .expect(HtmlLocator.role("button", { name: "Generate a voice-over" }))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Generate an image" }))
        .toBeAbsent()
        .type(HtmlLocator.label("Prompt"), "Welcome to the harbour")
        .childEmit(Form, "studio-generate-form", submitted)
        .resolve(SaveStudioDraftCommand, undefined)
        // A second submit sends an empty prompt: no second clip.
        .childEmit(Popover, "studio-generate-popover", opened)
        .childEmit(Form, "studio-generate-form", submitted)
        .expect(HtmlLocator.role("button", { name: "Remove “Welcome to the harbour”" }))
        .toHaveCount(1);
    }),
  );

  it.effect(
    "opens the library as a sheet, links an empty library to Media, and speaks French",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(StudioEditorPage, {
          locale: "fr",
          origin,
          userId: "ada",
          workspaceId: wsId,
        });

        scene
          .loaded("media", [{ cursor: null, entries: [] }] as never)
          .resolve(LoadStudioDraftCommand, null);

        scene
          .expect(HtmlLocator.role("toolbar", { name: "Outils" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Ajouter un rectangle" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Ajouter des fichiers" }))
          .toExist()
          .expect(HtmlLocator.role("heading", { name: "Aucun fichier" }))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "Aller dans Médias" }))
          .toHaveAttribute("href", `/fr/${wsId}/media`);

        // The view bar's Library pill (shown at 800px and narrower) opens the sheet.
        scene
          .expect(HtmlLocator.role("dialog", { name: "Médiathèque" }))
          .toBeAbsent()
          .click(HtmlLocator.role("button", { name: "Médiathèque" }))
          .expect(HtmlLocator.role("dialog", { name: "Médiathèque" }))
          .toExist();
      }),
  );

  it.effect(
    "renders localized French generation progress status via StudioGenerationProgress",
    () =>
      Effect.gen(function* () {
        const generationId = GenerationId.make("gen_000000000000000000000000000001");

        const queuedLayer = Layer.mergeAll(
          AssistantUI.Progress.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 0,
                state: Option.none(),
              }),
            ),
          ),
          Query.layer(),
        );
        const queuedPlay = yield* HtmlPlay.make(
          Component.provide(StudioGenerationProgress, queuedLayer),
          { generationId, locale: "fr" },
        ).pipe(Effect.provide(TestHost.layer()));

        yield* queuedPlay.expect(Locator.text("En attente")).toExist();

        const runningLayer = Layer.mergeAll(
          AssistantUI.Progress.toLayer(
            Effect.succeed(() =>
              Stream.make({
                cursor: 1,
                state: Option.some({
                  ending: null,
                  kind: null,
                  status: "running" as const,
                  workspaceId: wsId,
                }),
              }),
            ),
          ),
          Query.layer(),
        );
        const runningPlay = yield* HtmlPlay.make(
          Component.provide(StudioGenerationProgress, runningLayer),
          { generationId, locale: "fr" },
        ).pipe(Effect.provide(TestHost.layer()));

        yield* runningPlay.expect(Locator.text("État du rendu")).toExist();
        yield* runningPlay
          .expect(Locator.text(`Génération ${generationId}\u00a0: en cours`))
          .toExist();
        yield* runningPlay.expect(Locator.text("running")).toBeAbsent();
      }),
  );
});
