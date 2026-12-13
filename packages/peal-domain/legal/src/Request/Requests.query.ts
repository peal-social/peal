import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { pageEndOf } from "../Cursor.ts";
import { InvalidCursor } from "../InvalidCursor.rejection.ts";
import { retention } from "../Retention.ts";
import { RequestIndex, RequestRow } from "./RequestIndex.ts";
import { RequestLedger } from "./RequestLedger.projection.ts";

/** How many records a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 25;
export const maxPageSize = 100;

/**
 * The records of the answers given to authorities' requests, newest first,
 * for every staff member, so someone besides the officer sees each one.
 */
export class Requests extends Domain.Query(
  "Requests",
  {
    success: RequestRow,
    paged: true,
    waitsFor: [RequestLedger],
    middleware: [Session],
    rejects: [StaffOnly, InvalidCursor],
  },
  {
    description: `Lists the answers given to authorities' requests, newest first: which officer answered, when, the authority, its reference and legal basis, about whom, what it asked for and how many records it held. Never what was handed over. Each record is kept ${retention.requests.years} years. Staff only.`,
  },
) {}

export const RequestsLive = Requests.toLayer(
  Effect.gen(function* () {
    const index = yield* RequestIndex;

    return Effect.fn(function* (_, page) {
      yield* staffOnly();
      const after = yield* pageEndOf(page.after);
      return yield* index.page({ after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
