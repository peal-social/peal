import * as Domain from "@alchemy.run/domain";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

/** Whether the library of the workspace the command names lists the media the command names. */
export class LibraryFile extends Domain.RequestContext<LibraryFile>()(
  "Peal/LibraryFile",
  Schema.Struct({ listed: Schema.Boolean }),
) {}

/**
 * Looks a file up in the workspace's library on the server. Files uploaded over the REST API or
 * added by URL are listed there without any command, so `MediaAsset` knows nothing about them.
 */
export class MediaLibrary extends RpcMiddleware.Service<MediaLibrary, { provides: LibraryFile }>()(
  "Peal/MediaLibrary",
) {}
