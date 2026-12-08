import type { HostFile } from "./Baseline.ts";

/** The App stack's collector, found by the labels Alchemy puts on its swarm service. */
const collectorLabels = ["alchemy::stack=App", "alchemy::id=Collector"];

/**
 * Reports Docker Swarm service availability, recent task restarts, and OOM
 * kills to the local OpenTelemetry collector every 2 minutes so a Postgres
 * outage, crashlooping `peal-api` / `peal-runner` / `peal-web`, or container
 * OOM alerts inside Axiom instead of going silent.
 *
 * Service labels are normalized to a small bounded set (`api`, `runner`,
 * `postgres`, `collector`, `web`, `blog`, `docs`, `backups`, `site`, `tunnel`,
 * `other`) so container IDs and stack prefixes never create unbounded series.
 *
 * Like `DiskHealth.ts`, reports enter the collector via `docker exec` on its
 * container loopback (`127.0.0.1:4318`) with zero host ports published.
 */
export const containerHealthScript: HostFile = {
  path: "/usr/local/sbin/peal-container-health",
  mode: "750",
  owner: "root",
  group: "root",
  content: [
    "#!/bin/sh",
    "# Peal (the Servers stack, src/Host/ContainerHealth.ts). Reports swarm service",
    "# health, task restarts, and container OOM kills to the collector every 2 minutes.",
    "set -eu",
    "",
    'now_sec="$(date +%s)"',
    'now="${now_sec}000000000"',
    "",
    "classify_service() {",
    '  case "$1" in',
    '    *peal-api*|*_Api*|*-Api*) echo "api" ;;',
    '    *peal-runner*|*_runners*|*-runners*) echo "runner" ;;',
    '    *PostgresBackups*|*backups*) echo "backups" ;;',
    '    *Postgres*|*postgres*) echo "postgres" ;;',
    '    *Collector*|*collector*) echo "collector" ;;',
    '    *Web*|*peal-web*) echo "web" ;;',
    '    *Blog*|*peal-blog*) echo "blog" ;;',
    '    *DocsServer*|*peal-docs*) echo "docs" ;;',
    '    *Site*|*site*) echo "site" ;;',
    '    *Tunnel*|*tunnel*) echo "tunnel" ;;',
    '    *) echo "other" ;;',
    "  esac",
    "}",
    "",
    "gauge_service() {",
    `  printf '{"name": "%s", "description": "%s", "gauge": {"dataPoints": [{"timeUnixNano": "%s", "asInt": "%s", "attributes": [{"key": "service", "value": {"stringValue": "%s"}}]}]}}' "$1" "$2" "$now" "$3" "$4"`,
    "}",
    "",
    'points=""',
    'add_point() { points="${points:+$points,}$1"; }',
    "",
    // Inspect every swarm service managed by the App stack.
    "services=\"$(docker service ls --filter label=alchemy::stack=App --format '{{.Name}} {{.Replicas}}' 2>/dev/null || true)\"",
    "while read -r svc replicas; do",
    '  [ -n "$svc" ] || continue',
    '  role="$(classify_service "$svc")"',
    '  running="${replicas%%/*}"',
    '  desired="${replicas#*/}"',
    '  desired="${desired%% *}"',
    "  up=0",
    '  if [ "${desired:-0}" -gt 0 ] && [ "${running:-0}" -ge "${desired:-0}" ]; then up=1; fi',
    "  restarts=\"$(docker service ps \"$svc\" --filter desired-state=shutdown --format '{{.CurrentState}}' 2>/dev/null | grep -Ec 'Failed|Rejected' || true)\"",
    // Only count genuine kernel OOM kills (`State.OOMKilled=true`) — never normal Swarm
    // SIGKILL shutdowns (`ExitCode=137` after `stopGracePeriod` during rolling deploys) —
    // and scope to recent kills (last 15 minutes) so a historical crash does not alert forever.
    "  ooms=0",
    "  for cid in $(docker ps -a --filter \"label=com.docker.swarm.service.name=$svc\" --format '{{.ID}}' 2>/dev/null); do",
    '    info="$(docker inspect --format \'{{.State.OOMKilled}} {{.State.FinishedAt}}\' "$cid" 2>/dev/null || true)"',
    '    case "$info" in',
    "      true\\ *)",
    '        finished="${info#true }"',
    '        finished_sec="$(date -d "$finished" +%s 2>/dev/null || echo 0)"',
    '        if [ "$finished_sec" -gt 0 ] && [ $((now_sec - finished_sec)) -le 900 ]; then',
    "          ooms=$((ooms + 1))",
    "        fi",
    "        ;;",
    "    esac",
    "  done",
    '  add_point "$(gauge_service peal_service_running "1 when swarm service has all desired replicas running" "$up" "$role")"',
    '  add_point "$(gauge_service peal_container_restarts "Failed or rejected swarm tasks for a service" "${restarts:-0}" "$role")"',
    '  add_point "$(gauge_service peal_container_oom_killed "Containers OOM-killed for a service" "${ooms:-0}" "$role")"',
    "done <<EOF",
    "$services",
    "EOF",
    "",
    '[ -n "$points" ] || exit 0',
    `metrics="{\\"resourceMetrics\\": [{\\"resource\\": {\\"attributes\\": [{\\"key\\": \\"service.name\\", \\"value\\": {\\"stringValue\\": \\"peal-container-health\\"}}]}, \\"scopeMetrics\\": [{\\"scope\\": {\\"name\\": \\"peal-container-health\\"}, \\"metrics\\": [$points]}]}]}"`,
    "",
    `service="$(docker service ls --format '{{.Name}}' ${collectorLabels.map((label) => `--filter label=${label}`).join(" ")} 2>/dev/null | head -n 1 || true)"`,
    'container=""',
    'if [ -n "$service" ]; then',
    '  container="$(docker ps --quiet --filter "label=com.docker.swarm.service.name=$service" | head -n 1)"',
    "fi",
    'if [ -n "$container" ]; then',
    `  if ! refused="$(docker exec "$container" wget -q -O /dev/null --header 'Content-Type: application/json' --post-data "$metrics" http://127.0.0.1:4318/v1/metrics 2>&1)"; then`,
    '    echo "peal-container-health: the collector did not take container health: $refused" >&2',
    "    exit 1",
    "  fi",
    "fi",
    "",
  ].join("\n"),
};

export const containerHealthService: HostFile = {
  path: "/etc/systemd/system/peal-container-health.service",
  mode: "644",
  owner: "root",
  group: "root",
  content: [
    "[Unit]",
    "Description=Report container health, restarts, and OOM kills to the collector",
    "[Service]",
    "Type=oneshot",
    "ExecStart=/usr/local/sbin/peal-container-health",
    "Nice=10",
    "",
  ].join("\n"),
};

/** Every 2 minutes so a Postgres outage or crashloop alerts well within the 5-minute MTTD budget. */
export const containerHealthTimer: HostFile = {
  path: "/etc/systemd/system/peal-container-health.timer",
  mode: "644",
  owner: "root",
  group: "root",
  content: [
    "[Unit]",
    "Description=Report container health every 2 minutes",
    "[Timer]",
    "OnBootSec=2min",
    "OnUnitActiveSec=2min",
    "Persistent=false",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
};
