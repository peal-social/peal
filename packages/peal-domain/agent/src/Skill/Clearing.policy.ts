import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropShelf } from "./DropShelf.rewrite.ts";
import { ShelfErased } from "./EraseShelf.command.ts";
import { Shelf } from "./Shelf.aggregate.ts";

/** Whenever a shelf is erased, remove its events: the rewrite id names it, so a redelivered event removes once. */
export class Clearing extends Domain.Policy(
  "Clearing",
  { from: Shelf, on: [ShelfErased] },
  { description: "Removes a person's own skills in a workspace once erased." },
) {}

export const ClearingLive = Clearing.toLayer(
  Effect.gen(function* () {
    const shelves = yield* Shelf;

    return Effect.fn(function* ({ source, envelope }) {
      yield* shelves
        .rewrite(source, DropShelf.make(), { rewriteId: `drop:${source.id}:${envelope.seq}` })
        .pipe(Effect.orDie);
    });
  }),
);
