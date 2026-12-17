import * as PgClient from "@effect/sql-pg/PgClient";
import { PGlite } from "@electric-sql/pglite";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import { SqlError, UnknownError } from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

interface SharedPgliteState {
  activeSchema: string | null;
  readonly db: PGlite;
  schemaCounter: number;
  readonly semaphore: Semaphore.Semaphore;
}

let sharedStatePromise: Promise<SharedPgliteState> | null = null;

const getSharedPglite = (): Promise<SharedPgliteState> => {
  if (sharedStatePromise === null) {
    sharedStatePromise = (async () => {
      const db = new PGlite();
      await db.waitReady;

      return {
        activeSchema: null,
        db,
        schemaCounter: 0,
        semaphore: Semaphore.makeUnsafe(1),
      };
    })();
  }

  return sharedStatePromise;
};

const toSqlError = (operation: "connect" | "execute", cause: unknown): SqlError =>
  new SqlError({
    reason: new UnknownError({
      cause,
      message: cause instanceof Error ? cause.message : String(cause),
      operation,
    }),
  });

const normalizeParams = (params: ReadonlyArray<unknown>): unknown[] =>
  params.map((value) => (value === undefined ? null : value));

const makePgliteConnection = (state: SharedPgliteState, schemaName: string): Connection => {
  const ensureSchema = async () => {
    if (state.activeSchema !== schemaName) {
      await state.db.exec(`SET search_path TO "${schemaName}", public`);
      state.activeSchema = schemaName;
    }
  };

  const runRows = (
    sql: string,
    params: ReadonlyArray<unknown>,
    transformRows: (<A extends object>(row: ReadonlyArray<A>) => ReadonlyArray<A>) | undefined,
  ): Effect.Effect<ReadonlyArray<object>, SqlError> =>
    Effect.tryPromise({
      catch: (cause) => toSqlError("execute", cause),
      try: async () => {
        await ensureSchema();
        const result = await state.db.query<object>(sql, normalizeParams(params));
        const rows: ReadonlyArray<object> = result.rows;

        return transformRows !== undefined ? transformRows(rows) : rows;
      },
    });

  const runValues = (
    sql: string,
    params: ReadonlyArray<unknown>,
  ): Effect.Effect<ReadonlyArray<ReadonlyArray<unknown>>, SqlError> =>
    Effect.tryPromise({
      catch: (cause) => toSqlError("execute", cause),
      try: async () => {
        await ensureSchema();
        const result = await state.db.query<ReadonlyArray<unknown>>(sql, normalizeParams(params), {
          rowMode: "array",
        });

        return result.rows;
      },
    });

  return {
    execute: runRows,
    executeRaw: (sql, params) =>
      Effect.tryPromise({
        catch: (cause) => toSqlError("execute", cause),
        try: async () => {
          await ensureSchema();

          return await state.db.query(sql, normalizeParams(params));
        },
      }),
    executeStream: (sql, params, transformRows) =>
      Stream.unwrap(Effect.map(runRows(sql, params, transformRows), Stream.fromIterable)),
    executeUnprepared: runRows,
    executeValues: runValues,
    executeValuesUnprepared: runValues,
  };
};

/**
 * In-process PostgreSQL `SqlClient` backed by `@electric-sql/pglite` (WASM Postgres).
 *
 * Shares a single booted PGlite instance per process while isolating each layer into its own
 * PostgreSQL schema (`peal_t_<n>`) dropped on scope release, serialized through a 1-permit
 * semaphore so concurrent `withTransaction` fibers execute real Postgres locks cleanly.
 */
export const PgliteSqlLayer: Layer.Layer<SqlClient.SqlClient, SqlError> = Layer.effect(
  SqlClient.SqlClient,
  Effect.gen(function* () {
    const state = yield* Effect.tryPromise({
      catch: (cause) => toSqlError("connect", cause),
      try: getSharedPglite,
    });

    const schemaName = yield* state.semaphore.withPermit(
      Effect.tryPromise({
        catch: (cause) => toSqlError("connect", cause),
        try: async () => {
          state.schemaCounter += 1;
          const name = `peal_t_${String(state.schemaCounter)}`;
          await state.db.exec(`CREATE SCHEMA "${name}"`);

          return name;
        },
      }),
    );

    yield* Effect.addFinalizer(() =>
      state.semaphore
        .withPermit(
          Effect.tryPromise({
            catch: (cause) => toSqlError("execute", cause),
            try: async () => {
              if (state.activeSchema === schemaName) {
                await state.db.exec("SET search_path TO public");
                state.activeSchema = null;
              }
              await state.db.exec(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
            },
          }),
        )
        .pipe(Effect.ignore),
    );

    const connection = makePgliteConnection(state, schemaName);
    const acquirers = SqlClient.makeSqliteAcquirers({
      connection: Effect.succeed(connection),
      semaphore: state.semaphore,
    });

    return yield* SqlClient.make({
      acquirer: acquirers.acquirer,
      borrower: acquirers.borrower,
      compiler: PgClient.makeCompiler(),
      driver: "pglite",
      onCommitFailure: acquirers.onCommitFailure,
      spanAttributes: [["db.system.name", "postgresql"]],
      transactionAcquirer: acquirers.transactionAcquirer,
    });
  }),
).pipe(Layer.provide(Reactivity.layer));
