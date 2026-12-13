import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import type { Grant, ReadRefusal } from "../Adapter.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import type { ContentRefused } from "../Refusal/ContentRefused.ts";
import { youtubeLookups } from "./YouTubeAdapter.ts";

/** A page of playlists: YouTube's most. */
const playlistsPage = 50;

/** The country categories are read for when the composer names none, as the old server did. */
const defaultRegion = "US";

/**
 * YouTube's answers to the composer's lookups (publishing's `Lookups`,
 * through the gate): the channel's playlists a page at a time, and the
 * categories a video can be filed under in a country, titles in the
 * language asked. Any other ask is not YouTube's (`undefined`).
 */
export const youtubeLookup = Effect.gen(function* () {
  const http = yield* PlatformHttp;

  return (
    grant: Grant,
    ask: Ask,
  ): Effect.Effect<Answer | undefined, ReadRefusal | ContentRefused> =>
    Match.value(ask).pipe(
      Match.tags({
        YouTubePlaylists: (a) =>
          youtubeLookups.playlists(grant, { limit: playlistsPage, cursor: a.cursor }).pipe(
            Effect.map(({ items, nextCursor }): Answer => ({
              _tag: "YouTubePlaylists",
              playlists: items,
              cursor: nextCursor,
            })),
            Effect.provideService(PlatformHttp, http),
          ),
        YouTubeCaptions: (a) =>
          youtubeLookups.captions(grant, a.videoId).pipe(
            Effect.map((captions): Answer => ({ _tag: "YouTubeCaptions", captions })),
            Effect.provideService(PlatformHttp, http),
          ),
        YouTubeVideoCategories: (a) =>
          youtubeLookups
            .videoCategories(grant, {
              region: a.regionCode ?? defaultRegion,
              language: a.language,
            })
            .pipe(
              Effect.map((categories): Answer => ({ _tag: "YouTubeVideoCategories", categories })),
              Effect.provideService(PlatformHttp, http),
            ),
      }),
      Match.orElse(() => Effect.undefined),
    );
});
