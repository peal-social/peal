import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import {
  Forbidden,
  ImportFailed,
  InvalidRequest,
  MediaNotFound,
  UnsupportedMediaType,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import type { PostValidationSchema } from "peal-contract/ValidateGroup";
import { kindOf as mediaKindOf } from "peal-domain-media/Asset/Format";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { createPosts, readPosts } from "peal-domain-publishing/Permissions";
import type { Verdict } from "peal-domain-publishing/Post/Verdict";
import { validateMediaFile } from "peal-domain-publishing/Rules/Check";
import { MediaType } from "peal-domain-publishing/Rules/MediaType";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import {
  countHashtags,
  countLinks,
  countMentions,
  measureText,
  rulesFor,
  textLimitsOf,
} from "peal-domain-publishing/Rules/PostText";
import { countedText, TargetOptionsSchema } from "peal-domain-publishing/Rules/TargetOptions";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { ImageLibraryFailed, loadSharp } from "../Media/FileProbe.ts";
import { fetchForImport } from "../Media/Import.ts";
import { agrees } from "../Media/Signature.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { randomUuid } from "../RandomIds.ts";
import { PostAnswers } from "./Answering.ts";
import { answer, atSurface, callerOf, decodeWith, workspaceOf } from "./Domain.ts";
import { contentOf, destinationsOf, listedStatus, whenOf } from "./PostsGroupLive.ts";
import { defaultQueueOf } from "./Shelf.ts";

type PublicPostValidation = typeof PostValidationSchema.Type;

const allPlatforms = PlatformName.literals;

const statusOf = (status: string | null): PublicPostValidation["status"] => {
  if (status === null) return null;
  if (status in listedStatus) return listedStatus[status as keyof typeof listedStatus];
  return null;
};

const timeOf = (time: Verdict["time"]): PublicPostValidation["time"] => {
  if (time === null) return null;
  return time._tag === "Kept"
    ? { status: "kept", at: time.at, timeZone: time.timeZone }
    : { status: "inPast", at: time.at };
};

const queueOf = (queue: Verdict["queue"]): PublicPostValidation["queue"] => {
  if (queue === null) return null;
  switch (queue._tag) {
    case "Slot":
      return { status: "slot", at: queue.at };
    case "NotFound":
      return { status: "notFound" };
    case "NoRoom":
      return { status: "noRoom", reason: queue.reason };
    case "NeedsTime":
      return { status: "needsTime" };
    case "Taken":
      return { status: "taken", slotId: queue.slotId };
  }
};

const positiveInt = (value: number | undefined): number | null =>
  value !== undefined && Number.isInteger(value) && value > 0 ? value : null;

/**
 * Pre-flight validation routes (`/api/v1/validate/*`): post validation over
 * publishing's `Validation` query, per-platform character counting over
 * `Rules/PostText`, and per-platform media fit checking over `Rules/Check`.
 */
export const ValidateGroupLive = HttpApiBuilder.group(PublicApi, "validate", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const answers = yield* PostAnswers;
    const media = yield* MediaApi.Client;
    const http = yield* PublicHttp;
    const sharp = yield* loadSharp;

    const requireReadOrCreate = Effect.fn(function* (
      headers: Parameters<typeof callerOf>[0],
      asked: string | undefined,
    ) {
      const { actor, workspaceId } = yield* callerOf(headers, asked, { write: false });
      if (
        actor._tag === "Member" &&
        !actor.permissions.includes(readPosts) &&
        !actor.permissions.includes(createPosts)
      ) {
        return yield* Forbidden.make({ reason: "missingPermission", permission: readPosts });
      }
      return workspaceId;
    });

    return handlers
      .handle(
        "post",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const postId = PostId.make(payload.postId ?? (yield* randomUuid));
          const content = yield* contentOf(payload.content);
          const targets = yield* destinationsOf(payload.targets, (kind) =>
            Effect.map(randomUuid, (uuid) => `${kind}-${uuid}`),
          );
          const defaultQueueId =
            payload.schedule?.type === "nextSlot" && payload.schedule.queueId === undefined
              ? yield* defaultQueueOf(workspaceId, request.headers, answers)
              : null;
          const schedule =
            payload.schedule === undefined
              ? { when: null, queueId: null }
              : yield* whenOf(payload.schedule, defaultQueueId);
          const verdict = yield* publishing
            .Validation(
              {
                postId,
                workspaceId,
                content,
                targets,
                when: schedule.when,
                queueId: schedule.queueId,
                allowDuplicate: payload.allowDuplicate ?? false,
              },
              { headers: atSurface("api", request.headers) },
            )
            .pipe(answer({}));

          const violations = verdict.violations.map((violation) => ({ ...violation }));
          const unknownAccounts = new Set<string>(verdict.unknownSocialAccounts);
          const duplicateAccounts = new Set<string>(
            verdict.duplicates.map((dup) => dup.socialAccountId),
          );
          const seenTargets = new Set<string>();
          const perTarget = payload.targets
            .filter((target) => {
              if (seenTargets.has(target.socialAccountId)) return false;
              seenTargets.add(target.socialAccountId);
              return true;
            })
            .map((target) => {
              const targetViolations = violations.filter(
                (violation) => violation["socialAccountId"] === target.socialAccountId,
              );
              return {
                socialAccountId: target.socialAccountId,
                valid:
                  targetViolations.length === 0 &&
                  !unknownAccounts.has(target.socialAccountId) &&
                  !duplicateAccounts.has(target.socialAccountId),
                violations: targetViolations,
              };
            });

          return {
            valid: verdict.sendable,
            status: statusOf(verdict.status),
            repeats: verdict.repeats,
            emptyParts: [...verdict.emptyParts],
            unknownSocialAccounts: [...verdict.unknownSocialAccounts],
            unknownMedia: [...verdict.unknownMedia],
            violations,
            perTarget,
            time: timeOf(verdict.time),
            queue: queueOf(verdict.queue),
            duplicates: verdict.duplicates.map((dup) => ({
              socialAccountId: dup.socialAccountId,
              postId: dup.postId,
            })),
            awaitsApproval: verdict.awaitsApproval,
          };
        }),
      )
      .handle(
        "postLength",
        Effect.fn(function* ({ headers, payload, request }) {
          yield* requireReadOrCreate(request.headers, headers["peal-workspace"]);
          const platforms = payload.platforms ?? allPlatforms;
          const showsMedia = payload.hasMedia ?? false;
          const hashtags = countHashtags(payload.text);
          const mentions = countMentions(payload.text);
          const links = countLinks(payload.text);

          const measured = yield* Effect.forEach(
            platforms,
            (platform) =>
              Effect.gen(function* () {
                const rawOptions = payload.options?.[platform];
                const targetOptions =
                  rawOptions === undefined
                    ? undefined
                    : yield* decodeWith(TargetOptionsSchema, ["body", "options", platform])(
                        rawOptions,
                      );
                const rules = rulesFor(platform, targetOptions);
                const sendsText = rules.sendsText !== false;
                const effectiveText = sendsText ? payload.text : "";
                const counted = countedText(effectiveText, targetOptions);
                const limits = textLimitsOf(rules, showsMedia).map(({ unit, maximum }) => {
                  const length = measureText(counted, unit);
                  return {
                    unit,
                    length,
                    maximum,
                    remaining: maximum - length,
                    exceeds: length > maximum,
                  };
                });
                const forbiddenCharacters = (rules.forbiddenCharacters ?? []).filter((character) =>
                  effectiveText.includes(character),
                );
                const withinCounts =
                  (rules.maxHashtags === undefined || hashtags <= rules.maxHashtags) &&
                  (rules.maxMentions === undefined || mentions <= rules.maxMentions) &&
                  (rules.maxLinks === undefined || links <= rules.maxLinks);
                const valid =
                  limits.every((limit) => !limit.exceeds) &&
                  forbiddenCharacters.length === 0 &&
                  withinCounts;
                return {
                  platform,
                  sendsText,
                  valid,
                  limits,
                  forbiddenCharacters,
                  maxHashtags: rules.maxHashtags ?? null,
                  maxMentions: rules.maxMentions ?? null,
                  maxLinks: rules.maxLinks ?? null,
                };
              }),
            { concurrency: 1 },
          );

          return { hashtags, mentions, links, platforms: measured };
        }),
      )
      .handle(
        "media",
        Effect.fn(function* ({ headers, payload, request }) {
          yield* requireReadOrCreate(request.headers, headers["peal-workspace"]);
          const sources =
            (payload.mediaId !== undefined ? 1 : 0) +
            (payload.url !== undefined ? 1 : 0) +
            (payload.contentType !== undefined || payload.byteSize !== undefined ? 1 : 0);
          if (sources !== 1) {
            return yield* InvalidRequest.make({
              field: "body",
              issues: [
                {
                  message:
                    "Provide exactly one of `mediaId`, `url`, or inline `contentType` and `byteSize`.",
                  path: ["body"],
                },
              ],
            });
          }

          let assetId = MediaAssetId.make("validation");
          let contentType: MediaType;
          let byteSize: number;
          let width: number | null = payload.width ?? null;
          let height: number | null = payload.height ?? null;
          let durationMs: number | null = payload.durationMs ?? null;
          let altText = payload.altText ?? "";

          if (payload.mediaId !== undefined) {
            assetId = MediaAssetId.make(payload.mediaId);
            const file = yield* media.Details.get(assetId, {
              headers: atSurface("api", request.headers),
            }).pipe(
              answer({
                AssetNotFound: (rejection: { readonly assetId: string }) =>
                  MediaNotFound.make({ mediaId: rejection.assetId }),
              }),
            );
            if (file === null || file.status === null || file.contentType === null) {
              return yield* MediaNotFound.make({ mediaId: payload.mediaId });
            }
            const decodedType = yield* decodeWith(MediaType, ["body", "mediaId"])(
              file.contentType,
            ).pipe(
              Effect.catchTag("InvalidRequest", () =>
                Effect.fail(UnsupportedMediaType.make({ contentType: file.contentType ?? "" })),
              ),
            );
            contentType = decodedType;
            byteSize = file.byteSize;
            width = file.metadata?.width ?? width;
            height = file.metadata?.height ?? height;
            durationMs = file.metadata?.durationMs ?? durationMs;
            if (payload.altText === undefined && file.altText !== null) altText = file.altText;
          } else if (payload.url !== undefined) {
            const fetched = yield* fetchForImport(payload.url).pipe(
              Effect.provideService(PublicHttp, http),
              Effect.catchTag(
                "ImportRefused",
                (refused): Effect.Effect<never, ImportFailed | UnsupportedMediaType> =>
                  refused.reason === "unsupportedType"
                    ? Effect.fail(
                        UnsupportedMediaType.make(
                          refused.contentType === undefined
                            ? {}
                            : { contentType: refused.contentType },
                        ),
                      )
                    : Effect.fail(ImportFailed.make({ reason: refused.reason })),
              ),
            );
            if (!agrees(fetched.contentType, fetched.bytes)) {
              return yield* UnsupportedMediaType.make({ contentType: fetched.contentType });
            }
            const decodedType = yield* decodeWith(MediaType, ["body", "url"])(
              fetched.contentType,
            ).pipe(
              Effect.catchTag("InvalidRequest", () =>
                Effect.fail(UnsupportedMediaType.make({ contentType: fetched.contentType })),
              ),
            );
            contentType = decodedType;
            byteSize = fetched.bytes.byteLength;
            if (mediaKindOf(fetched.contentType) === "image" && Option.isSome(sharp)) {
              const metadata = yield* Effect.tryPromise({
                try: () => sharp.value(fetched.bytes).metadata(),
                catch: (cause) => ImageLibraryFailed.make({ cause }),
              }).pipe(Effect.option);
              if (Option.isSome(metadata)) {
                const oriented =
                  metadata.value.orientation !== undefined && metadata.value.orientation >= 5;
                const probedWidth = positiveInt(
                  oriented ? metadata.value.height : metadata.value.width,
                );
                const probedHeight = positiveInt(
                  oriented ? metadata.value.width : metadata.value.height,
                );
                if (width === null) width = probedWidth;
                if (height === null) height = probedHeight;
              }
            }
          } else {
            if (payload.contentType === undefined || payload.byteSize === undefined) {
              return yield* InvalidRequest.make({
                field: payload.contentType === undefined ? "body.contentType" : "body.byteSize",
                issues: [
                  {
                    message:
                      "Both `contentType` and `byteSize` are required for inline media validation.",
                    path: ["body", payload.contentType === undefined ? "contentType" : "byteSize"],
                  },
                ],
              });
            }
            const decodedType = yield* decodeWith(MediaType, ["body", "contentType"])(
              payload.contentType,
            ).pipe(
              Effect.catchTag("InvalidRequest", () =>
                Effect.fail(UnsupportedMediaType.make({ contentType: payload.contentType ?? "" })),
              ),
            );
            contentType = decodedType;
            byteSize = payload.byteSize;
          }

          const knownFile = {
            assetId,
            type: contentType,
            byteSize,
            width,
            height,
            durationMs,
          };
          const platforms = payload.platforms ?? allPlatforms;
          const results = platforms.map((platform) => {
            const rawViolations = validateMediaFile(platform, knownFile, {
              ...(payload.format === undefined ? {} : { format: payload.format }),
              altText,
            });
            const cleaned = rawViolations.map((violation) =>
              Object.fromEntries(
                Object.entries(violation).filter(([key]) => key !== "socialAccountId"),
              ),
            );
            return { platform, valid: cleaned.length === 0, violations: cleaned };
          });

          return {
            valid: results.every((result) => result.valid),
            media: {
              contentType,
              kind: mediaKindOf(contentType),
              byteSize,
              width,
              height,
              durationMs,
            },
            platforms: results,
          };
        }),
      );
  }),
);
