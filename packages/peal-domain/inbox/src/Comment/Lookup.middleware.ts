import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { Facts } from "./Facts.context.ts";

/**
 * Reads what the inbox's decisions need to know of the comment a command
 * names, before the command reaches its aggregate, and provides it as
 * `Facts`. List it after `Session` and `Audited`. The server implements it:
 *
 * 1. Read the command's `commentId` from its input, and the comment from
 *    the `CommentStore` (`facts`).
 * 2. Ask the social accounts model's `Access` view for the social account's platform,
 *    scopes and whether it is turned off, and the server's switches for the
 *    platform, to work out `replying`.
 * 3. Take the platform's limit on a reply (publishing's text rules for the
 *    platform; on Mastodon, the mention put first counts).
 *
 * Only ids and flags cross into the command: the comment's text and author
 * stay in the store.
 */
export class Lookup extends RpcMiddleware.Service<Lookup, { provides: Facts }>()(
  "Peal/Inbox/Lookup",
) {}
