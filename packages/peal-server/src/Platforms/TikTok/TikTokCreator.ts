import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  TikTokPrivacyLevelSchema,
  type TikTokPrivacyLevel,
} from "peal-domain-publishing/Rules/TargetOptions";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs, unanswered } from "../Exchange.ts";
import type { PlatformHttp } from "../PlatformHttp.ts";
import type { RateLimited } from "../Refusal/RateLimited.ts";
import type { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import {
  codeOf,
  isOk,
  postJson,
  refusalOf,
  tiktokAnswer,
  type TikTokSettings,
} from "./TikTokApi.ts";

/**
 * A TikTok creator's posting settings, as "Query Creator Info" gives them
 * when a post is about to be made and when the composer shows the
 * account: who the post goes out as, the audiences the account offers, the
 * interactions the creator turned off, and the longest video they may post.
 */
export interface TikTokCreator {
  readonly avatarUrl: string | null;
  readonly commentDisabled: boolean;
  /** Off on private accounts too. Photo posts have no Duets nor Stitches. */
  readonly duetDisabled: boolean;
  readonly stitchDisabled: boolean;
  /** The longest video the creator may post, in milliseconds; null when TikTok does not say. */
  readonly maxVideoDurationMs: number | null;
  readonly nickname: string;
  readonly privacyLevels: ReadonlyArray<TikTokPrivacyLevel>;
  readonly username: string;
}

/**
 * Why a creator cannot post now, as creator info says: the posts TikTok
 * allows them a day are spent (`postLimit`), they are banned from posting
 * (`banned`), or the app reached its daily count of creators who post
 * through it (`clientLimit`).
 */
export type TikTokBlock = "postLimit" | "banned" | "clientLimit";

/** Whether a creator can post now, and with which settings. */
export type TikTokPosting =
  | { readonly _tag: "ready"; readonly creator: TikTokCreator }
  | { readonly _tag: "blocked"; readonly reason: TikTokBlock };

const CreatorInfo = tiktokAnswer(
  Schema.Struct({
    comment_disabled: Schema.optionalKey(Schema.Boolean),
    creator_avatar_url: Schema.optionalKey(Schema.String),
    creator_nickname: Schema.optionalKey(Schema.String),
    creator_username: Schema.optionalKey(Schema.String),
    duet_disabled: Schema.optionalKey(Schema.Boolean),
    max_video_post_duration_sec: Schema.optionalKey(Schema.Finite),
    privacy_level_options: Schema.String.pipe(Schema.Array, Schema.optionalKey),
    stitch_disabled: Schema.optionalKey(Schema.Boolean),
  }),
);

// The codes creator info answers, intentionally in a 200, when the creator cannot post now.
const blocks: ReadonlyMap<string, TikTokBlock> = new Map([
  ["reached_active_user_cap", "clientLimit"],
  ["spam_risk_too_many_posts", "postLimit"],
  ["spam_risk_user_banned_from_posting", "banned"],
]);

const isPrivacyLevel = Schema.is(TikTokPrivacyLevelSchema);

/**
 * Reads the creator's posting settings with `POST
 * /v2/post/publish/creator_info/query/` (20 requests a minute per token).
 * Nothing changes on TikTok: no answer is TikTok unavailable.
 */
export const readCreator = (
  http: typeof PlatformHttp.Service,
  settings: TikTokSettings,
  secret: Secret,
): Effect.Effect<TikTokPosting, TokenRefused | RateLimited | Unavailable> =>
  Effect.gen(function* () {
    const answer = yield* postJson(
      http,
      settings,
      secret,
      "/v2/post/publish/creator_info/query/",
      {},
    ).pipe(Effect.mapError(unanswered));
    const blocked = Option.flatMap(codeOf(answer), (code) =>
      Option.fromUndefinedOr(blocks.get(code)),
    );
    if (Option.isSome(blocked))
      return { _tag: "blocked", reason: blocked.value } satisfies TikTokPosting;
    if (!isOk(answer)) {
      const nowMillis = yield* Clock.currentTimeMillis;
      const refusal = refusalOf(answer, nowMillis);
      return yield* refusal._tag === "ContentRefused"
        ? Unavailable.make({ code: refusal.code })
        : refusal;
    }
    const data = Option.flatMap(bodyAs(CreatorInfo)(answer), ({ data }) =>
      Option.fromUndefinedOr(data),
    );
    if (Option.isNone(data)) return yield* Unavailable.make({ code: "unreadableAnswer" });

    const info = data.value;
    const seconds = info.max_video_post_duration_sec;
    const creator: TikTokCreator = {
      avatarUrl:
        info.creator_avatar_url === undefined || info.creator_avatar_url === ""
          ? null
          : info.creator_avatar_url,
      commentDisabled: info.comment_disabled ?? false,
      duetDisabled: info.duet_disabled ?? false,
      stitchDisabled: info.stitch_disabled ?? false,
      maxVideoDurationMs:
        seconds === undefined || !(seconds > 0) ? null : Math.round(seconds * 1000),
      nickname: info.creator_nickname ?? info.creator_username ?? "",
      // Audiences Peal does not know are left out: it cannot offer them.
      privacyLevels: (info.privacy_level_options ?? []).filter(isPrivacyLevel),
      username: info.creator_username ?? "",
    };
    return { _tag: "ready", creator } satisfies TikTokPosting;
  });
