import { SQL } from "bun";

export const POSTGRES_URL_VARIABLE = "PEAL_TEST_POSTGRES_URL";

/** The databases of the test processes, separated by commas. Set by `run-postgres-tests.ts`. */
export const WORKER_DATABASES_VARIABLE = "PEAL_TEST_POSTGRES_WORKER_DATABASES";

const withDatabase = (postgresUrl: string, database: string): string => {
  const url = new URL(postgresUrl);
  url.pathname = `/${database}`;

  return url.href;
};

/** The address of the database that belongs to one test process. Bun numbers them from 1. */
export const workerDatabaseUrl = (input: {
  readonly databases: string;
  readonly postgresUrl: string;
  readonly workerId: string;
}): string => {
  const database = input.databases.split(",")[Number(input.workerId) - 1];

  if (database === undefined || database.length === 0) {
    throw new Error(
      `Test process "${input.workerId}" has no PostgreSQL database of its own.`
    );
  }

  return withDatabase(input.postgresUrl, database);
};

/** Runs `use` with one new, empty database per test process, and drops them afterwards. */
export const withWorkerDatabases = async <A>(
  postgresUrl: string,
  count: number,
  use: (databases: readonly string[]) => Promise<A>
): Promise<A> => {
  const run = crypto.randomUUID().slice(0, 8);
  const sql = new SQL(postgresUrl, { max: 1 });

  const names = Array.from(
    { length: count },
    (_, index) => `t_worker_${run}_${String(index + 1)}`
  );

  try {
    await Promise.all(
      names.map(async (name) => {
        await sql.unsafe(`CREATE DATABASE ${name}`);
      })
    );

    return await use(names);
  } finally {
    await Promise.all(
      names.map(async (name) => {
        await sql.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      })
    );

    await sql.close();
  }
};
