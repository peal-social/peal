import * as Schema from "effect/Schema";

/**
 * A person's sign-in to an ad network for a workspace: the connection its
 * ad accounts are read and spent through (2 of the 3 APIs compared that
 * have ads say "connection"). The server makes the id, a digest of the
 * workspace, the network and the person's id there, so it names no one;
 * its token stays in the server's store, never in an event.
 */
export const ConnectionId = Schema.String.pipe(Schema.brand("ConnectionId"));
export type ConnectionId = typeof ConnectionId.Type;
