import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { sharedDrizzle } from "./SharedDrizzle.ts";

/** A fake's state, read and written as one step. */
export interface FakeStateStore<S> {
  readonly update: <A>(change: (state: S) => readonly [A, S]) => Effect.Effect<A>;
}

/** A fake's state in this process's memory. */
export const memoryFakeState = <S>(initial: S): FakeStateStore<S> => {
  let state = initial;
  return {
    update: (change) =>
      Effect.sync(() => {
        const [answer, next] = change(state);
        state = next;
        return answer;
      }),
  };
};

/**
 * A fake's state in one row of the index database (`peal_test.fakes`,
 * under `name`), which the Api and every runner of a developer's stage
 * share: the test routes read and set it on the Api, while the runners
 * call the fake. Each change runs in a transaction holding the row, so the
 * processes take turns. Only where the fakes are on, which a server's stage
 * never is; the table is made here, apart from the migrations.
 */
export const fakeStateOnPostgres = <S, E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
  name: string,
  schema: Schema.Codec<S, unknown>,
  initial: S,
) =>
  Effect.gen(function* () {
    // Through the schema's JSON codec, so instants (`DateTimeUtc`) are kept as strings.
    const json = schema.pipe(Schema.toCodecJson, Schema.fromJsonString);
    const decode = Schema.decodeUnknownEffect(json);
    const encode = Schema.encodeEffect(json);
    const { db, run } = yield* sharedDrizzle(url);
    const empty = yield* encode(initial);
    // The Api and both runners start together: one makes the table at a time.
    yield* run(
      db.transaction(() =>
        Effect.gen(function* () {
          yield* db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('peal-test/fakes'))`);
          yield* db.execute(sql`CREATE SCHEMA IF NOT EXISTS peal_test`);
          yield* db.execute(
            sql`CREATE TABLE IF NOT EXISTS peal_test.fakes (name TEXT PRIMARY KEY, state TEXT NOT NULL)`,
          );
          yield* db.execute(
            sql`INSERT INTO peal_test.fakes (name, state) VALUES (${name}, ${empty}) ON CONFLICT (name) DO NOTHING`,
          );
        }),
      ),
    );

    const store: FakeStateStore<S> = {
      update: (change) =>
        run(
          db.transaction(() =>
            Effect.gen(function* () {
              const { rows } = yield* db.execute(
                sql`SELECT state FROM peal_test.fakes WHERE name = ${name} FOR UPDATE`,
              );
              const found = rows[0]?.["state"];
              const current = yield* decode(Predicate.isString(found) ? found : empty);
              const [answer, next] = change(current);
              yield* db.execute(
                sql`UPDATE peal_test.fakes SET state = ${yield* encode(next)} WHERE name = ${name}`,
              );

              return answer;
            }),
          ),
        ),
    };
    return store;
  });
