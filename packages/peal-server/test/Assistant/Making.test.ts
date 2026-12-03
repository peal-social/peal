import { Memory } from "@alchemy.run/better-auth/Memory";
// Images, voice-overs, transcripts and slideshows end to end, through the
// server's own routes and the assistant's Api: a workspace connects its
// own providers (keys sealed by the server), asks, and finds each file in
// its media, made by AI, its request counted on its own day. The providers
// are in-memory makers (`Makers`): the adapters are proved against the
// providers' documented answers in `Providers.test.ts`. Synthetic ids,
// keys and text only.
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";
import { GenerationId } from "peal-domain-assistant/Generation/Generation.id";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
import type { ProviderId, Use } from "peal-domain-assistant/Provider/Catalogue";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FakeMakers, fakePng, Makers } from "../../src/Assistant/Makers.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { browser, join, openWorkspace } from "../accounts.ts";
import { hasFfmpeg } from "../Media/files.ts";
import { ports } from "../support.ts";

/** Every edit the composer was asked to render. */
const Rendered = Ref.makeUnsafe<ReadonlyArray<Schema.JsonObject>>([]);

/** The in-memory makers, with a composer that renders an image as its video and keeps each edit. */
const TestMakers = Layer.effect(
  Makers,
  Effect.map(Effect.provide(Makers, FakeMakers), (fake) =>
    Makers.of({
      ...fake,
      compose: (_, edit) =>
        Effect.as(
          Ref.update(Rendered, (all) => [...all, edit]),
          { bytes: fakePng, contentType: "image/png" as const },
        ),
    }),
  ),
);

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({ PEAL_TEST_ROUTES: "on", AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
);

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    Layer.merge(outsideInMemory(), TestMakers),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(ports([])),
    Layer.provideMerge(host.clients),
    Layer.provide(settings),
  );
};

const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("20 millis"), until: done, times: 500 }));

const post = (path: string, body: unknown, headers: Record<string, string>) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders({ ...headers, "content-type": "application/json" }),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        body: JSON.parse(text || "null"),
      })),
    ),
    Effect.orDie,
  );

/** The workspace's own provider for `uses`, its key sealed by the server first. */
const connect = (
  headers: Record<string, string>,
  workspaceId: WorkspaceId,
  provider: ProviderId,
  address: string,
  uses: ReadonlyArray<[Use, string | null]>,
) =>
  Effect.gen(function* () {
    const sealed = yield* post(
      "/api/assistant/provider-keys",
      { provider, address, key: "synthetic-provider-key" },
      headers,
    );
    assert.strictEqual(sealed.status, 200);
    const assistant = yield* AssistantApi.Client;
    yield* assistant
      .ConnectProvider(
        { workspaceId, provider, address, keyGeneration: sealed.body.keyGeneration },
        { headers, consistency: "strong" },
      )
      .pipe(Effect.orDie);
    for (const [use, model] of uses) {
      yield* assistant
        .ChooseModel({ workspaceId, use, provider, model }, { headers, consistency: "strong" })
        .pipe(Effect.orDie);
    }
  });

const detailsOf = (assetId: string, headers: Record<string, string>) =>
  Effect.flatMap(MediaApi.Client, (media) =>
    media.Details.get(MediaAssetId.make(assetId), { headers }).pipe(Effect.orDie),
  );

describe("what the assistant makes in the request", () => {
  it.live(
    "an image, a voice-over and its transcript, each kept in the workspace's media as made by AI",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-making");
        const owner = yield* openWorkspace(workspaceId, "making-owner");
        const headers = browser(owner, workspaceId);

        // No model of the server's, and none of the workspace's yet: nothing is counted or asked.
        const none = yield* post(
          "/api/assistant/images",
          { requestId: "image-request-0", prompt: "A lighthouse", aspect: "square" },
          headers,
        );
        assert.deepStrictEqual(none, {
          status: 503,
          body: { _tag: "AssistantUnavailable", use: "image" },
        });
        const blank = yield* post(
          "/api/assistant/images",
          { requestId: "image-request-1", prompt: "  ", aspect: "square" },
          headers,
        );
        assert.deepStrictEqual(blank, {
          status: 422,
          body: { _tag: "AskRejected", reason: "prompt" },
        });

        yield* connect(headers, workspaceId, "openai", "https://api.openai.com/v1", [
          ["image", "image-model-1"],
          ["speech", "speech-model-1"],
          ["transcription", "transcription-model-1"],
        ]);

        const image = yield* post(
          "/api/assistant/images",
          { requestId: "image-request-2", prompt: "A lighthouse", aspect: "square" },
          headers,
        );
        assert.strictEqual(image.status, 200);
        const drawn = yield* eventually(
          detailsOf(image.body.assetId, headers),
          (file) => file?.status === "ready" || file?.status === "rejected",
        );
        assert.strictEqual(drawn?.status, "ready");
        assert.strictEqual(drawn?.contentType, "image/png");
        assert.isTrue(drawn?.aiGenerated);
        assert.strictEqual(drawn?.fileName, "image.png");

        // The same request id is the same request: counted once, never asked twice.
        const again = yield* post(
          "/api/assistant/images",
          { requestId: "image-request-2", prompt: "A lighthouse", aspect: "square" },
          headers,
        );
        assert.deepStrictEqual(again, { status: 409, body: { _tag: "RequestExists" } });

        // The probe reads a WAV with ffprobe, so a voice-over is ready to transcribe only
        // where ffmpeg is installed (as the media tests, `hasFfmpeg`); CI has none.
        if (hasFfmpeg) {
          const voiced = yield* post(
            "/api/assistant/voice-overs",
            { requestId: "voice-request-1", text: "Welcome to the shop.", voice: "alloy" },
            headers,
          );
          assert.strictEqual(voiced.status, 200);
          const voice = yield* eventually(
            detailsOf(voiced.body.assetId, headers),
            (file) => file?.status === "ready" || file?.status === "rejected",
          );
          assert.strictEqual(voice?.kind, "audio");
          assert.isTrue(voice?.aiGenerated);
          // The probe reads the WAV (ffprobe), so the file is ready to transcribe.
          assert.strictEqual(voice?.status, "ready");

          const transcript = yield* post(
            "/api/assistant/transcriptions",
            {
              requestId: "transcript-request-1",
              assetId: voiced.body.assetId,
              saveAsDescription: true,
            },
            headers,
          );
          assert.strictEqual(transcript.status, 200);
          assert.isTrue(transcript.body.descriptionSaved);
          const described = yield* detailsOf(voiced.body.assetId, headers);
          assert.strictEqual(described?.altText, transcript.body.text);
        }

        // An image is not transcribed.
        const notAudio = yield* post(
          "/api/assistant/transcriptions",
          {
            requestId: "transcript-request-2",
            assetId: image.body.assetId,
            saveAsDescription: false,
          },
          headers,
        );
        assert.deepStrictEqual(notAudio, {
          status: 422,
          body: { _tag: "NotTranscribable", assetId: image.body.assetId },
        });

        // A viewer makes nothing; a request the session does not sign is refused.
        const viewer = yield* join(workspaceId, "viewer", "making-viewer");
        const asViewer = yield* post(
          "/api/assistant/images",
          { requestId: "image-request-3", prompt: "A lighthouse", aspect: "square" },
          browser(viewer, workspaceId),
        );
        assert.strictEqual(asViewer.status, 403);
        const anonymous = yield* post(
          "/api/assistant/images",
          { requestId: "image-request-4", prompt: "A lighthouse", aspect: "square" },
          { "peal-workspace": workspaceId },
        );
        assert.strictEqual(anonymous.status, 401);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "a slideshow of the workspace's image, composed by its own account from a short-lived link, and kept",
    () =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-slideshow");
        const owner = yield* openWorkspace(workspaceId, "slideshow-owner");
        const headers = browser(owner, workspaceId);
        yield* connect(headers, workspaceId, "openai", "https://api.openai.com/v1", [
          ["image", "image-model-1"],
        ]);
        yield* connect(headers, workspaceId, "shotstack", "https://api.shotstack.io/edit/stage", [
          ["composition", null],
        ]);
        const image = yield* post(
          "/api/assistant/images",
          { requestId: "slide-image-1", prompt: "A lighthouse", aspect: "portrait" },
          headers,
        );
        yield* eventually(
          detailsOf(image.body.assetId, headers),
          (file) => file?.status === "ready",
        );

        const assistant = yield* AssistantApi.Client;
        const generationId = GenerationId.make("generation-slideshow-1");
        yield* assistant
          .RequestGeneration(
            {
              generationId,
              workspaceId,
              brief: {
                _tag: "Slideshow",
                aspect: "9:16",
                plan: {
                  _tag: "Slides",
                  slides: [{ assetId: image.body.assetId, caption: "Our new shop", seconds: null }],
                  voiceOver: null,
                },
              },
            },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const progress = yield* eventually(
          assistant.Progress.get(generationId, { headers }).pipe(Effect.orDie),
          (state) => state?.status === "ended",
        );
        assert.strictEqual(progress?.ending?._tag, "Succeeded");
        const rendered = (yield* Ref.get(Rendered)).at(-1);
        const text = JSON.stringify(rendered);
        assert.include(text, "Our new shop");
        assert.notInclude(text, "peal:media/");
        assert.include(text, '"aspectRatio":"9:16"');
        if (progress?.ending?._tag === "Succeeded") {
          const made = yield* detailsOf(progress.ending.assetId, headers);
          assert.strictEqual(made?.workspaceId, workspaceId);
          // Put together from an image the assistant made: made by AI too.
          assert.isTrue(made?.aiGenerated);
        }
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
