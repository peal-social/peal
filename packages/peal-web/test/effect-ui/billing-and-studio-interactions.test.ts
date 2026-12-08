import { assert, describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Checkbox, CheckboxEvents } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { rateCard } from "peal-contract/rate-card";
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
          Effect.provide(
            Layer.mergeAll(
              TestHost.layer(),
              Query.layer(),
              Layer.merge(LoadStudioDraftCommand.layer, SaveStudioDraftCommand.layer).pipe(
                Layer.provide(mem.layer),
              ),
            ),
          ),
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
        .expect(HtmlLocator.role("combobox", { name: "Aspect ratio" }))
        .toHaveValue("9:16")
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
        const removeButtons = HtmlLocator.role("button", { name: "Remove clip" });

        scene
          .click(
            Locator.make("remove-second-clip", (root) => {
              const found = Locator.all(root, removeButtons)[1];

              return found === undefined ? [] : [found];
            }),
          )
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("The captions' video or sound was deleted"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Export video" }))
          .toBeDisabled();

        // Remove the orphaned caption clip so the timeline is healthy again.
        scene
          .click(
            Locator.make("remove-caption-clip", (root) => {
              const found = Locator.all(root, removeButtons)[1];

              return found === undefined ? [] : [found];
            }),
          )
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("The captions' video or sound was deleted"))
          .toBeAbsent();

        // Add a prompted AI image clip -> waitsToBeGenerated blocks Export with Studio.generateFirst.
        scene
          .type(HtmlLocator.label("Generate an image"), "A calm sea at sunrise")
          .click(HtmlLocator.role("button", { name: "Generate an image" }))
          .resolve(SaveStudioDraftCommand, undefined)
          .expect(Locator.text("Generate or delete the AI clips that have no picture yet"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Export video" }))
          .toBeDisabled();

        // Fulfill the AI image clip with the ready library image -> Export becomes enabled.
        scene
          .change(HtmlLocator.role("combobox", { name: "A calm sea at sunrise" }), imageAssetId)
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
});
