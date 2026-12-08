// The restore drill: restores a stage's latest backup into a throwaway
// container and checks what came back, without touching the stage.
//
//   bun scripts/restore-drill.ts <stage> [--context <docker context>]
//
// It reads the backups scheduler's service on the stage's engine (the
// current Docker context, or --context: a server's, over SSH) for its
// image, its pgBackRest settings and, on a developer's stage, its
// repository's volume. It then runs, on that engine, a container of the
// same image that restores the latest backup into a folder of its own
// (`pgbackrest restore`, replaying the archived write-ahead log to its
// end), starts PostgreSQL on it with archiving off and no network
// listener, and reads two numbers: the migrations applied
// (`drizzle.__drizzle_migrations`) and the cluster's messages
// (`cluster_messages`). It reads the same two on the stage's live
// Postgres, and passes when the restored database has every migration the
// live one has, and messages. The container is removed whatever happens.
//
// The settings travel to the container in an environment file of mode 600
// in a folder of its own, deleted at the end; nothing secret is printed.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Schema from "effect/Schema";

const ContainerSpecSchema = Schema.Struct({
  Image: Schema.String,
  Env: Schema.String.pipe(Schema.Array, Schema.optional),
  Mounts: Schema.Struct({ Source: Schema.optional(Schema.String), Target: Schema.String }).pipe(
    Schema.Array,
    Schema.optional,
  ),
});

const ServiceSchema = Schema.Struct({
  Spec: Schema.Struct({
    Name: Schema.String,
    TaskTemplate: Schema.Struct({ ContainerSpec: ContainerSpecSchema }),
  }),
});

const decodeServices = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(ServiceSchema)));

const argv = process.argv.slice(2);
const stage = argv[0];
if (stage === undefined || stage.startsWith("--")) {
  console.error("usage: bun scripts/restore-drill.ts <stage> [--context <docker context>]");
  process.exit(2);
}
const contextAt = argv.indexOf("--context");
const context = contextAt === -1 ? undefined : argv[contextAt + 1];
const docker = (args: ReadonlyArray<string>) => [
  ...(context === undefined ? [] : ["--context", context]),
  ...args,
];

const run = (args: ReadonlyArray<string>, timeoutMs = 60_000): string =>
  execFileSync("docker", docker(args), {
    encoding: "utf8",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The stage's swarm service whose Alchemy id is `id`, by the labels Alchemy puts on it. */
const serviceOf = (id: string) => {
  const names = run([
    "service",
    "ls",
    "--filter",
    "label=alchemy::stack=App",
    "--filter",
    `label=alchemy::stage=${stage}`,
    "--filter",
    `label=alchemy::id=${id}`,
    "--format",
    "{{.Name}}",
  ])
    .split("\n")
    .filter((name) => name !== "");
  if (names.length !== 1) {
    throw new Error(`Expected one ${id} service of the stage ${stage}, found ${names.length}.`);
  }
  const [service] = decodeServices(run(["service", "inspect", names[0] ?? ""]));
  if (service === undefined) throw new Error(`The ${id} service could not be read.`);
  return service.Spec;
};

const backups = serviceOf("PostgresBackups");
const postgres = serviceOf("Postgres");
const spec = backups.TaskTemplate.ContainerSpec;
const settings = (spec.Env ?? []).filter((entry) => entry.startsWith("PGBACKREST_"));
const repository = (spec.Mounts ?? []).find((mount) => mount.Target === "/var/lib/pgbackrest");

/** Two numbers of a database, `<migrations> <messages>`, from psql's unaligned output. */
const countsQuery =
  "SELECT (SELECT count(*) FROM drizzle.__drizzle_migrations) || ' ' || (SELECT count(*) FROM cluster_messages)";

const parseCounts = (text: string) => {
  const [migrations, messages] = text.trim().split(/\s+/u).map(Number);
  return { migrations: migrations ?? Number.NaN, messages: messages ?? Number.NaN };
};

const liveContainer = run([
  "ps",
  "--filter",
  `label=com.docker.swarm.service.name=${postgres.Name}`,
  "--format",
  "{{.ID}}",
])
  .split("\n")
  .find((id) => id !== "");
if (liveContainer === undefined)
  throw new Error("The stage's Postgres has no running container on this engine.");
const live = parseCounts(
  run([
    "exec",
    "--user",
    "postgres",
    liveContainer,
    "psql",
    "--no-psqlrc",
    "-At",
    "-U",
    "peal",
    "-d",
    "peal",
    "-c",
    countsQuery,
  ]),
);

const drill = `
set -eu
mkdir -p /drill/data
chown postgres:postgres /drill/data
chmod 700 /drill/data
gosu postgres pgbackrest --pg1-path=/drill/data --log-level-console=warn restore
gosu postgres pg_ctl -D /drill/data --silent -w -t 600 \\
  -o "-c archive_mode=off -c listen_addresses='' -c unix_socket_directories=/tmp" start
for _ in $(seq 1 600); do
  [ "$(gosu postgres psql --no-psqlrc -At -h /tmp -U peal -d peal -c 'SELECT pg_is_in_recovery()')" = f ] && break
  sleep 1
done
echo "restored: $(gosu postgres pgbackrest info --output=json | perl -MJSON::PP -e 'my $i = JSON::PP->new->decode(join("", <STDIN>)); my $b = $i->[0]{backup}[-1]; print "$b->{label} ($b->{type})"')"
echo "counts: $(gosu postgres psql --no-psqlrc -At -h /tmp -U peal -d peal -c "${countsQuery}")"
gosu postgres pg_ctl -D /drill/data --silent -m fast stop
`;

const folder = mkdtempSync(join(tmpdir(), "peal-restore-drill-"));
const name = `peal-restore-drill-${process.pid}`;
try {
  const envFile = join(folder, "pgbackrest.env");
  writeFileSync(envFile, `${settings.join("\n")}\n`, { mode: 0o600 });
  console.log(`Restoring the latest backup of ${stage} into ${name}…`);
  const result = spawnSync(
    "docker",
    docker([
      "run",
      "--rm",
      "--name",
      name,
      "--env-file",
      envFile,
      ...(repository?.Source === undefined
        ? []
        : ["--network", "none", "--volume", `${repository.Source}:/var/lib/pgbackrest:ro`]),
      spec.Image,
      "bash",
      "-c",
      drill,
    ]),
    { encoding: "utf8", timeout: 30 * 60_000 },
  );
  process.stderr.write(result.stderr ?? "");
  const output = result.stdout ?? "";
  process.stdout.write(output);
  const counts = /^counts: (?<counts>.+)$/mu.exec(output)?.groups?.["counts"];
  if (result.status !== 0 || counts === undefined) {
    console.error(`The drill failed (exit ${String(result.status)}).`);
    process.exitCode = 1;
  } else {
    const restored = parseCounts(counts);
    console.log(
      `live: ${live.migrations} migrations, ${live.messages} messages; restored: ${restored.migrations} migrations, ${restored.messages} messages`,
    );
    const passed =
      restored.migrations === live.migrations && restored.migrations > 0 && restored.messages > 0;
    console.log(passed ? "The drill passed." : "The drill failed: the restored database differs.");
    if (!passed) process.exitCode = 1;
  }
} finally {
  spawnSync("docker", docker(["rm", "--force", name]), { stdio: "ignore", timeout: 60_000 });
  rmSync(folder, { recursive: true, force: true });
}
