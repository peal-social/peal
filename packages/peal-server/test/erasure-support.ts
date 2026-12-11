import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import pg from "pg";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { PostgresAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { DrizzleStores } from "../src/DrizzleStores.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal } from "../src/PealLive.ts";
import { databaseMissing, databaseUrl, url } from "./stores/support.ts";
import { ports } from "./support.ts";

export { databaseMissing, databaseUrl };

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
  }),
);

// Built afresh each time it is provided: every test gets its own host and fakes.
export const served = Layer.suspend(() => {
  const host = hostPeal(
    Domain.InMemory,
    DrizzleStores,
    AuthLive(PostgresAuthDatabase(url), {
      secret: inMemorySecret,
      requireEmailVerification: false,
      rateLimit: false,
    }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(settings),
  );
});

export const post = (path: string, headers: Record<string, string>, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(Effect.orDie);

export const waitFor = <A, E, R>(
  read: Effect.Effect<A, E, R>,
  done: (a: A) => boolean,
  times = 300,
) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: done, times }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

export const Connected = Schema.Struct({ socialAccountId: SocialAccountId });

/** A 1×1 PNG. */
export const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** Every text or JSON column of every table of every schema holding one of `markers`: `schema.table.column: marker`. */
export const scan = (markers: ReadonlyArray<string>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => new pg.Pool({ connectionString: databaseUrl, max: 6 })),
    (pool) =>
      Effect.gen(function* () {
        const { rows: columns } = yield* Effect.promise(() =>
          pool.query<{ s: string; t: string; c: string }>(
            `select c.table_schema as s, c.table_name as t, c.column_name as c
           from information_schema.columns c
           join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
          where c.table_schema not in ('pg_catalog', 'information_schema') and t.table_type = 'BASE TABLE'
            and c.data_type in ('text', 'character varying', 'character', 'json', 'jsonb', 'ARRAY', 'USER-DEFINED')`,
          ),
        );
        const patterns = markers.map((marker) => `%${marker}%`);
        const byTable = new Map<string, Array<{ s: string; t: string; c: string }>>();
        for (const column of columns) {
          const key = `${column.s}.${column.t}`;
          const list = byTable.get(key) ?? [];
          list.push(column);
          byTable.set(key, list);
        }
        const perTable = yield* Effect.forEach(
          [...byTable.values()],
          (tableColumns) =>
            Effect.promise(async () => {
              const first = tableColumns[0];
              if (first === undefined) return [];
              // Fast-path: skip the table in one query when no row matches any marker.
              const { rows: anyRow } = await pool.query<{ found: number }>(
                `select 1 as found from "${first.s}"."${first.t}" as r where r::text ilike any($1::text[]) limit 1`,
                [patterns],
              );
              if (anyRow.length === 0) return [];
              const hits: Array<string> = [];
              for (const { s, t, c } of tableColumns) {
                const { rows } = await pool.query<{ hit: string }>(
                  `select p as hit from unnest($1::text[]) as p where exists (select 1 from "${s}"."${t}" where "${c}"::text ilike p)`,
                  [patterns],
                );
                for (const { hit } of rows) hits.push(`${s}.${t}.${c}: ${hit.slice(1, -1)}`);
              }
              return hits;
            }),
          { concurrency: "unbounded" },
        );
        return perTable.flat();
      }),
    (pool) => Effect.promise(() => pool.end()),
  );
