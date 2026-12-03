import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** A Postgres the store suites may write to, or "" when there is none. */
    readonly databaseUrl: string;
    /** Why there is none, for the skipped suites to say. */
    readonly databaseMissing: string;
  }
}

/** One Docker command, given two minutes at most: an engine that stopped answering fails it rather than hanging the run. */
const docker = (args: ReadonlyArray<string>, timeout = 120_000) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
  }).trim();

/**
 * Gives the store suites a Postgres for the run: `PEAL_TEST_DATABASE_URL` when set (never `DATABASE_URL`, the development stack's database),
 * else one throwaway `postgres:17-alpine` container on a free local port,
 * removed when the run ends. Without Docker, the Postgres halves skip and say why.
 */
export default function setup(project: TestProject) {
  const given = process.env["PEAL_TEST_DATABASE_URL"];
  if (given !== undefined && given !== "") {
    project.provide("databaseUrl", given);
    project.provide("databaseMissing", "");
    return;
  }
  try {
    docker(["info", "--format", "{{.ServerVersion}}"], 20_000);
  } catch {
    project.provide("databaseUrl", "");
    project.provide(
      "databaseMissing",
      "no PEAL_TEST_DATABASE_URL and no Docker: the Postgres store suites are skipped",
    );
    return;
  }
  const name = `peal-domain-test-${process.pid}`;
  // A made-up password for a container that lives as long as the run.
  const password = "synthetic-test-password";
  docker([
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "-e",
    `POSTGRES_PASSWORD=${password}`,
    "-p",
    "127.0.0.1::5432",
    "postgres:17-alpine",
  ]);
  const remove = () => {
    try {
      // `-v` takes the image's anonymous data volume with it.
      docker(["rm", "-f", "-v", name]);
    } catch {
      // Already gone.
    }
  };
  try {
    const port = docker(["port", name, "5432/tcp"]).split("\n")[0]?.split(":").at(-1);
    // Ready once it answers on TCP: during initdb it listens on its socket only.
    for (let tries = 0; ; tries++) {
      try {
        docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
        break;
      } catch (error) {
        if (tries > 120) throw error;
        execFileSync("sleep", ["0.25"]);
      }
    }
    project.provide("databaseUrl", `postgres://postgres:${password}@127.0.0.1:${port}/postgres`);
    project.provide("databaseMissing", "");
  } catch (error) {
    remove();
    throw error;
  }
  return remove;
}
