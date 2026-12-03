import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FeedAddress } from "./Address.ts";
import { Entry, ReadFailure } from "./Entry.ts";
import { FeedId } from "./Feed.id.ts";

/** The most items of a document read, the first ones it lists. */
export const maxItemsRead = 500;

/** What a read gave: the feed's items, its title, and the validators to send back next time. */
export const Answer = Schema.Union([
  Schema.TaggedStruct("Read", {
    title: Schema.NullOr(Schema.String),
    etag: Schema.NullOr(Schema.String),
    lastModified: Schema.NullOr(Schema.String),
    items: Schema.Array(Entry).check(Schema.isMaxLength(maxItemsRead)),
  }),
  // The host answered 304 to the validators sent: nothing changed.
  Schema.TaggedStruct("NotModified", {}),
  Schema.TaggedStruct("Failed", {
    failure: ReadFailure,
    // How long the host asked to wait (`Retry-After`), when it said.
    retryAfterMillis: Schema.NullOr(Schema.Int),
  }),
]);
export type Answer = typeof Answer.Type;

/**
 * The web, as a feed's reads reach it. The server implements it over the
 * guarded public HTTP client:
 *
 * - RSS 2.0, Atom 1.0 or JSON Feed 1.1, told from the body, never the
 *   content type; XML parsed in strict mode, never expanding an entity a
 *   DOCTYPE declares nor fetching an external one, an unknown entity
 *   failing the parse, with depth and element bounds.
 * - 2 MiB at most (a byte past it read, so a longer answer is
 *   `tooLarge`), three redirects followed, each through the guard, 20
 *   seconds for the whole read, no credentials, the validators of the last
 *   read sent back (a 304 answers `NotModified`).
 * - Every connection refused to an address of the server's own network,
 *   after DNS resolution: the model refuses what an address's text gives
 *   away (`Address.ts`), and only the reader sees what a name resolves
 *   to. A name that resolves to a public address when checked and to
 *   another when fetch connects is not caught, as on the old server.
 * - Its spans off, and its logs by host only: the address may hold a
 *   token, and what a feed says never reaches a log or a trace.
 * - Each item made storable: plain text lines, absolute HTTP(S) addresses,
 *   a title, link and summary cut to what a template places, and its
 *   identity kept as a SHA-256 (`digest`).
 *
 * It only reads, so it is safe to ask twice.
 */
export class Reader extends Domain.ExternalSystem(
  "Reader",
  {
    read: {
      args: {
        feedId: FeedId,
        workspaceId: WorkspaceId,
        address: FeedAddress,
        etag: Schema.NullOr(Schema.String),
        lastModified: Schema.NullOr(Schema.String),
      },
      success: Answer,
    },
  },
  {
    description:
      "Reads a web feed's address: its items, or that nothing changed, or why it could not.",
  },
) {}
