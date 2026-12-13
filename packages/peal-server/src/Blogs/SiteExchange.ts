import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { assetsShown, type Content } from "peal-domain-blogs/Article/Content";
import { BadRequest } from "peal-domain-blogs/Send/BadRequest.rejection";
import type { Absent, Live, Unknown } from "peal-domain-blogs/Send/Call";
import { MediaRejected } from "peal-domain-blogs/Send/MediaRejected.rejection";
import { PlatformUnavailable } from "peal-domain-blogs/Send/PlatformUnavailable.rejection";
import { RateLimited } from "peal-domain-blogs/Send/RateLimited.rejection";
import { refusalCodes } from "peal-domain-blogs/Send/Retries";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { retryAfterMillis } from "../Platforms/Exchange.ts";
import type { MediaFiles } from "../Platforms/MediaFiles.ts";
import type { NoAnswer, PlatformAnswer } from "../Platforms/PlatformHttp.ts";
import type { MediaRefused } from "../Platforms/Refusal/MediaRefused.ts";
import type { Unavailable } from "../Platforms/Refusal/Unavailable.ts";
import type { Granted, Refusal } from "./SiteAdapters.ts";
import type { SiteFile } from "./SiteFiles.ts";

// What the four sites' adapters share: how an exchange that went wrong
// reads in the blogs model's words, the files a site took (sent once
// across attempts, rounds and updates), and how a search for the post a
// call may have made settles. A site keeps no idempotency key: a call that
// may have made the post is never made again; the post is searched for,
// and adopted only when exactly one matches.

/** How far before the call a post made by it may say it was made: the site's clock and Peal's may differ. */
export const clockSlack = Duration.minutes(1);

/** How long after its call a post may have been made by it: one of the same title made later is another. */
export const searchWindow = Duration.days(1);

/** Whether `at` lies in the window of a call that began at `startedAt`. */
export const inWindow = (startedAt: DateTime.Utc, at: string | null | undefined): boolean => {
  if (at === null || at === undefined) return false;
  const when = DateTime.make(at.endsWith("Z") || /[+-]\d{2}:?\d{2}$/u.test(at) ? at : `${at}Z`);
  return Option.exists(when, (instant) =>
    DateTime.between(instant, {
      minimum: DateTime.subtractDuration(startedAt, clockSlack),
      maximum: DateTime.addDuration(startedAt, searchWindow),
    }),
  );
};

/**
 * A request that got no answer, for a call that makes nothing anyone sees
 * (a read, an upload, a search): the site down. One the guard refused
 * before it left is the site's address no longer one Peal calls (not
 * HTTPS, not public, no such host): the social account is as good as
 * disconnected; a name that does not resolve for now is the site down.
 */
export const unreached = (noAnswer: NoAnswer): PlatformUnavailable | BadRequest =>
  noAnswer.sent === "unsent" && noAnswer.reason !== null && noAnswer.reason !== "lookupFailed"
    ? BadRequest.make({ code: refusalCodes.socialAccountDisconnected })
    : PlatformUnavailable.make({ code: noAnswer.reason ?? "noAnswer" });

/** A 429 as a rate limit, a 5xx as the site down; null for anything else. */
export const outageOf = (
  answer: PlatformAnswer,
  now: number,
): RateLimited | PlatformUnavailable | null => {
  if (answer.status === 429) {
    return RateLimited.make({ code: null, retryAfterMillis: retryAfterMillis(answer, now) });
  }
  if (answer.status >= 500) {
    return PlatformUnavailable.make({ code: `http${answer.status}` });
  }
  return null;
};

/** The media model's refusal of a file, in the blogs model's words. */
export const mediaFailure = (
  failure: MediaRefused | Unavailable,
): MediaRejected | PlatformUnavailable =>
  failure._tag === "MediaRefused"
    ? MediaRejected.make({ code: failure.code })
    : PlatformUnavailable.make({ code: failure.code });

/** A code a site gave, kept short and on one line: a name, never words. */
export const codeOf = (code: string): string => code.replaceAll(/[^\w.:-]/gu, "_").slice(0, 100);

/**
 * The addresses at which the site shows each file the article shows:
 * those it took before, and, when `send`, the others sent now with
 * `upload` and kept (`files.put`) as soon as the site answered. Without
 * `send`, a file not taken yet is left out and `complete` is false.
 */
export const siteFilesOf = <E>(
  granted: Granted,
  content: Content,
  media: MediaFiles["Service"],
  upload: (
    file: Parameters<MediaFiles["Service"]["bytes"]>[0],
    bytes: Uint8Array,
  ) => Effect.Effect<SiteFile, E>,
  send: boolean,
) =>
  Effect.gen(function* () {
    const addresses = new Map<MediaAssetId, SiteFile>();
    let complete = true;
    for (const assetId of assetsShown(content)) {
      const taken = yield* granted.files.get(assetId);
      if (Option.isSome(taken)) {
        addresses.set(assetId, taken.value);
        continue;
      }
      if (!send) {
        complete = false;
        continue;
      }
      const file = yield* media
        .deliver({ workspaceId: granted.workspaceId, assetId })
        .pipe(Effect.mapError(mediaFailure));
      const bytes = yield* media.bytes(file).pipe(Effect.mapError(mediaFailure));
      const uploaded = yield* upload(file, bytes);
      yield* granted.files.put(assetId, uploaded);
      addresses.set(assetId, uploaded);
    }

    return { addresses, complete };
  });

/** The addresses alone, as the writers take them. */
export const urlsOf = (
  addresses: ReadonlyMap<MediaAssetId, SiteFile>,
): ReadonlyMap<MediaAssetId, string> =>
  new Map([...addresses].map(([assetId, file]) => [assetId, file.url]));

/** What a search found: the post (`found`), none, or several the call may have made. */
export type Search =
  | { readonly _tag: "Found"; readonly platformPostId: string; readonly permalink: string | null }
  | { readonly _tag: "None" }
  | { readonly _tag: "Several" };

/** The search's posts, by how many match. */
export const searched = (
  matching: ReadonlyArray<{ readonly platformPostId: string; readonly permalink: string | null }>,
): Search => {
  const [only] = matching;
  if (only === undefined) return { _tag: "None" };
  return matching.length > 1 ? { _tag: "Several" } : { _tag: "Found", ...only };
};

/** A search as `find` answers it: the post, absent, or several. */
export const asFind = (search: Search): Live | Absent | Unknown => {
  if (search._tag === "Found") {
    return {
      _tag: "Live",
      platformPostId: search.platformPostId,
      permalink: search.permalink,
      found: true,
    };
  }
  if (search._tag === "None") return { _tag: "Absent" };
  return { _tag: "Unknown", reason: "severalOnSite" };
};

/**
 * A search for the post a call may have made, as `publish` (after an
 * answer lost) and `resume` answer it: the post, or unknown, for `reason`
 * when nothing or the search's own failure settles it.
 */
export const settledBy = <E extends Refusal>(
  search: Effect.Effect<Search, E>,
  reason: Unknown["reason"],
): Effect.Effect<Live | Unknown> =>
  search.pipe(
    Effect.map((found): Live | Unknown =>
      found._tag === "Found"
        ? {
            _tag: "Live",
            platformPostId: found.platformPostId,
            permalink: found.permalink,
            found: true,
          }
        : { _tag: "Unknown", reason: found._tag === "Several" ? "severalOnSite" : reason },
    ),
    Effect.orElseSucceed((): Unknown => ({ _tag: "Unknown", reason })),
  );

/** A web page's address, or null: anything else a site answers is not linked to. */
export const webAddress = (link: string | null | undefined): string | null => {
  const url = link === null || link === undefined ? null : URL.parse(link);
  return url !== null && (url.protocol === "https:" || url.protocol === "http:")
    ? (link ?? null)
    : null;
};
