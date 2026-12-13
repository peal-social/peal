import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Catalogue } from "./Catalogue.aggregate.ts";
import { DropAuthor } from "./DropAuthor.rewrite.ts";
import { DropCatalogue } from "./DropCatalogue.rewrite.ts";
import { CatalogueErased } from "./EraseCatalogue.command.ts";
import { AuthorForgotten } from "./ForgetAuthor.command.ts";

/**
 * Whenever the workspace's skills are erased, remove them; whenever a
 * person is to be forgotten as their author, rewrite them without the
 * person. The rewrite id names the event, so a redelivered one acts once.
 */
export class Emptying extends Domain.Policy(
  "Emptying",
  { from: Catalogue, on: [CatalogueErased, AuthorForgotten] },
  {
    description:
      "Removes the workspace's skills once erased, or the name of an author who closed their account.",
  },
) {}

export const EmptyingLive = Emptying.toLayer(
  Effect.gen(function* () {
    const catalogues = yield* Catalogue;

    return Effect.fn(function* ({ source, event, envelope }) {
      const rewriteId = `${event._tag}:${source.id}:${envelope.seq}`;
      if (event._tag === "CatalogueErased") {
        yield* catalogues.rewrite(source, DropCatalogue.make(), { rewriteId });
      } else {
        yield* catalogues.rewrite(source, DropAuthor.make({ userId: event.userId }), {
          rewriteId,
        });
      }
    }, Effect.orDie);
  }),
);
