import type { HostFile } from "./Baseline.ts";

/** The App stack's collector, found by the labels Alchemy puts on its swarm service. */
const collectorLabels = ["alchemy::stack=App", "alchemy::id=Collector"];

/**
 * Reports the disks' health to the collector, as three gauges: how many
 * md arrays the server has, how many are degraded, and how many whole
 * disks smartctl says are failing. The Telemetry stack's monitors
 * `raid-degraded` and `disk-failing` read the last two in Axiom
 * (`telemetry/src/Monitors.ts`). Neither mdadm nor smartd can say so: they
 * mail root, and the server has no mail transport. It reads the kernel's
 * state and the disks' own verdict, changes nothing and names no disk.
 *
 * The collector publishes no port on the server (a port the swarm
 * publishes passes ufw): the report goes in through the collector's own
 * container (`docker exec`, its busybox `wget`, to its OTLP port on its
 * loopback). Until the cutover, where the App stack's collector is not
 * running, the old Compose stack's takes it on the server's loopback, as
 * the Ansible role's script did.
 */
export const diskHealthScript: HostFile = {
  path: "/usr/local/sbin/peal-disk-health",
  mode: "750",
  owner: "root",
  group: "root",
  content: [
    "#!/bin/sh",
    "# Peal (the Servers stack, src/Host/DiskHealth.ts). Reports the md arrays' and the",
    "# disks' health to the collector; peal-disk-health.timer runs it every 15 minutes.",
    "set -eu",
    "",
    "arrays=0",
    "degraded=0",
    "for array in /sys/block/md*/md; do",
    '  [ -d "$array" ] || continue',
    "  arrays=$((arrays + 1))",
    "  missing=0",
    '  if [ -r "$array/degraded" ]; then missing="$(cat "$array/degraded")"; fi',
    '  if [ "$missing" != 0 ]; then degraded=$((degraded + 1)); fi',
    "done",
    "",
    "# smartctl's exit status is a bit mask: 8, the disk says it is failing; 16, a",
    "# prefail attribute is at or below its threshold. A disk it cannot ask is not counted.",
    "failing=0",
    'disks="$(/usr/bin/lsblk --nodeps --noheadings --output NAME,TYPE)"',
    "while read -r name type; do",
    '  [ "$type" = disk ] || continue',
    "  status=0",
    '  /usr/sbin/smartctl --health --quiet=silent "/dev/$name" < /dev/null || status=$?',
    "  if [ $((status & 24)) -ne 0 ]; then failing=$((failing + 1)); fi",
    "done <<EOF",
    "$disks",
    "EOF",
    "",
    'now="$(date +%s)000000000"',
    "gauge() {",
    `  printf '{"name": "%s", "description": "%s", "gauge": {"dataPoints": [{"timeUnixNano": "%s", "asInt": "%s"}]}}' "$1" "$2" "$now" "$3"`,
    "}",
    `metrics="{\\"resourceMetrics\\": [{\\"resource\\": {\\"attributes\\": [{\\"key\\": \\"service.name\\", \\"value\\": {\\"stringValue\\": \\"peal-disk-health\\"}}]}, \\"scopeMetrics\\": [{\\"scope\\": {\\"name\\": \\"peal-disk-health\\"}, \\"metrics\\": [$(gauge peal_host_raid_arrays "The md arrays the server has" "$arrays"), $(gauge peal_host_raid_degraded "The md arrays missing a device" "$degraded"), $(gauge peal_host_disks_failing "The whole disks whose SMART says they are failing" "$failing")]}]}]}"`,
    "",
    // By the service's name: `service ls --quiet` cuts the id, which its
    // tasks' `com.docker.swarm.service.id` label holds whole.
    `service="$(docker service ls --format '{{.Name}}' ${collectorLabels.map((label) => `--filter label=${label}`).join(" ")} 2>/dev/null | head -n 1 || true)"`,
    'container=""',
    'if [ -n "$service" ]; then',
    '  container="$(docker ps --quiet --filter "label=com.docker.swarm.service.name=$service" | head -n 1)"',
    "fi",
    'if [ -n "$container" ]; then',
    `  if ! refused="$(docker exec "$container" wget -q -O /dev/null --header 'Content-Type: application/json' --post-data "$metrics" http://127.0.0.1:4318/v1/metrics 2>&1)"; then`,
    '    echo "peal-disk-health: the collector did not take the disks\' health: $refused" >&2',
    "    exit 1",
    "  fi",
    "else",
    `  if ! refused="$(curl --fail --silent --show-error --max-time 10 --header 'Content-Type: application/json' --data "$metrics" http://127.0.0.1:14318/v1/metrics 2>&1 > /dev/null)"; then`,
    '    echo "peal-disk-health: no collector took the disks\' health: $refused" >&2',
    "    exit 1",
    "  fi",
    "fi",
    "",
  ].join("\n"),
};

export const diskHealthService: HostFile = {
  path: "/etc/systemd/system/peal-disk-health.service",
  mode: "644",
  owner: "root",
  group: "root",
  content: [
    "[Unit]",
    "Description=Report the disks' health to the collector",
    "[Service]",
    "Type=oneshot",
    "ExecStart=/usr/local/sbin/peal-disk-health",
    "Nice=10",
    "",
  ].join("\n"),
};

/** Every 15 minutes from 5 after boot: the Telemetry stack's monitors read the last report of the last 45 minutes, so one lost report hides nothing. */
export const diskHealthTimer: HostFile = {
  path: "/etc/systemd/system/peal-disk-health.timer",
  mode: "644",
  owner: "root",
  group: "root",
  content: [
    "[Unit]",
    "Description=Report the disks' health every 15 minutes",
    "[Timer]",
    "OnBootSec=5min",
    "OnUnitActiveSec=15min",
    "Persistent=false",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n"),
};
