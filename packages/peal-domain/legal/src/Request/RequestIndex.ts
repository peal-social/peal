import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type PageEnd, pageOf } from "../Cursor.ts";
import { RequestId } from "./Request.id.ts";
import { Covers, Subject } from "./Scope.ts";

/** The record of one answer, as the list shows it: never what was handed over. */
export const RequestRow = Schema.Struct({
  requestId: RequestId,
  answeredAt: Schema.DateTimeUtc,
  /** The officer who answered. */
  staffId: Schema.String,
  authority: Schema.String,
  reference: Schema.String,
  legalBasis: Schema.String,
  subject: Subject,
  covers: Covers,
  since: Schema.NullOr(Schema.DateTimeUtc),
  until: Schema.NullOr(Schema.DateTimeUtc),
  /** How many closed accounts the answer named; null until counted. */
  accounts: Schema.NullOr(Schema.Int),
  /** How many connections it held; null until counted, and when not covered. */
  connections: Schema.NullOr(Schema.Int),
});
export type RequestRow = typeof RequestRow.Type;

/**
 * The records of the answers outside the model: the `RequestLedger`
 * projection writes it and the `Requests` query reads it. Production keeps
 * it in Postgres beside the holds; stories, in memory.
 */
export class RequestIndex extends Context.Service<
  RequestIndex,
  {
    /** Keeps an answer's record, leaving one the index has as it is. */
    readonly put: (row: RequestRow) => Effect.Effect<void>;
    /** Sets how many records an answer held. */
    readonly count: (
      requestId: RequestId,
      counts: { readonly accounts: number; readonly connections: number | null },
    ) => Effect.Effect<void>;
    /** Deletes an answer's record. */
    readonly remove: (requestId: RequestId) => Effect.Effect<void>;
    /** One page of the records, newest first. */
    readonly page: (page: {
      readonly after: Option.Option<PageEnd>;
      readonly take: number;
    }) => Effect.Effect<Domain.Query.Page<RequestRow>>;
  }
>()("Peal/Legal/RequestIndex") {}

/** An index in memory, for stories and tests. */
export const memoryRequestIndex = () => {
  const rows = new Map<string, RequestRow>();
  return Layer.succeed(RequestIndex, {
    put: (row) =>
      Effect.sync(() => {
        if (!rows.has(row.requestId)) rows.set(row.requestId, row);
      }),
    count: (requestId, counts) =>
      Effect.sync(() => {
        const row = rows.get(requestId);
        if (row !== undefined) rows.set(requestId, { ...row, ...counts });
      }),
    remove: (requestId) => Effect.sync(() => void rows.delete(requestId)),
    page: (page) =>
      Effect.sync(() =>
        pageOf([...rows.values()], (row) => ({ at: row.answeredAt, id: row.requestId }), page),
      ),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryRequestIndex = Layer.suspend(memoryRequestIndex);
