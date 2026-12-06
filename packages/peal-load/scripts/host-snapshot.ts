// Read-only SSH telemetry collector for peal-production (Dedibox Start-2-L)
// or peal-sandbox. Captures hardware specs, CPU/load/iowait, RAM/swap, RAID,
// disk free, Docker Swarm services & container RSS/CPU, and read-only Postgres
// diagnostics (connections vs max_connections, cache hit ratio, deadlocks,
// dead tuples, DB & WAL size, top tables, and pg_stat_statements if enabled).
//
// Strictly read-only. Never prints secrets or env vars.
//
//   bun scripts/host-snapshot.ts [ssh-host=ssh.peal.social] [--full]
const args = process.argv.slice(2);
const full = args.includes("--full");
const host = args.find((a) => !a.startsWith("--")) ?? "ssh.peal.social";

const remoteScript = `
set -eu
echo "=== TIMESTAMP ==="
date -u +"%Y-%m-%dT%H:%M:%SZ"

echo "=== UPTIME_LOAD ==="
uptime
cat /proc/loadavg

echo "=== CPU_SNAPSHOT ==="
${full ? "lscpu | grep -E 'Model name|CPU\\(s\\):|Thread|Core|Socket|MHz' || true" : "true"}
vmstat 1 2 | tail -n 2

echo "=== MEMORY_SWAP ==="
free -m

echo "=== DISK_RAID ==="
df -h / /var/lib/docker 2>/dev/null || df -h /
${full ? "lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT,MODEL; echo '--- mdstat ---'; cat /proc/mdstat 2>/dev/null || true" : "cat /proc/mdstat 2>/dev/null | head -n 6 || true"}

${
  full
    ? `
echo "=== KERNEL_LIMITS ==="
ulimit -n
sysctl net.core.somaxconn net.ipv4.ip_local_port_range net.ipv4.tcp_max_syn_backlog net.netfilter.nf_conntrack_max net.netfilter.nf_conntrack_count vm.swappiness 2>/dev/null || true
`
    : ""
}

echo "=== DOCKER_SERVICES ==="
docker service ls --format "table {{.Name}}\\t{{.Replicas}}\\t{{.Image}}"

echo "=== DOCKER_STATS ==="
docker stats --no-stream --format "table {{.Name}}\\t{{.CPUPerc}}\\t{{.MemUsage}}\\t{{.MemPerc}}\\t{{.NetIO}}\\t{{.BlockIO}}\\t{{.PIDs}}"

echo "=== POSTGRES ==="
PG_CID=$(docker ps --format '{{.ID}} {{.Names}}' | awk '$2 ~ /^app-postgres-/ { print $1; exit }')
if [ -n "$PG_CID" ]; then
  echo "PG_CONTAINER=$PG_CID"
  API_CID=$(docker ps --format '{{.ID}} {{.Names}}' | awk '$2 ~ /^app-peal-api\./ { print $1; exit }')
  if [ -n "$API_CID" ]; then
    echo "API_NOFILE=$(docker exec "$API_CID" sh -c 'cat /proc/1/limits 2>/dev/null | grep "Max open files"' || true)"
  fi
  docker exec -i "$PG_CID" psql -U peal -d peal -X -q -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'max_connections', setting FROM pg_settings WHERE name = 'max_connections'
UNION ALL SELECT 'shared_buffers', setting || ' (' || COALESCE(unit,'') || ')' FROM pg_settings WHERE name = 'shared_buffers'
UNION ALL SELECT 'work_mem', setting || ' (' || COALESCE(unit,'') || ')' FROM pg_settings WHERE name = 'work_mem'
UNION ALL SELECT 'effective_cache_size', setting || ' (' || COALESCE(unit,'') || ')' FROM pg_settings WHERE name = 'effective_cache_size'
UNION ALL SELECT 'maintenance_work_mem', setting || ' (' || COALESCE(unit,'') || ')' FROM pg_settings WHERE name = 'maintenance_work_mem';

SELECT '--- connections_by_state ---' AS section;
SELECT COALESCE(state, 'background') AS state, COALESCE(usename, '') AS usename, COALESCE(NULLIF(application_name, ''), '(none)') AS app, count(*) AS conns
FROM pg_stat_activity
GROUP BY 1, 2, 3
ORDER BY conns DESC;

SELECT '--- total_connections ---' AS section;
SELECT count(*) AS total_backends,
       count(*) FILTER (WHERE state = 'active') AS active,
       count(*) FILTER (WHERE state = 'idle') AS idle,
       count(*) FILTER (WHERE state = 'idle in transaction') AS idle_in_tx,
       count(*) FILTER (WHERE wait_event_type = 'Lock') AS lock_waiting
FROM pg_stat_activity;

SELECT '--- db_stats ---' AS section;
SELECT datname,
       numbackends,
       xact_commit,
       xact_rollback,
       deadlocks,
       ROUND(100.0 * blks_hit / NULLIF(blks_hit + blks_read, 0), 2) AS cache_hit_pct,
       pg_size_pretty(pg_database_size(datname)) AS db_size
FROM pg_stat_database
WHERE datname IN ('peal', 'peal_blog');

SELECT '--- wal_and_bgwriter ---' AS section;
SELECT count(*) AS wal_files,
       pg_size_pretty(COALESCE(sum(size), 0)) AS wal_total_size
FROM pg_ls_waldir();

SELECT '--- top_tables_and_dead_tuples ---' AS section;
SELECT schemaname || '.' || relname AS table_name,
       n_live_tup,
       n_dead_tup,
       pg_size_pretty(pg_total_relation_size(relid)) AS total_size
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 15;
SQL
else
  echo "Postgres container not found."
fi
`;

const proc = Bun.spawn(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, remoteScript], {
  stderr: "inherit",
  stdout: "inherit",
});

const exitCode = await proc.exited;
process.exit(exitCode);
