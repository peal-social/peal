import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Feed } from "./Feed.aggregate.ts";
import type { Answer } from "./Reader.external.ts";
import { Reader } from "./Reader.external.ts";
import { ReadDue } from "./ReadFeed.command.ts";
import { RecordRead } from "./RecordRead.command.ts";

/**
 * Whenever a read is due, read the feed's address through the `Reader`,
 * with the validators of its last read, and record what it gave under the
 * read's number. Nothing holds the feed during the read. A reader that
 * breaks answers `unreachable`. Delivered twice, the read is made twice
 * and recorded once.
 */
export class Fetching extends Domain.Policy(
  "Fetching",
  { from: Feed, on: [ReadDue] },
  { description: "Reads a feed's address when a read is due, and records what it gave." },
) {}

export const FetchingLive = Fetching.toLayer(
  Effect.gen(function* () {
    const feeds = yield* Feed;
    const reader = yield* Reader;

    return Effect.fn(function* ({ source, event }) {
      const feed = yield* feeds.get(source);
      if (feed._tag !== "Following" || feed.pendingRead !== event.read) return;
      const answer = yield* reader
        .read({
          feedId: source.id,
          workspaceId: feed.workspaceId,
          address: feed.address,
          etag: feed.etag,
          lastModified: feed.lastModified,
        })
        .pipe(
          Effect.catchDefect(() =>
            Effect.succeed<Answer>({
              _tag: "Failed",
              failure: "unreachable",
              retryAfterMillis: null,
            }),
          ),
        );
      yield* feeds.send(RecordRead.make({ feedId: source.id, read: event.read, answer }));
    });
  }),
);
