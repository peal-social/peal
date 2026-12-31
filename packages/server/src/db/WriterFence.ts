import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Fragment, Statement } from "effect/sql/Statement";
import { ensureWriterTable } from "./OperationalStoreDdl.ts";
import { PgSafeInt } from "./PlatformStoreDdl.ts";

const DEFAULT_POLL_INTERVAL: Duration.Input = "5 seconds";

/** A poll that PostgreSQL never answers must not keep the next one from running. */
const POLL_TIMEOUT: Duration.Input = "10 seconds";

/** How long a server that was fenced may take to close what it has open before it exits anyway. */
const FENCED_SHUTDOWN_LIMIT: Duration.Input = "10 seconds";

const writerPollMs = Metric.gauge("peal.postgres.writer_poll_ms", {
  description: "Round trip of the last read of the writer generation from PostgreSQL",
});

/** Another server has claimed the database since this one started, so this one may not write. */
export class WriterFencedError extends Schema.TaggedError<
  WriterFencedError,
  { readonly brand: unique symbol }
>()("WriterFencedError", {
  /** Null when the row is gone, for instance because the database was restored. */
  currentGeneration: Schema.NullOr(Schema.Int),
  expectedGeneration: Schema.Int,
}) {
  override get message(): string {
    return `Another Peal server took over this database (writer generation ${String(this.currentGeneration)}, this server holds ${String(this.expectedGeneration)})`;
  }
}

export interface WriterFenceShape {
  /**
   * Fails once this server is known to be fenced. Asks nothing of PostgreSQL. The domain runtime
   * hides why a command failed, so this is how its callers tell.
   */
  readonly check: Effect.Effect<void, WriterFencedError>;
  readonly generation: number;
  /**
   * Runs `effect` in a transaction that holds the writer generation in place, or fails without
   * running it when another server has claimed the database.
   */
  readonly write: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Schema.SchemaError | SqlError.SqlError | WriterFencedError, R>;
  /**
   * The same in one round trip, for a write that is a single statement. That statement must change
   * nothing unless the condition it is given holds.
   */
  readonly writeStatement: (
    statementWhen: (isCurrent: Fragment) => Statement<unknown>,
  ) => Effect.Effect<void, Schema.SchemaError | SqlError.SqlError | WriterFencedError>;
}

/** Lets only the server that started last write to a PostgreSQL database. */
export class WriterFence extends Context.Service<WriterFence, WriterFenceShape>()(
  "Peal/WriterFence",
) {}

/** Fails when this server was fenced. A server without PostgreSQL never is. */
export const haltIfFenced: Effect.Effect<void, WriterFencedError> = Effect.flatMap(
  Effect.serviceOption(WriterFence),
  Option.match({ onNone: () => Effect.void, onSome: (fence) => fence.check }),
);

/** The claim of this server, for direct writes. PostgreSQL without one is a mistake in the wiring. */
export const requireWriterFence: Effect.Effect<WriterFenceShape> = Effect.flatMap(
  Effect.serviceOption(WriterFence),
  Option.match({
    onNone: () => Effect.die(new Error("PostgreSQL is in use without a WriterFence")),
    onSome: (fence) => Effect.succeed(fence),
  }),
);

const GenerationRow = Schema.Struct({ generation: PgSafeInt });

const claimGeneration = (sql: SqlClient) =>
  Effect.gen(function* () {
    yield* ensureWriterTable(sql);

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // PostgreSQL lets new FOR SHARE locks join the ones an UPDATE of the row waits for, so a
        // busy older server could keep this one waiting for good. Table locks are first come,
        // first served. New writes wait behind this one, so it gives up when an older one hangs.
        yield* sql`SET LOCAL lock_timeout = '10s'`;
        yield* sql`LOCK TABLE peal_writer IN EXCLUSIVE MODE`;
        const claimed = yield* SqlSchema.findOne({
          Request: Schema.Void,
          Result: GenerationRow,
          execute: () => sql`
            INSERT INTO peal_writer (id, generation) VALUES (1, 1)
            ON CONFLICT (id) DO UPDATE
            SET generation = peal_writer.generation + 1, updated_at = now()
            RETURNING generation
          `,
        })(undefined).pipe(Effect.catchTag("NoSuchElementError", Effect.die));

        return claimed.generation;
      }),
    );
  });

/**
 * Claims the database for this server, before anything loads or writes domain state. Every server
 * that claimed it earlier is fenced from then on: its writes fail, and `onFenced` runs there once,
 * after its next write or poll.
 */
export const makeWriterFenceLayer = (options: {
  readonly onFenced: (error: WriterFencedError) => Effect.Effect<void>;
  readonly pollInterval?: Duration.Input;
}): Layer.Layer<WriterFence, Schema.SchemaError | SqlError.SqlError, SqlClient> =>
  Layer.effect(
    WriterFence,
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const generation = yield* claimGeneration(sql);
      yield* Effect.logInfo("Claimed the PostgreSQL database for this server").pipe(
        Effect.annotateLogs({ writerGeneration: generation }),
      );

      const fenced = yield* Deferred.make<void, WriterFencedError>();
      const check = Effect.suspend(() =>
        Deferred.isDoneUnsafe(fenced) ? Deferred.await(fenced) : Effect.void,
      );

      const expectGeneration = (
        maybeRow: Option.Option<typeof GenerationRow.Type>,
      ): Effect.Effect<void, WriterFencedError> =>
        Effect.gen(function* () {
          const currentGeneration = Option.getOrNull(maybeRow)?.generation ?? null;
          if (currentGeneration === generation) {
            return;
          }

          const error = new WriterFencedError({
            currentGeneration,
            expectedGeneration: generation,
          });
          const isFirst = yield* Deferred.fail(fenced, error);
          if (isFirst) {
            yield* Effect.logError(error.message);
            yield* options.onFenced(error);
          }

          return yield* error;
        });

      const readGeneration = SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: GenerationRow,
        execute: () => sql`SELECT generation FROM peal_writer WHERE id = 1`,
      });
      const holdGeneration = SqlSchema.findOneOption({
        Request: Schema.Void,
        Result: GenerationRow,
        execute: () => sql`SELECT generation FROM peal_writer WHERE id = 1 FOR SHARE`,
      });

      const poll = Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        const maybeRow = yield* readGeneration(undefined).pipe(Effect.timeout(POLL_TIMEOUT));
        const endedMs = yield* Clock.currentTimeMillis;
        yield* Metric.update(writerPollMs, endedMs - startedMs);
        yield* expectGeneration(maybeRow);
      }).pipe(
        Effect.catchTag(["SchemaError", "SqlError", "TimeoutError"], (error) =>
          Effect.logWarning("Could not read the writer generation from PostgreSQL", error),
        ),
        // A span every few seconds would say nothing the gauge doesn't.
        Effect.withTracerEnabled(false),
      );
      yield* poll.pipe(
        Effect.delay(options.pollInterval ?? DEFAULT_POLL_INTERVAL),
        Effect.forever,
        Effect.catchTag("WriterFencedError", () => Effect.void),
        Effect.forkScoped,
      );

      return {
        check,
        generation,
        write: (effect) =>
          Effect.andThen(
            check,
            sql.withTransaction(
              Effect.gen(function* () {
                const maybeRow = yield* holdGeneration(undefined);
                yield* expectGeneration(maybeRow);

                return yield* effect;
              }),
            ),
          ),
        writeStatement: (statementWhen) => {
          const isCurrent = sql`EXISTS (SELECT 1 FROM fence WHERE generation = ${generation}::bigint)`;
          const writeAndRead = SqlSchema.findOneOption({
            Request: Schema.Void,
            Result: GenerationRow,
            execute: () => sql`
              WITH fence AS MATERIALIZED (
                SELECT generation FROM peal_writer WHERE id = 1 FOR SHARE
              ),
              written AS (${statementWhen(isCurrent)})
              SELECT generation FROM fence
            `,
          });

          return check.pipe(
            Effect.andThen(writeAndRead(undefined)),
            Effect.flatMap(expectGeneration),
          );
        },
      };
    }),
  );

/**
 * Runs a server until it ends, or until it is fenced. Then it fails, so that the process exits even
 * when the server does not close in time.
 */
export const runUntilFenced = <E, R>(
  launch: (
    onFenced: (error: WriterFencedError) => Effect.Effect<void>,
  ) => Effect.Effect<never, E, R>,
): Effect.Effect<never, E | WriterFencedError, R> =>
  Effect.gen(function* () {
    const fenced = yield* Deferred.make<never, WriterFencedError>();
    const server = yield* Effect.forkDetach(
      launch((error) => Effect.asVoid(Deferred.fail(fenced, error))),
    );

    return yield* Effect.raceFirst(Fiber.join(server), Deferred.await(fenced)).pipe(
      Effect.onError(() =>
        Deferred.isDoneUnsafe(fenced)
          ? Effect.asVoid(Effect.timeoutOption(Fiber.interrupt(server), FENCED_SHUTDOWN_LIMIT))
          : Fiber.interrupt(server),
      ),
    );
  });
