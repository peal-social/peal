import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Notices } from "peal-domain-assistant/Generation/Notices.external";
import { InternalApi as NotificationsInternalApi } from "peal-domain-notifications/InternalApi.api";
import { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";

const decodeKind = Schema.decodeUnknownOption(Kind);

/**
 * The assistant's `Notices`, over the notifications model's internal Api:
 * a generation that ended is the notice `VideoGenerationEnded` or
 * `SlideshowEnded`, told to the member who asked (the audience's author),
 * under the assistant's key (`generation:<id>`) as notice and command id,
 * so a notice told twice is issued once. The notifications model decides
 * where it shows (in the app, never by email, for these kinds). A reason
 * the notifications model does not know is sent as none.
 */
export const NoticesLive = Notices.toLayer(
  Effect.gen(function* () {
    const notifications = yield* NotificationsInternalApi.Client;
    return {
      tell: ({ key, workspaceId, userId, generationId, kind, ending }) =>
        Effect.gen(function* () {
          const outcome = ending._tag === "Succeeded" ? "succeeded" : "failed";
          const mediaId = ending._tag === "Succeeded" ? ending.assetId : null;
          const reason = ending._tag === "Failed" ? ending.reason : null;
          const fields = { mediaId, outcome, reason };
          const decoded =
            decodeKind(
              kind === "video"
                ? { _tag: "VideoGenerationEnded", generationId, ...fields }
                : { _tag: "SlideshowEnded", slideshowId: generationId, ...fields },
            ).pipe(
              Option.orElse(() =>
                decodeKind(
                  kind === "video"
                    ? { _tag: "VideoGenerationEnded", generationId, ...fields, reason: null }
                    : { _tag: "SlideshowEnded", slideshowId: generationId, ...fields, reason: null },
                ),
              ),
            );
          if (Option.isNone(decoded)) return {};
          const noticeId = NoticeId.make(key);
          yield* notifications
            .IssueNotice(
              {
                noticeId,
                workspaceId,
                kind: decoded.value,
                audience: { author: userId, followers: [], except: null, everyoneWhoMayAct: false },
              },
              { commandId: key },
            )
            .pipe(Effect.orDie);
          return {};
        }),
    };
  }),
);
