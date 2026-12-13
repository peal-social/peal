import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Schema from "effect/Schema";
import type { Endpoint } from "peal-ai/Models";
import type { FailureReason } from "peal-domain-assistant/Generation/Brief";
import {
  editFilesOf,
  editGenerates,
  editRenderOf,
  editWithLinks,
  jsonObjectOf,
  withOutputDefaults,
} from "peal-domain-assistant/Generation/Edit";
import {
  GenerationRefused,
  Generators,
} from "peal-domain-assistant/Generation/Generators.external";
import { maxByteSize } from "peal-domain-media/Asset/Format";
import type { Actor } from "peal-domain-shared/Actor";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { memberNow } from "../Agent/Acting.ts";
import { type FileFailure, GeneratedFiles, type ReadyFile } from "./GeneratedFiles.ts";
import { type MakeFailed, Makers } from "./Makers.ts";
import { ProviderKeys } from "./ProviderKeys.ts";
import { slideTimelineOf } from "./Timeline.ts";

const refused = (reason: FailureReason) => GenerationRefused.make({ reason });

/** A provider's failure, as the generation's: a provider this server has no adapter for is `unavailable`. */
const reasonOf = (failure: MakeFailed | FileFailure): FailureReason => {
  if (Predicate.isString(failure)) return failure;
  if (failure.reason === "notOffered") return "unavailable";
  return failure.reason;
};

/**
 * The `Generators` external system over the real providers (`Makers`),
 * as the member who asked: their role read now (a member who left makes
 * nothing, `unavailable`), the workspace's key opened for this call alone
 * (`keyUnreadable` when it no longer opens), every file the brief names a
 * ready file of the workspace of a kind its place takes
 * (`mediaUnavailable`, `mediaNotSupported`), the composer given
 * short-lived links to them alone, and what came back kept in the
 * workspace's media, marked as made by AI (a slideshow only when a file it
 * is made of was, or its edit has the composer generate something).
 */
export const GeneratorsLive = Generators.toLayer(
  Effect.gen(function* () {
    const makers = yield* Makers;
    const files = yield* GeneratedFiles;
    const keys = yield* ProviderKeys;
    const access = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();

    /** The ready file, of one of `kinds`. */
    const readyOf = (actor: Actor, assetId: MediaAssetId, kinds: ReadonlySet<string>) =>
      files.ready(actor, assetId).pipe(
        Effect.mapError((failure) => refused(reasonOf(failure))),
        Effect.filterOrFail(
          (file) => kinds.has(file.kind),
          () => refused("mediaNotSupported"),
        ),
      );

    const linkOf = (actor: Actor, file: ReadyFile) =>
      files
        .linkOf(actor, file.assetId)
        .pipe(Effect.mapError((failure) => refused(reasonOf(failure))));

    const compose = (
      actor: Actor,
      endpoint: Endpoint,
      edit: Schema.JsonObject,
      aiGenerated: boolean,
    ) =>
      makers.compose(endpoint, edit).pipe(
        Effect.flatMap((made) => files.keep(actor, made, "slideshow", aiGenerated)),
        Effect.mapError((failure) => refused(reasonOf(failure))),
      );

    return {
      generate: ({ workspaceId, requestedBy, brief, provider, model, address, keyGeneration }) =>
        Effect.gen(function* () {
          const found = yield* memberNow({
            _tag: "Member",
            userId: requestedBy,
            workspaceId,
            permissions: [],
          }).pipe(Effect.provide(access));
          if (Option.isNone(found)) return yield* refused("unavailable");
          const actor = found.value;
          const key = yield* keys.open(workspaceId, provider, address, keyGeneration);
          if (Option.isNone(key)) return yield* refused("keyUnreadable");
          const endpoint: Endpoint = { provider, address, model, key: key.value };

          if (brief._tag === "Video") {
            const frameAsset = brief.firstFrame;
            const firstFrameOf = Effect.gen(function* () {
              const file = yield* readyOf(actor, frameAsset as MediaAssetId, new Set(["image"]));
              const bytes = yield* files
                .read(actor, file, maxByteSize.image)
                .pipe(Effect.mapError((failure) => refused(reasonOf(failure))));

              return { bytes, contentType: file.contentType };
            });
            const firstFrame = frameAsset === null ? null : yield* firstFrameOf;
            const made = yield* makers
              .film(endpoint, {
                prompt: brief.prompt,
                aspect: brief.aspect,
                seconds: brief.seconds,
                firstFrame,
              })
              .pipe(Effect.mapError((failure) => failure.pipe(reasonOf, refused)));
            const assetId = yield* files
              .keep(actor, made, "video")
              .pipe(Effect.mapError((failure) => refused(reasonOf(failure))));
            return { assetId };
          }

          const plan = brief.plan;
          if (plan._tag === "Slides") {
            const images = new Set(["image"]);
            const slides = yield* Effect.forEach(
              plan.slides,
              (slide) =>
                Effect.gen(function* () {
                  const file = yield* readyOf(actor, slide.assetId, images);

                  return {
                    file,
                    imageUrl: yield* linkOf(actor, file),
                    caption: slide.caption,
                    seconds: slide.seconds,
                  };
                }),
              { concurrency: 1 },
            );
            const voice =
              plan.voiceOver === null
                ? null
                : yield* readyOf(actor, plan.voiceOver, new Set(["audio"]));
            const voiceUrl = voice === null ? null : yield* linkOf(actor, voice);
            const generated =
              slides.some(({ file }) => file.aiGenerated) || voice?.aiGenerated === true;
            const assetId = yield* compose(
              actor,
              endpoint,
              slideTimelineOf(brief.aspect, slides, voiceUrl),
              generated,
            );
            return { assetId };
          }

          // A whole edit: checked again (the model checked it when it was asked for), its files linked.
          const edit = withOutputDefaults(jsonObjectOf(plan.edit) ?? {});
          const named = editFilesOf(edit);
          if (Predicate.isString(named)) return yield* refused("mediaNotSupported");
          const links = new Map<string, string>();
          let generated = editGenerates(edit);
          for (const { assetId, kinds } of named) {
            const file = yield* readyOf(actor, MediaAssetId.make(assetId), kinds);
            generated ||= file.aiGenerated;
            if (!links.has(assetId)) {
              const link = yield* linkOf(actor, file);
              links.set(assetId, link);
            }
          }
          const assetId = yield* compose(
            actor,
            endpoint,
            editRenderOf(editWithLinks(edit, links)),
            generated,
          );

          return { assetId };
        }),
    };
  }),
);
