import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { CurrentClearance } from "../Clearance/Clearance.context.ts";
import type { Schedule } from "../Schedule/Schedule.ts";
import { ArticleRejected } from "./ArticleRejected.rejection.ts";
import { assetsShown, type Content } from "./Content.ts";
import { PlanLimitReached } from "./PlanLimitReached.rejection.ts";
import { type SitePlatform, type Violation, violationsOf } from "./SiteRules.ts";
import { UnknownMedia } from "./UnknownMedia.rejection.ts";

/**
 * Whether `content` may go out on a site of `platform` at `schedule`, in
 * the old server's order: refused where posts wait for an approval, then
 * over the plan, then for files the library does not have ready as images,
 * then for what the site would not take, every reason at once. Answers the
 * files it holds. `extra` are violations the caller found (a time past);
 * `siteTime: false` leaves out the site's own time, for an update of a post
 * already on the site.
 */
export const readiness = Effect.fn(function* (
  content: Content,
  platform: SitePlatform,
  schedule: Schedule,
  now: DateTime.Utc,
  options: { readonly extra?: ReadonlyArray<Violation>; readonly siteTime?: boolean } = {},
) {
  const clearance = yield* CurrentClearance;
  if (clearance.approvalRequired) {
    return yield* ArticleRejected.make({ violations: [{ _tag: "approvalRequired" }] });
  }
  if (clearance.overPlan) return yield* PlanLimitReached.make();
  const files = assetsShown(content);
  const answers = new Map(clearance.files.map((file) => [file.assetId, file.answer] as const));
  const [missing, ...more] = files.filter((id) => {
    const answer = answers.get(id);
    return (
      answer === undefined ||
      answer === "missing" ||
      (answer === "notImage" && id !== content.coverId)
    );
  });
  if (missing !== undefined) return yield* UnknownMedia.make({ assetIds: [missing, ...more] });
  const coverNotImage = content.coverId !== null && answers.get(content.coverId) === "notImage";
  const [first, ...rest] = [
    ...(options.extra ?? []),
    ...(coverNotImage ? [{ _tag: "coverNotImage" } as const] : []),
    ...violationsOf(content, platform, schedule, now).filter(
      (violation) => options.siteTime !== false || violation._tag !== "siteTimeInPast",
    ),
  ];
  if (first !== undefined) return yield* ArticleRejected.make({ violations: [first, ...rest] });

  return files satisfies ReadonlyArray<MediaAssetId>;
});
