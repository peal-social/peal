import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Article } from "../Article/Article.aggregate.ts";
import { PublishingStarted } from "../Article/StartPublishing.command.ts";
import { ChangeArticle, changeIdOf } from "../Change/ChangeArticle.saga.ts";
import { UnpublishRequested } from "../Change/UnpublishArticle.command.ts";
import { UpdateRequested } from "../Change/UpdateArticle.command.ts";
import { roundIdOf } from "./Round.id.ts";
import { SendArticle } from "./SendArticle.saga.ts";

/**
 * Whenever an article's round starts, send it; whenever a member asks for
 * its post on the site to change, make the change. Each run is keyed by
 * the round or the change, so a policy that runs twice starts each once.
 */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Article, on: [PublishingStarted, UnpublishRequested, UpdateRequested] },
  {
    description:
      "Starts sending an article whose time came, and each change of its post a member asked for.",
  },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const sends = yield* SendArticle;
    const changes = yield* ChangeArticle;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "PublishingStarted") {
        yield* sends.start(roundIdOf(source.id, event.round), {
          articleId: source.id,
          round: event.round,
        });
        return;
      }
      yield* changes.start(changeIdOf(source.id, event.change), {
        articleId: source.id,
        change: event.change,
      });
    });
  }),
);
