import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { createPosts } from "../Permissions.ts";
import { FeedAddress, keptAddress } from "./Address.ts";
import { ReadFailure } from "./Entry.ts";
import { FeedId } from "./Feed.id.ts";
import { FeedAddressRefused } from "./FeedAddressRefused.rejection.ts";
import { FeedTemplateInvalid } from "./FeedTemplateInvalid.rejection.ts";
import { Reader } from "./Reader.external.ts";
import { checkAddress } from "./Reading.ts";
import { defaultTemplate, keptTemplate, templateProblem, writtenFrom } from "./Template.ts";

/** How many of a feed's newest items a preview shows. */
export const previewItems = 5;

/** One item as a post made from it would say it: none when the template writes nothing from it. */
export const PreviewItem = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
  text: Schema.NullOr(Schema.String),
});

/** What a preview found: the feed's title and its newest items, or why it could not be read. */
export const Preview = Schema.Union([
  Schema.TaggedStruct("Read", {
    title: Schema.NullOr(Schema.String),
    items: Schema.Array(PreviewItem),
  }),
  Schema.TaggedStruct("Failed", { failure: ReadFailure }),
]);
export type Preview = typeof Preview.Type;

/**
 * Read a feed's address once, before it is followed, and show what its
 * newest items would make with the template: nothing is kept, no item is
 * claimed, so following it afterwards makes posts of new items only, as
 * ever. The address and the template are checked as following checks them.
 */
export class PreviewFeed extends Domain.Query(
  "PreviewFeed",
  {
    input: { address: FeedAddress, template: Schema.NullOr(Schema.String) },
    success: Preview,
    middleware: [Session],
    rejects: [MissingPermission, FeedAddressRefused, FeedTemplateInvalid],
  },
  {
    description: `Reads a feed's address once and shows its ${previewItems} newest items as the posts the template would write from them, keeping nothing. Needs post:create.`,
  },
) {}

/** A member who may write posts, reading the address for their workspace. */
export const PreviewFeedLive = PreviewFeed.toLayer(
  Effect.gen(function* () {
    const reader = yield* Reader;

    return Effect.fn(function* ({ address, template }) {
      const actor = yield* memberWith(createPosts);
      yield* checkAddress(address);
      const written = template === null ? defaultTemplate : keptTemplate(template);
      const problem = templateProblem(written);
      if (problem !== undefined) {
        return yield* FeedTemplateInvalid.make({
          reason: problem.reason,
          placeholder: "placeholder" in problem ? problem.placeholder : null,
        });
      }
      const answer = yield* reader.read({
        feedId: FeedId.make(`preview:${actor.workspaceId}`),
        workspaceId: actor.workspaceId,
        address: keptAddress(address),
        etag: null,
        lastModified: null,
      });

      if (answer._tag === "Failed") return { _tag: "Failed" as const, failure: answer.failure };
      if (answer._tag === "NotModified") return { _tag: "Read" as const, title: null, items: [] };
      return {
        _tag: "Read" as const,
        title: answer.title,
        items: answer.items.slice(0, previewItems).map((entry) => ({
          title: entry.title,
          link: entry.link,
          publishedAt: entry.publishedAt,
          text: writtenFrom(written, entry) ?? null,
        })),
      };
    });
  }),
);
