import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { signedIn } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { pageEndOf } from "../Cursor.ts";
import { InvalidCursor } from "../InvalidCursor.rejection.ts";
import { retention } from "../Retention.ts";
import { Connection } from "./Connection.ts";
import { Journal } from "./Journal.ts";

/** How many connections a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 50;
export const maxPageSize = 500;

/**
 * The caller's own connections that created, changed or deleted content,
 * newest first, as the law has Peal keep them (GDPR Article 15: a person's
 * copy of their data lists them).
 */
export class Connections extends Domain.Query(
  "Connections",
  {
    success: Connection,
    paged: true,
    middleware: [Session],
    rejects: [NotSignedIn, InvalidCursor],
  },
  {
    description: `Lists the caller's own requests that created, changed or deleted content, newest first: when, from which address, over which protocol and how they signed in, never what they carried. French law has Peal keep each ${retention.connections.years} year from when it was made, whether or not the account is closed, and hand it only to an authority that asks in writing.`,
  },
) {}

/** Someone signed in reads their own connections, and nobody else's. */
export const ConnectionsLive = Connections.toLayer(
  Effect.gen(function* () {
    const journal = yield* Journal;
    return Effect.fn(function* (_, page) {
      const { userId } = yield* signedIn();
      const after = yield* pageEndOf(page.after);
      return yield* journal.page(userId, yield* DateTime.now, { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
