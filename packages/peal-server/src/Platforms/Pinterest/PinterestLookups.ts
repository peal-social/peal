import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Answer, Ask } from "peal-domain-publishing/Lookup/Ask";
import type { Grant, ReadRefusal } from "../Adapter.ts";
import { bodyAs, unanswered } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { pinterestCodeOf, pinterestRest } from "./PinterestRest.ts";
import type { PinterestSettings } from "./PinterestSettings.ts";

// The `pinterestBoards` and `pinterestBoardSections` lookups: the boards a
// Pin may be saved to and their sections, a page at a time (Pinterest's
// `bookmark`). Made with the account's token, through the gate
// (`PlatformCalls.withToken`), by whatever serves the channel lookups. A
// bookmark Pinterest never gave, or a board that is not the account's, is
// refused as the input's (`ContentRefused`). From the old server's
// `pinterest-lookups.ts`.

const page = <Item extends Schema.Top>(item: Item) =>
  Schema.Struct({ bookmark: Schema.optional(Schema.NullOr(Schema.String)), items: Schema.Array(item) });

const Boards = page(Schema.Struct({ id: Schema.String, name: Schema.String, privacy: Schema.optional(Schema.NullOr(Schema.String)) }));
// A section may come without an id, which nothing could refer to.
const Sections = page(Schema.Struct({ id: Schema.optional(Schema.NullOr(Schema.String)), name: Schema.String }));

/** One page of a list: its items and the bookmark of the next, if any. */
export interface Listed<A> {
  readonly items: ReadonlyArray<A>;
  readonly next: string | null;
}

export const pinterestLookups = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const rest = pinterestRest(yield* PlatformHttp, settings);
    const read = <A>(grant: Grant, path: string, bookmark: string | null, schema: Schema.Codec<A, unknown>) =>
      Effect.gen(function* () {
        const answer = yield* rest
          .get(grant.secret.accessToken, path, { page_size: "100", ...(bookmark === null ? {} : { bookmark }) })
          .pipe(Effect.mapError(unanswered));
        if (answer.status === 401 && pinterestCodeOf(answer) !== null) return yield* new TokenRefused();
        if (answer.status === 429) return yield* new RateLimited({ code: null, retryAfterMillis: null });
        if (answer.status === 400 || answer.status === 404) return yield* new ContentRefused({ code: "lookupInputRejected" });
        if (answer.status !== 200) return yield* new Unavailable({ code: `http${answer.status}` });
        return yield* Option.match(bodyAs(schema)(answer), {
          onNone: () => Effect.fail(new Unavailable({ code: "unreadableAnswer" })),
          onSome: Effect.succeed,
        });
      });
    const nextOf = (bookmark: string | null | undefined) => (bookmark === undefined || bookmark === null || bookmark === "" ? null : bookmark);

    /** The account's boards, as publishing's `Lookups` answers `PinterestBoards`: `privacy` as Pinterest says it. */
    const boards = (grant: Grant, bookmark: string | null): Effect.Effect<Listed<{ readonly id: string; readonly name: string; readonly privacy: string | null }>, ReadRefusal | ContentRefused> =>
      read(grant, "/v5/boards", bookmark, Boards).pipe(
        Effect.map(({ items, bookmark: next }) => ({
          items: items.map(({ id, name, privacy }) => ({ id, name, privacy: privacy ?? null })),
          next: nextOf(next),
        })),
      );

    /** A board's sections, as publishing's `Lookups` answers `PinterestBoardSections`. */
    const sections = (grant: Grant, boardId: string, bookmark: string | null): Effect.Effect<Listed<{ readonly id: string; readonly name: string }>, ReadRefusal | ContentRefused> =>
      read(grant, `/v5/boards/${encodeURIComponent(boardId)}/sections`, bookmark, Sections).pipe(
        Effect.map(({ items, bookmark: next }) => ({
          items: items.flatMap(({ id, name }) => (id === undefined || id === null ? [] : [{ id, name }])),
          next: nextOf(next),
        })),
      );

    return { boards, sections };
  });

/**
 * Pinterest's answers to the composer's lookups (publishing's `Lookups`,
 * through the gate): the boards and a board's sections, a page at a time.
 * Any other ask is not Pinterest's (`undefined`).
 */
export const pinterestLookup = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const { boards, sections } = yield* pinterestLookups(settings);
    return (grant: Grant, ask: Ask): Effect.Effect<Answer | undefined, ReadRefusal | ContentRefused> => {
      switch (ask._tag) {
        case "PinterestBoards":
          return boards(grant, ask.cursor).pipe(
            Effect.map(({ items, next }): Answer => ({ _tag: "PinterestBoards", boards: items, cursor: next })),
          );
        case "PinterestBoardSections":
          return sections(grant, ask.boardId, ask.cursor).pipe(
            Effect.map(({ items, next }): Answer => ({ _tag: "PinterestBoardSections", sections: items, cursor: next })),
          );
        default:
          return Effect.succeed(undefined);
      }
    };
  });
