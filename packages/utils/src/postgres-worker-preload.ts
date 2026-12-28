// Preload for `run-postgres-tests.ts`, whose test files run in several processes at once. Files
// that share a database claim each other's jobs and count each other's rows, so each process
// gets a database of its own, before a test file reads the address.
import {
  POSTGRES_URL_VARIABLE,
  WORKER_DATABASES_VARIABLE,
  workerDatabaseUrl,
} from "./lib/postgres-workers.ts";

process.env[POSTGRES_URL_VARIABLE] = workerDatabaseUrl({
  databases: process.env[WORKER_DATABASES_VARIABLE] ?? "",
  postgresUrl: process.env[POSTGRES_URL_VARIABLE] ?? "",
  workerId: process.env["JEST_WORKER_ID"] ?? "",
});
