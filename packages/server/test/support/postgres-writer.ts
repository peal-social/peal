import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Statement from "effect/sql/Statement";
import { makeWriterFenceLayer, WriterFence } from "../../src/db/WriterFence.ts";
import { makePostgresSqlLayer } from "../../src/runtime/PostgresClusterRuntime.ts";

/** The claim a server makes as it starts, on connections it is given. */
export const WriterFenceClaimed = makeWriterFenceLayer({ onFenced: () => Effect.void });

/**
 * The connections of a server, which claims the database as it starts. Whatever only looks at the
 * database from outside uses `makePostgresSqlLayer`, because a claim fences the server under test.
 */
export const makePostgresWriterLayer = (
  databaseUrl: Redacted.Redacted<string>,
  maxConnections?: number,
) => WriterFenceClaimed.pipe(Layer.provideMerge(makePostgresSqlLayer(databaseUrl, maxConnections)));

/** For tests whose `SqlClient` is a fake, which no other server can claim. */
export const WriterFenceOpen = Layer.succeed(WriterFence, {
  check: Effect.void,
  generation: 1,
  write: (effect) => effect,
  writeStatement: (statementWhen) =>
    Effect.asVoid(statementWhen(Statement.fragment([Statement.literal("TRUE")]))),
});
