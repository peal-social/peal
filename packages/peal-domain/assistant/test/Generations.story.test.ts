import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import type * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import type { Brief, Ending } from "../src/Generation/Brief.ts";
import { StudioFreed } from "../src/Generation/FreeStudio.command.ts";
import { Generate } from "../src/Generation/Generate.saga.ts";
import { Generation } from "../src/Generation/Generation.aggregate.ts";
import { GenerationId } from "../src/Generation/Generation.id.ts";
import { GenerationEnded } from "../src/Generation/GenerationEnded.event.ts";
import { GenerationRefused, Generators } from "../src/Generation/Generators.external.ts";
import { Notices } from "../src/Generation/Notices.external.ts";
import { Progress } from "../src/Generation/Progress.view.ts";
import {
  BriefRejected,
  GenerationAdmitted,
  GenerationBusy,
  GenerationExists,
  GenerationRequested,
  GenerationsExhausted,
  GenerationUnavailable,
  PaymentMethodRequired,
  RequestGeneration,
} from "../src/Generation/RequestGeneration.command.ts";
import { GenerationStarted } from "../src/Generation/StartGeneration.command.ts";
import { Studio } from "../src/Generation/Studio.aggregate.ts";
import { ImpersonationRefused } from "../src/ImpersonationRefused.rejection.ts";
import { SlotFreed } from "../src/Request/FreeSlot.command.ts";
import { SlotTaken } from "../src/Request/TakeSlot.command.ts";
import {
  alice,
  as,
  asStaffActingAsAlice,
  chosen,
  connected,
  morning,
  server,
  setup,
  standing,
  story,
  today,
  user,
  ws,
} from "./fixtures.ts";

const g1 = GenerationId.make("generation-1");
const g2 = GenerationId.make("generation-2");
const generation = Generation.ref(g1);
const studio = Studio.ref(ws);
const image = MediaAssetId.make("0195f1a2-0000-7000-8000-000000000001");
const made = MediaAssetId.make("0195f1a2-0000-7000-8000-000000000009");
const at = (iso: string) => DateTime.makeUnsafe(iso);

const video: Brief = {
  _tag: "Video",
  prompt: "A lighthouse at dawn",
  aspect: "16:9",
  seconds: 8,
  firstFrame: null,
};
const slideshow: Brief = {
  _tag: "Slideshow",
  aspect: "9:16",
  plan: {
    _tag: "Slides",
    slides: [{ assetId: image, caption: "Our new shop", seconds: null }],
    voiceOver: null,
  },
};

const ask = (brief: Brief = video, generationId = g1) =>
  RequestGeneration.make({ generationId, workspaceId: ws, brief });

const google = connected("google", "https://generativelanguage.googleapis.com/v1beta");
const veo = chosen("video", "google", "video-model-1");
const caller = {
  provider: "google" as const,
  model: "video-model-1",
  address: "https://generativelanguage.googleapis.com/v1beta",
  keyGeneration: 1,
};

const composer = {
  provider: "shotstack" as const,
  model: "edit",
  address: "https://api.shotstack.io/edit/v1",
  keyGeneration: 1,
};

const requested = (brief: Brief = video) =>
  GenerationRequested.make({ workspaceId: ws, requestedBy: alice, brief });
const admitted = (kind: "video" | "slideshow" = "video", generationId = g1) =>
  GenerationAdmitted.make({ generationId, kind, day: today });
const forgottenVideo: Brief = { ...video, prompt: "" } as Brief;

/** Asked, admitted, its slot taken and its call recorded: what every run starts with. */
const asked = [
  Story.clock(morning),
  Story.given(setup, google, veo),
  as(),
  standing(false, false),
  Story.when(ask()),
  Story.then(generation, requested(), GenerationStarted.make(caller)),
  Story.then(studio, admitted()),
  Story.replied({ status: "queued" as const } as const),
  Story.then(
    server,
    SlotTaken.make({ holder: g1, lane: "generation", until: at("2026-11-30T09:30:00Z") }),
  ),
  Story.call(Generators.generate, {
    generationId: g1,
    workspaceId: ws,
    requestedBy: alice,
    brief: video,
    ...caller,
  }),
] as const;

const ended = (ending: Ending) => [
  Story.then(generation, GenerationEnded.make({ ending })),
  Story.then(server, SlotFreed.make({ holder: g1 })),
  Story.then(studio, StudioFreed.make({ generationId: g1, kind: "video" })),
  Story.call(Notices.tell, {
    key: "generation:generation-1",
    workspaceId: ws,
    userId: alice,
    generationId: g1,
    kind: "video",
    ending,
  }),
  Story.succeed(Notices.tell, {}),
];

describe("a generation, asked once and made once", () => {
  it.effect(
    "records its call before the provider is asked, keeps what it made, tells who asked and forgets the prompt",
    () =>
      story(
        ...asked,
        Story.view(Progress, generation, { status: "running" }),
        Story.succeed(Generators.generate, { assetId: made }),
        ...ended({ _tag: "Succeeded", assetId: made }),
        Story.saga(Generate, g1, { _tag: "Completed", result: undefined }),
        Story.view(Progress, generation, {
          status: "ended",
          ending: { _tag: "Succeeded", assetId: made },
        }),
        Story.state(generation, { _tag: "Ended", brief: forgottenVideo }),
      ),
  );

  it.effect("a provider's refusal ends it failed, with the reason alone", () =>
    story(
      ...asked,
      Story.fail(Generators.generate, GenerationRefused.make({ reason: "settingsRefused" })),
      ...ended({ _tag: "Failed", reason: "settingsRefused" }),
      Story.saga(Generate, g1, { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("an adapter that broke during the call ends it interrupted, never asking again", () =>
    story(
      ...asked,
      Story.die(Generators.generate, new Error("socket closed")),
      ...ended({ _tag: "Failed", reason: "interrupted" }),
      Story.saga(Generate, g1, { _tag: "Completed", result: undefined }),
    ),
  );

  it.effect("waits for one of the server's four slots, and ends interrupted past its time", () =>
    story(
      Story.clock(morning),
      Story.given(
        server,
        SlotTaken.make({ holder: "a", lane: "generation", until: at("2026-11-30T12:00:00Z") }),
      ),
      Story.given(
        server,
        SlotTaken.make({ holder: "b", lane: "generation", until: at("2026-11-30T12:00:00Z") }),
      ),
      Story.given(
        server,
        SlotTaken.make({ holder: "c", lane: "generation", until: at("2026-11-30T12:00:00Z") }),
      ),
      Story.given(
        server,
        SlotTaken.make({ holder: "d", lane: "generation", until: at("2026-11-30T12:00:00Z") }),
      ),
      Story.given(setup, google, veo),
      as(),
      standing(false, false),
      Story.when(ask()),
      Story.then(generation, requested()),
      Story.then(studio, admitted()),
      Story.replied({ status: "queued" } as const),
      Story.advance("10 minutes"),
      Story.then(generation),
      Story.clock("2026-11-30T09:30:00Z"),
      Story.then(
        generation,
        GenerationEnded.make({ ending: { _tag: "Failed", reason: "interrupted" } }),
      ),
      Story.then(studio, StudioFreed.make({ generationId: g1, kind: "video" })),
      Story.call(Notices.tell, {
        key: "generation:generation-1",
        workspaceId: ws,
        userId: alice,
        generationId: g1,
        kind: "video",
        ending: { _tag: "Failed", reason: "interrupted" },
      }),
      Story.succeed(Notices.tell, {}),
      Story.advance("10 seconds"),
      Story.saga(Generate, g1, { _tag: "Completed", result: undefined }),
    ),
  );
});

describe("asking for a generation", () => {
  it.effect("one of a kind at a time in a workspace", () =>
    story(
      Story.clock(morning),
      Story.given(setup, google, veo),
      Story.given(studio, admitted("video", g2)),
      as(),
      standing(false, false),
      Story.when(ask()),
      Story.rejected(GenerationBusy.make({ generationId: g2 })),
    ),
  );

  it.effect("twenty of a kind a UTC day, whatever each ended with", () =>
    story(
      Story.clock(morning),
      Story.given(setup, google, veo),
      Story.given(
        studio,
        ...Array.from({ length: 20 }, (_, i) => [
          admitted("video", GenerationId.make(`g-${i}`)),
          StudioFreed.make({ generationId: GenerationId.make(`g-${i}`), kind: "video" }),
        ]).flat(),
      ),
      as(),
      standing(false, false),
      Story.when(ask()),
      Story.rejected(
        GenerationsExhausted.make({ limit: 20, resetsAt: at("2026-12-01T00:00:00Z") }),
      ),
    ),
  );

  it.effect(
    "needs the workspace's own provider for the use, and a payment method for a slideshow where the server bills",
    () =>
      story(
        Story.clock(morning),
        as(),
        standing(true, false),
        Story.when(ask()),
        Story.rejected(GenerationUnavailable.make({ use: "video" })),
        Story.given(
          setup,
          connected("shotstack", "https://api.shotstack.io/edit/v1"),
          chosen("composition", "shotstack", "edit"),
        ),
        Story.when(ask(slideshow)),
        Story.rejected(PaymentMethodRequired.make()),
      ),
  );

  it.effect(
    "composes the editor's whole edit, every file it names the workspace's, and refuses one Peal does not render",
    () => {
      const edit = (
        over: Readonly<Record<string, Schema.Json>> = {},
        src = `peal:media/${image}`,
      ) => ({
        timeline: { tracks: [{ clips: [{ asset: { type: "image", src }, start: 0, length: 5 }] }] },
        output: { format: "mp4", resolution: "hd", aspectRatio: "9:16" },
        ...over,
      });
      const editBrief = (
        value: Readonly<Record<string, Schema.Json>>,
        assetIds: ReadonlyArray<MediaAssetId> = [image],
      ): Brief => ({
        _tag: "Slideshow",
        aspect: "9:16",
        plan: { _tag: "Edit", edit: value, assetIds },
      });
      return story(
        Story.clock(morning),
        Story.given(
          setup,
          connected("shotstack", "https://api.shotstack.io/edit/v1"),
          chosen("composition", "shotstack", "edit"),
        ),
        as(),
        standing(false, false),
        Story.when(ask(editBrief(edit(undefined, "https://example.com/cat.png")), g2)),
        Story.rejected(BriefRejected.make({ problem: "editInvalid" })),
        Story.when(ask(editBrief(edit({ merge: [{ find: "name", replace: "x" }] })), g2)),
        Story.rejected(BriefRejected.make({ problem: "editInvalid" })),
        Story.when(ask(editBrief(edit(), []), g2)),
        Story.rejected(BriefRejected.make({ problem: "editInvalid" })),
        Story.when(ask(editBrief(edit({ output: { format: "gif", aspectRatio: "9:16" } })), g2)),
        Story.rejected(BriefRejected.make({ problem: "outputNotSupported" })),
        Story.when(
          ask(
            editBrief({
              ...edit(),
              timeline: {
                tracks: [
                  {
                    clips: [
                      {
                        asset: { type: "image", src: `peal:media/${image}` },
                        start: 290,
                        length: 20,
                      },
                    ],
                  },
                ],
              },
            }),
            g2,
          ),
        ),
        Story.rejected(BriefRejected.make({ problem: "editTooLong" })),
        Story.when(ask(editBrief(edit()))),
        Story.then(
          generation,
          GenerationRequested.make({
            workspaceId: ws,
            requestedBy: alice,
            brief: editBrief(edit()),
          }),
          GenerationStarted.make(composer),
        ),
        Story.then(studio, admitted("slideshow")),
        Story.replied({ status: "queued" } as const),
        Story.then(
          server,
          SlotTaken.make({ holder: g1, lane: "generation", until: at("2026-11-30T09:40:00Z") }),
        ),
        Story.call(Generators.generate, {
          generationId: g1,
          workspaceId: ws,
          requestedBy: alice,
          brief: editBrief(edit()),
          ...composer,
        }),
        // A file it names turned out to be of a kind its place does not take: the composer is never asked.
        Story.fail(Generators.generate, GenerationRefused.make({ reason: "mediaNotSupported" })),
        Story.then(
          generation,
          GenerationEnded.make({ ending: { _tag: "Failed", reason: "mediaNotSupported" } }),
        ),
        Story.then(server, SlotFreed.make({ holder: g1 })),
        Story.then(studio, StudioFreed.make({ generationId: g1, kind: "slideshow" })),
        Story.call(Notices.tell, {
          key: "generation:generation-1",
          workspaceId: ws,
          userId: alice,
          generationId: g1,
          kind: "slideshow",
          ending: { _tag: "Failed", reason: "mediaNotSupported" },
        }),
        Story.succeed(Notices.tell, {}),
        Story.saga(Generate, g1, { _tag: "Completed", result: undefined }),
      );
    },
  );

  it.effect(
    "refuses a brief that does not hold, an id asked for already, a reader, and staff acting as a member",
    () =>
      story(
        Story.clock(morning),
        Story.given(setup, google, veo),
        Story.given(generation, requested()),
        as(),
        standing(false, false),
        Story.when(ask({ ...video, prompt: "  " } as Brief, g2)),
        Story.rejected(BriefRejected.make({ problem: "prompt" })),
        Story.when(ask()),
        Story.rejected(GenerationExists.make()),
        as(["assistant:use"]),
        Story.when(ask(video, g2)),
        Story.rejected(MissingPermission.make({ permission: "media:upload" })),
        asStaffActingAsAlice(user),
        Story.when(ask(video, g2)),
        Story.rejected(ImpersonationRefused.make()),
      ),
  );
});
