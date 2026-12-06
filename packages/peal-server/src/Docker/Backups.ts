import * as Docker from "@alchemy.run/docker";
import type { Input } from "alchemy/Input";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import { CollectorRuns, collectorUrl } from "../Telemetry.ts";
import { Swarm } from "./Engine.ts";
import {
  databaseName,
  databaseUser,
  localRepositoryPath,
  metricsUser,
  Postgres,
  stanza,
} from "./Postgres.ts";

/** A server's backups bucket, from the Environment stack: its S3 endpoint's host, its name and its key. */
export interface BackupBucket {
  /** The endpoint's host, without a scheme, as pgBackRest takes it. */
  readonly endpoint: Input<string>;
  readonly bucket: Input<string>;
  readonly accessKeyId: Input<string>;
  readonly secretAccessKey: Input<Redacted.Redacted<string>>;
}

/** How often the scheduler looks: it backs up when one is due, and reports each time. */
export const checkEverySeconds = 600;

/** A backup is due once the last one is this old: daily, a little early so the hour does not drift late. */
export const dueAfterSeconds = 23 * 3600;

/** A full backup once the last full one is this old (weekly), a differential one otherwise. */
export const fullAfterSeconds = 7 * 24 * 3600 - 3600;

/**
 * The scheduler's script, run by bash as root in Postgres's own image, which
 * has pgBackRest, Perl and curl, and dropping to the `postgres` user for
 * each pgBackRest and psql call. Every `checkEverySeconds` it:
 *
 * 1. sets the archive command on Postgres (ALTER SYSTEM, then a reload)
 *    unless it is pgBackRest's already, and makes the stanza (or checks it);
 * 2. reads the repository (`pgbackrest info`) and takes a backup when the
 *    last one is `dueAfterSeconds` old, or there is none: full when the
 *    last full one is `fullAfterSeconds` old, differential otherwise;
 * 3. tells the collector, each time, when the last backup finished
 *    (`peal_backup_last_success_timestamp`, from the repository, so a
 *    restart loses nothing) and when the last attempt of this run failed
 *    (`peal_backup_last_failure_timestamp`, reset to `0` once a check or
 *    backup cycle succeeds), the gauges the Telemetry stack's backup
 *    monitors read. On a stage with no collector (`reports` false), it tells
 *    no one.
 *
 * The schedule is the repository's own state, not a clock: a scheduler
 * down for a day backs up as soon as it is back, as a persistent timer did.
 */
export const schedulerScript = (reports = true): string => `
set -u
sleep_pid=""
on_term() {
  if [ -n "$sleep_pid" ]; then
    kill "$sleep_pid" 2>/dev/null || true
  fi
  exit 0
}
trap on_term TERM INT
as_postgres() { gosu postgres "$@"; }
any=""
full=""
failed_at=0

report() {
${reports ? "" : "  return 0\n"}  now="$(date +%s)"
  points=""
  for pair in "$@"; do
    name="\${pair%%=*}"; value="\${pair#*=}"
    points="\${points:+$points,}{\\"name\\": \\"$name\\", \\"unit\\": \\"s\\", \\"gauge\\": {\\"dataPoints\\": [{\\"timeUnixNano\\": \\"\${now}000000000\\", \\"asInt\\": \\"$value\\"}]}}"
  done
  curl --fail --silent --show-error --max-time 10 \\
    --header 'Content-Type: application/json' \\
    --data "{\\"resourceMetrics\\": [{\\"resource\\": {\\"attributes\\": [{\\"key\\": \\"service.name\\", \\"value\\": {\\"stringValue\\": \\"peal-backup\\"}}]}, \\"scopeMetrics\\": [{\\"scope\\": {\\"name\\": \\"peal-backup\\"}, \\"metrics\\": [$points]}]}]}" \\
    ${collectorUrl}/v1/metrics > /dev/null || echo "peal-backup: the collector did not take the report" >&2
}

# The last backup's end and the last full one's, from the repository: "<any> <full>", 0 for none.
# Exits non-zero when pgbackrest info fails or returns invalid JSON so errors are never mistaken for zero backups.
last_backups() {
  local raw
  raw="$(as_postgres pgbackrest info --output=json)" || return 1
  printf '%s' "$raw" | perl -MJSON::PP -e '
    my $raw = do { local $/; <STDIN> };
    die "empty pgbackrest info\\n" unless defined $raw && $raw =~ /\\S/;
    my $info = JSON::PP->new->decode($raw);
    die "unexpected pgbackrest info shape\\n" unless ref($info) eq "ARRAY";
    my ($any, $full) = (0, 0);
    if (@$info) {
      die "unexpected stanza shape\\n" unless ref($info->[0]) eq "HASH";
      my $backups = $info->[0]{backup};
      if (defined $backups) {
        die "unexpected backup list shape\\n" unless ref($backups) eq "ARRAY";
        for my $backup (@$backups) {
          die "unexpected backup entry shape\\n" unless ref($backup) eq "HASH";
          my $stop = ref($backup->{timestamp}) eq "HASH" ? ($backup->{timestamp}{stop} // 0) : 0;
          die "invalid backup stop timestamp\\n" unless $stop =~ /^\\d+$/;
          $any = $stop if $stop > $any;
          $full = $stop if ($backup->{type} // "") eq "full" && $stop > $full;
        }
      }
    }
    print "$any $full\\n";'
}

# Reconciles the dedicated read-only pg_monitor role used by the OTel collector.
reconcile_metrics_role() {
  as_postgres psql --no-psqlrc --quiet --username=${databaseUser} --dbname=${databaseName} \\
    -v ON_ERROR_STOP=1 -v metrics_password="\${POSTGRES_METRICS_PASSWORD:-}" <<'SQL'
SELECT format('CREATE ROLE ${metricsUser} LOGIN PASSWORD %L', :'metrics_password')
  WHERE :'metrics_password' <> '' AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${metricsUser}') \\gexec
SELECT format('ALTER ROLE ${metricsUser} LOGIN PASSWORD %L', :'metrics_password')
  WHERE :'metrics_password' <> '' \\gexec
SELECT 'ALTER ROLE ${metricsUser} SET default_transaction_read_only = on'
  WHERE EXISTS (SELECT FROM pg_roles WHERE rolname = '${metricsUser}') \\gexec
SELECT 'GRANT pg_monitor TO ${metricsUser}'
  WHERE EXISTS (SELECT FROM pg_roles WHERE rolname = '${metricsUser}') \\gexec
SELECT 'GRANT CONNECT ON DATABASE ${databaseName} TO ${metricsUser}'
  WHERE EXISTS (SELECT FROM pg_roles WHERE rolname = '${metricsUser}') \\gexec
SQL
}

# Collects low-cardinality Postgres operational gauges (long/blocked queries, WAL size, bloat ratio).
pg_health_pairs() {
  if ! as_postgres pg_isready --quiet --username=${databaseUser}; then
    echo "peal_postgres_up=0"
  else
    stats="$(as_postgres psql --no-psqlrc --tuples-only --no-align --field-separator=' ' --username=${databaseUser} --dbname=${databaseName} <<'SQL' 2>/dev/null || echo '0 0 0 0'
SELECT
  (SELECT count(*) FROM pg_stat_activity WHERE state = 'active' AND backend_type = 'client backend' AND pid <> pg_backend_pid() AND now() - query_start > interval '30 seconds'),
  (SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND backend_type = 'client backend'),
  (SELECT COALESCE(sum(size), 0)::bigint FROM pg_ls_waldir()),
  (SELECT COALESCE(round(max(100.0 * n_dead_tup / NULLIF(n_live_tup + n_dead_tup, 0))), 0)::bigint FROM pg_stat_user_tables WHERE n_live_tup + n_dead_tup >= 1000);
SQL
)"
    read -r long_q blocked_q wal_bytes dead_pct <<EOF
$stats
EOF
    echo "peal_postgres_up=1 peal_postgres_long_queries=\${long_q:-0} peal_postgres_blocked_queries=\${blocked_q:-0} peal_postgres_wal_bytes=\${wal_bytes:-0} peal_postgres_max_dead_tuple_ratio=\${dead_pct:-0}"
  fi
}

until as_postgres pg_isready --quiet --username=${databaseUser}; do sleep 5; done
reconcile_metrics_role || echo "peal-backup: could not reconcile ${metricsUser} role" >&2

while true; do
  reconcile_metrics_role || echo "peal-backup: could not reconcile ${metricsUser} role" >&2
  current="$(as_postgres psql --no-psqlrc --tuples-only --no-align --username=${databaseUser} --dbname=postgres --command='SHOW archive_command')"
  if [ "$current" != "pgbackrest archive-push %p" ]; then
    as_postgres psql --no-psqlrc --quiet --username=${databaseUser} --dbname=postgres \\
      --command="ALTER SYSTEM SET archive_command = 'pgbackrest archive-push %p'" \\
      --command='SELECT pg_reload_conf()' > /dev/null
  fi
  if as_postgres pgbackrest stanza-create; then
    if backups="$(last_backups)"; then
      read -r any full <<EOF
$backups
EOF
      now="$(date +%s)"
      if [ "\${any:-0}" -eq 0 ] || [ $((now - any)) -ge ${dueAfterSeconds} ]; then
        if [ "\${full:-0}" -eq 0 ] || [ $((now - full)) -ge ${fullAfterSeconds} ]; then type="full"; else type="diff"; fi
        echo "peal-backup: a $type backup is due"
        if as_postgres pgbackrest backup --type="$type"; then
          if backups="$(last_backups)"; then
            read -r any full <<EOF
$backups
EOF
            failed_at=0
          else
            failed_at="$(date +%s)"
            echo "peal-backup: could not read backup info after $type backup" >&2
          fi
        else
          failed_at="$(date +%s)"
          echo "peal-backup: the $type backup failed" >&2
        fi
      else
        failed_at=0
      fi
    else
      failed_at="$(date +%s)"
      echo "peal-backup: could not read backup info" >&2
    fi
  else
    failed_at="$(date +%s)"
    echo "peal-backup: the stanza ${stanza} does not match the database (a database made again?)" >&2
  fi
  pairs=""
  if [ -n "\${any:-}" ]; then
    pairs="peal_backup_last_success_timestamp=$any"
  fi
  pairs="\${pairs:+$pairs }peal_backup_last_failure_timestamp=\${failed_at:-0} $(pg_health_pairs)"
  # shellcheck disable=SC2086
  report $pairs
  sleep ${checkEverySeconds} &
  sleep_pid="$!"
  wait "$sleep_pid" || true
  sleep_pid=""
done
`;

/**
 * What the scheduler's container runs: its script, from its environment
 * (base64), written to a file and run. Alchemy joins a service's command
 * with spaces on an update and the engine splits it again as shell words,
 * so the command holds no space, quote or `#`: `$IFS` separates its words.
 */
export const schedulerCommand =
  "base64$IFS-d<<<$PEAL_BACKUP_SCRIPT>/tmp/backups.sh;exec$IFS/usr/bin/bash$IFS/tmp/backups.sh";

/**
 * The backups' scheduler: a swarm service on Postgres's own image, beside
 * Postgres on the one node, with its data folder (read-only), its socket
 * and, on a developer's stage, the repository's volume, on the network
 * where the collector takes its reports.
 */
export const Backups = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const postgres = yield* Postgres;
  const reports = yield* CollectorRuns;
  return yield* Docker.Service("PostgresBackups", {
    context: swarm,
    image: postgres.image.imageRef,
    replicas: 1,
    command: ["bash", "-c", schedulerCommand],
    environment: {
      ...postgres.backups.environment,
      POSTGRES_METRICS_PASSWORD: postgres.metricsRole.password,
      PEAL_BACKUP_SCRIPT: Buffer.from(schedulerScript(reports)).toString("base64"),
    },
    volumes: [
      { hostPath: postgres.data.name, containerPath: "/var/lib/postgresql", readOnly: true },
      { hostPath: postgres.socket.name, containerPath: "/var/run/postgresql" },
      ...(postgres.backups.volume === undefined
        ? []
        : [{ hostPath: postgres.backups.volume.name, containerPath: localRepositoryPath }]),
    ],
    networks: [{ name: postgres.network.name }],
    // The volumes are on the node Postgres runs on.
    placement: { constraints: ["node.role==manager"] },
    // A backup under way finishes before a new scheduler starts.
    stopGracePeriod: "30m",
  });
});
