import {
  createBoard as createPinterestBoard,
  listBoardSections,
  listBoards,
} from "@distilled.cloud/pinterest";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import type { Grant, ReadRefusal } from "../Adapter.ts";
import { unanswered } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { answerAs } from "../SdkHttp.ts";
import { type Failed, onPinterest, tokenRefused } from "./PinterestApi.ts";
import type { PinterestSettings } from "./PinterestSettings.ts";

// The `pinterestBoards` and `pinterestBoardSections` lookups: the boards a
// Pin may be saved to and their sections, a page at a time (Pinterest's
// `bookmark`). Made with the account's token, through the gate
// (`PlatformCalls.withToken`), by whatever serves the channel lookups. A
// bookmark Pinterest never gave, or a board that is not the account's, is
// refused as the input's (`ContentRefused`). From the old server's
// `pinterest-lookups.ts`.

/** One page of a list: its items and the bookmark of the next, if any. */
export interface Listed<A> {
  readonly items: ReadonlyArray<A>;
  readonly next: string | null;
}

// What the lookups read of Pinterest's pages (`answerAs`).
const page = <S extends Schema.Top>(item: S) =>
  Schema.Struct({
    bookmark: Schema.String.pipe(Schema.NullOr, Schema.optional),
    items: Schema.Array(item),
  });
const Board = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  privacy: Schema.String.pipe(Schema.NullOr, Schema.optional),
});
const Boards = page(Board);
const Sections = page(
  Schema.Struct({ id: Schema.String.pipe(Schema.NullOr, Schema.optional), name: Schema.String }),
);

export const pinterestLookups = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    /** What a lookup's failure means: a bookmark Pinterest never gave, or a board that is not the account's, is the input's. */
    const refused = (failed: Failed) => {
      if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
      if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
      if (tokenRefused(failed)) return TokenRefused.make();
      if (failed.status === 429) return RateLimited.make({ code: null, retryAfterMillis: null });
      if (failed.status === 400 || failed.status === 404)
        return ContentRefused.make({ code: "lookupInputRejected" });
      return Unavailable.make({ code: `http${failed.status}` });
    };
    const read = <A, E, R>(grant: Grant, call: Effect.Effect<A, E, R>) =>
      call.pipe(
        onPinterest(settings, grant.secret.accessToken),
        Effect.mapError(refused),
        Effect.provideService(PlatformHttp, http),
      );
    const paging = (bookmark: string | null) => ({
      page_size: 100,
      ...(bookmark === null ? {} : { bookmark }),
    });
    const nextOf = (bookmark: string | null | undefined) =>
      bookmark === undefined || bookmark === null || bookmark === "" ? null : bookmark;

    /** The account's boards, as publishing's `Lookups` answers `PinterestBoards`: `privacy` as Pinterest says it. */
    const boards = (
      grant: Grant,
      bookmark: string | null,
    ): Effect.Effect<
      Listed<{ readonly id: string; readonly name: string; readonly privacy: string | null }>,
      ReadRefusal | ContentRefused
    > =>
      read(grant, listBoards(paging(bookmark)).pipe(answerAs(Boards))).pipe(
        Effect.map(({ items, bookmark: next }) => ({
          items: items.map(({ id, name, privacy }) => ({ id, name, privacy: privacy ?? null })),
          next: nextOf(next),
        })),
      );

    /** A board's sections, as publishing's `Lookups` answers `PinterestBoardSections`. */
    const sections = (
      grant: Grant,
      boardId: string,
      bookmark: string | null,
    ): Effect.Effect<
      Listed<{ readonly id: string; readonly name: string }>,
      ReadRefusal | ContentRefused
    > =>
      read(
        grant,
        listBoardSections({ board_id: boardId, ...paging(bookmark) }).pipe(answerAs(Sections)),
      ).pipe(
        Effect.map(({ items, bookmark: next }) => ({
          // A section may come without an id, which nothing could refer to.
          items: items.flatMap(({ id, name }) =>
            id === undefined || id === null ? [] : [{ id, name }],
          ),
          next: nextOf(next),
        })),
      );

    const createBoard = (
      grant: Grant,
      input: {
        readonly name: string;
        readonly description: string | null;
        readonly privacy: "PUBLIC" | "SECRET";
      },
    ): Effect.Effect<
      { readonly id: string; readonly name: string; readonly privacy: string | null },
      ReadRefusal | ContentRefused
    > =>
      read(
        grant,
        createPinterestBoard({
          name: input.name,
          privacy: input.privacy,
          ...(input.description === null ? {} : { description: input.description }),
        }).pipe(answerAs(Board)),
      ).pipe(Effect.map(({ id, name, privacy }) => ({ id, name, privacy: privacy ?? null })));

    return { boards, sections, createBoard };
  });

/**
 * Pinterest's answers to the composer's lookups (publishing's `Lookups`,
 * through the gate): the boards and a board's sections, a page at a time.
 * Any other ask is not Pinterest's (`undefined`).
 */
export const pinterestLookup = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const { boards, sections } = yield* pinterestLookups(settings);

    return (
      grant: Grant,
      ask: Ask,
    ): Effect.Effect<Answer | undefined, ReadRefusal | ContentRefused> =>
      Match.value(ask).pipe(
        Match.tags({
          PinterestBoards: (req) =>
            boards(grant, req.cursor).pipe(
              Effect.map(({ items, next }): Answer => ({
                _tag: "PinterestBoards",
                boards: items,
                cursor: next,
              })),
            ),
          PinterestBoardSections: (req) =>
            sections(grant, req.boardId, req.cursor).pipe(
              Effect.map(({ items, next }): Answer => ({
                _tag: "PinterestBoardSections",
                sections: items,
                cursor: next,
              })),
            ),
        }),
        Match.orElse(() => Effect.undefined),
      );
  });
