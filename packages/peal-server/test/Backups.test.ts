import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { dueAfterSeconds, schedulerScript } from "../src/Docker/Backups.ts";

interface InfoStep {
  readonly stdout: string;
  readonly stderr?: string;
  readonly exitCode?: number;
}

interface BackupStep {
  readonly exitCode?: number;
}

interface SchedulerRunResult {
  readonly commands: readonly string[];
  readonly reports: readonly Record<string, number>[];
  readonly stderr: string;
}

interface OtlpMetricPayload {
  readonly resourceMetrics: readonly {
    readonly scopeMetrics: readonly {
      readonly metrics: readonly {
        readonly name: string;
        readonly gauge: {
          readonly dataPoints: readonly {
            readonly asInt: string;
          }[];
        };
      }[];
    }[];
  }[];
}

const writeExecutable = (path: string, content: string): void => {
  writeFileSync(path, content, "utf8");
  chmodSync(path, 0o755);
};

const parseReportLine = (line: string): Record<string, number> => {
  const payload = JSON.parse(line) as OtlpMetricPayload;
  const result: Record<string, number> = {};
  for (const resourceMetric of payload.resourceMetrics) {
    for (const scopeMetric of resourceMetric.scopeMetrics) {
      for (const metric of scopeMetric.metrics) {
        const point = metric.gauge.dataPoints[0];
        if (point !== undefined) {
          result[metric.name] = Number(point.asInt);
        }
      }
    }
  }
  return result;
};

const infoJsonForBackups = (
  backups: readonly { readonly type: "full" | "diff"; readonly stop: number }[],
): string =>
  JSON.stringify([
    {
      name: "peal",
      backup: backups.map((backup) => ({
        type: backup.type,
        timestamp: { start: backup.stop - 60, stop: backup.stop },
      })),
      status:
        backups.length === 0
          ? { code: 2, message: "no valid backups" }
          : { code: 0, message: "ok" },
    },
  ]);

const runSchedulerTicks = (options: {
  readonly now: number;
  readonly ticks: number;
  readonly infoSteps: readonly InfoStep[];
  readonly backupSteps?: readonly BackupStep[];
  readonly stanzaCreateExitCodes?: readonly number[];
}): SchedulerRunResult => {
  const rootDir = mkdtempSync(join(tmpdir(), "peal-backups-test-"));
  const binDir = join(rootDir, "bin");
  const stateDir = join(rootDir, "state");

  try {
    spawnSync("mkdir", ["-p", binDir, stateDir]);

    const scriptPath = join(rootDir, "backups.sh");
    writeFileSync(scriptPath, schedulerScript(true), "utf8");
    writeFileSync(join(stateDir, "now"), `${options.now}\n`, "utf8");
    writeFileSync(join(stateDir, "max_ticks"), `${options.ticks}\n`, "utf8");
    writeFileSync(join(stateDir, "sleep_count"), "0\n", "utf8");
    writeFileSync(join(stateDir, "info_idx"), "0\n", "utf8");
    writeFileSync(join(stateDir, "backup_idx"), "0\n", "utf8");
    writeFileSync(join(stateDir, "stanza_idx"), "0\n", "utf8");
    writeFileSync(join(stateDir, "pgbackrest.log"), "", "utf8");
    writeFileSync(join(stateDir, "reports.jsonl"), "", "utf8");

    for (const [index, step] of options.infoSteps.entries()) {
      writeFileSync(join(stateDir, `info_${index}.out`), step.stdout, "utf8");
      writeFileSync(join(stateDir, `info_${index}.err`), step.stderr ?? "", "utf8");
      writeFileSync(join(stateDir, `info_${index}.exit`), `${step.exitCode ?? 0}\n`, "utf8");
    }

    for (const [index, step] of (options.backupSteps ?? []).entries()) {
      writeFileSync(join(stateDir, `backup_${index}.exit`), `${step.exitCode ?? 0}\n`, "utf8");
    }

    for (const [index, exitCode] of (options.stanzaCreateExitCodes ?? []).entries()) {
      writeFileSync(join(stateDir, `stanza_${index}.exit`), `${exitCode}\n`, "utf8");
    }

    writeExecutable(join(binDir, "gosu"), '#!/usr/bin/env bash\nshift\nexec "$@"\n');
    writeExecutable(join(binDir, "pg_isready"), "#!/usr/bin/env bash\nexit 0\n");
    writeExecutable(
      join(binDir, "psql"),
      `#!/usr/bin/env bash
for arg in "$@"; do
  if [ "$arg" = "--command=SHOW archive_command" ]; then
    printf 'pgbackrest archive-push %%p\\n'
    exit 0
  fi
done
printf '0 0 0 0\\n'
`,
    );
    writeExecutable(
      join(binDir, "date"),
      `#!/usr/bin/env bash
cat "${stateDir}/now"
`,
    );
    writeExecutable(
      join(binDir, "curl"),
      `#!/usr/bin/env bash
data=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--data" ]; then
    shift
    data="$1"
  fi
  shift
done
printf '%s\\n' "$data" >> "${stateDir}/reports.jsonl"
`,
    );
    writeExecutable(
      join(binDir, "sleep"),
      `#!/usr/bin/env bash
if [ "\${1:-}" = "5" ]; then
  exit 0
fi
count="$(cat "${stateDir}/sleep_count")"
count=$((count + 1))
printf '%s\\n' "$count" > "${stateDir}/sleep_count"
max="$(cat "${stateDir}/max_ticks")"
if [ "$count" -ge "$max" ]; then
  kill -TERM "$PPID"
fi
exit 0
`,
    );
    writeExecutable(
      join(binDir, "pgbackrest"),
      `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "${stateDir}/pgbackrest.log"
cmd="\${1:-}"
case "$cmd" in
  stanza-create)
    idx="$(cat "${stateDir}/stanza_idx")"
    printf '%s\\n' $((idx + 1)) > "${stateDir}/stanza_idx"
    if [ -f "${stateDir}/stanza_\${idx}.exit" ]; then
      exit "$(cat "${stateDir}/stanza_\${idx}.exit")"
    fi
    exit 0
    ;;
  info)
    idx="$(cat "${stateDir}/info_idx")"
    printf '%s\\n' $((idx + 1)) > "${stateDir}/info_idx"
    if [ -f "${stateDir}/info_\${idx}.err" ] && [ -s "${stateDir}/info_\${idx}.err" ]; then
      cat "${stateDir}/info_\${idx}.err" >&2
    fi
    if [ -f "${stateDir}/info_\${idx}.out" ]; then
      cat "${stateDir}/info_\${idx}.out"
    fi
    if [ -f "${stateDir}/info_\${idx}.exit" ]; then
      exit "$(cat "${stateDir}/info_\${idx}.exit")"
    fi
    exit 0
    ;;
  backup)
    idx="$(cat "${stateDir}/backup_idx")"
    printf '%s\\n' $((idx + 1)) > "${stateDir}/backup_idx"
    if [ -f "${stateDir}/backup_\${idx}.exit" ]; then
      exit "$(cat "${stateDir}/backup_\${idx}.exit")"
    fi
    exit 0
    ;;
  *)
    exit 1
    ;;
esac
`,
    );

    const run = spawnSync("bash", [scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env["PATH"] ?? "/usr/bin:/bin"}`,
      },
      timeout: 10_000,
    });
    if (run.error !== undefined) {
      throw run.error;
    }

    const commands = readFileSync(join(stateDir, "pgbackrest.log"), "utf8")
      .split("\n")
      .filter((line) => line.length > 0);
    const reports = readFileSync(join(stateDir, "reports.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map(parseReportLine);

    return {
      commands,
      reports,
      stderr: run.stderr,
    };
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
};

describe("Docker/Backups schedulerScript", () => {
  const now = 1_700_100_000;
  const recentFullStop = now - 3600;
  const staleFullStop = now - (dueAfterSeconds + 3600);

  it("does not launch a spurious full backup or emit last_success=0 when pgbackrest info exits non-zero", () => {
    const result = runSchedulerTicks({
      now,
      ticks: 3,
      infoSteps: [
        // Tick 1: healthy stanza with a recent full backup (1h old).
        { stdout: infoJsonForBackups([{ type: "full", stop: recentFullStop }]) },
        // Tick 2: transient S3/network error from pgbackrest info.
        { stdout: "", stderr: "ERROR: [039]: S3 endpoint timeout\n", exitCode: 39 },
        // Tick 3: transient error clears.
        { stdout: infoJsonForBackups([{ type: "full", stop: recentFullStop }]) },
      ],
    });

    expect(result.commands.filter((cmd) => cmd.startsWith("backup"))).toStrictEqual([]);
    expect(result.reports).toHaveLength(3);

    expect(result.reports[0]?.["peal_backup_last_success_timestamp"]).toBe(recentFullStop);
    expect(result.reports[0]?.["peal_backup_last_failure_timestamp"]).toBe(0);

    // Tick 2 preserves the last known success timestamp and records the failure.
    expect(result.reports[1]?.["peal_backup_last_success_timestamp"]).toBe(recentFullStop);
    expect(result.reports[1]?.["peal_backup_last_failure_timestamp"]).toBe(now);

    // Tick 3 clears failed_at back to 0 once info succeeds cleanly.
    expect(result.reports[2]?.["peal_backup_last_success_timestamp"]).toBe(recentFullStop);
    expect(result.reports[2]?.["peal_backup_last_failure_timestamp"]).toBe(0);
  });

  it("does not launch a spurious full backup or emit last_success=0 when pgbackrest info returns corrupt JSON", () => {
    const coldStart = runSchedulerTicks({
      now,
      ticks: 1,
      infoSteps: [{ stdout: '[{"backup": [', exitCode: 0 }],
    });

    expect(coldStart.commands.filter((cmd) => cmd.startsWith("backup"))).toStrictEqual([]);
    expect(coldStart.reports).toHaveLength(1);
    expect(coldStart.reports[0]?.["peal_backup_last_success_timestamp"]).toBeUndefined();
    expect(coldStart.reports[0]?.["peal_backup_last_failure_timestamp"]).toBe(now);

    const warmStanza = runSchedulerTicks({
      now,
      ticks: 2,
      infoSteps: [
        { stdout: infoJsonForBackups([{ type: "full", stop: recentFullStop }]) },
        { stdout: '{"error":"unexpected object"}', exitCode: 0 },
      ],
    });

    expect(warmStanza.commands.filter((cmd) => cmd.startsWith("backup"))).toStrictEqual([]);
    expect(warmStanza.reports).toHaveLength(2);
    expect(warmStanza.reports[1]?.["peal_backup_last_success_timestamp"]).toBe(recentFullStop);
    expect(warmStanza.reports[1]?.["peal_backup_last_failure_timestamp"]).toBe(now);
  });

  it("runs an initial full backup when pgbackrest info succeeds with an empty backup list", () => {
    const result = runSchedulerTicks({
      now,
      ticks: 1,
      infoSteps: [
        // Pre-backup info: genuinely empty stanza.
        { stdout: infoJsonForBackups([]) },
        // Post-backup info: initial full backup completed.
        { stdout: infoJsonForBackups([{ type: "full", stop: now }]) },
      ],
      backupSteps: [{ exitCode: 0 }],
    });

    expect(result.commands.filter((cmd) => cmd.startsWith("backup"))).toStrictEqual([
      "backup --type=full",
    ]);
    expect(result.reports).toHaveLength(1);
    expect(result.reports[0]?.["peal_backup_last_success_timestamp"]).toBe(now);
    expect(result.reports[0]?.["peal_backup_last_failure_timestamp"]).toBe(0);
  });

  it("resets peal_backup_last_failure_timestamp to 0 after a subsequent backup succeeds", () => {
    const result = runSchedulerTicks({
      now,
      ticks: 2,
      infoSteps: [
        // Tick 1: stale full backup (>23h old, <7d old) -> diff backup due, fails.
        { stdout: infoJsonForBackups([{ type: "full", stop: staleFullStop }]) },
        // Tick 2 pre-backup: still stale -> diff backup due, succeeds.
        { stdout: infoJsonForBackups([{ type: "full", stop: staleFullStop }]) },
        // Tick 2 post-backup: repo reflects the completed diff backup.
        {
          stdout: infoJsonForBackups([
            { type: "full", stop: staleFullStop },
            { type: "diff", stop: now },
          ]),
        },
      ],
      backupSteps: [{ exitCode: 1 }, { exitCode: 0 }],
    });

    expect(result.commands.filter((cmd) => cmd.startsWith("backup"))).toStrictEqual([
      "backup --type=diff",
      "backup --type=diff",
    ]);
    expect(result.reports).toHaveLength(2);

    // Tick 1 recorded the failure while preserving the stale backup's timestamp.
    expect(result.reports[0]?.["peal_backup_last_success_timestamp"]).toBe(staleFullStop);
    expect(result.reports[0]?.["peal_backup_last_failure_timestamp"]).toBe(now);

    // Tick 2 recovered: last_success advanced and failed_at cleared back to 0.
    expect(result.reports[1]?.["peal_backup_last_success_timestamp"]).toBe(now);
    expect(result.reports[1]?.["peal_backup_last_failure_timestamp"]).toBe(0);
  });

  it("preserves last_success and recovers cleanly when post-backup pgbackrest info fails transiently", () => {
    const result = runSchedulerTicks({
      now,
      ticks: 2,
      infoSteps: [
        // Tick 1 pre-backup: stale full backup -> diff backup runs and succeeds.
        { stdout: infoJsonForBackups([{ type: "full", stop: staleFullStop }]) },
        // Tick 1 post-backup: transient S3 error reading updated repo info.
        { stdout: "", stderr: "ERROR: [039]: transient read error\n", exitCode: 39 },
        // Tick 2: info recovers and shows the completed diff backup.
        {
          stdout: infoJsonForBackups([
            { type: "full", stop: staleFullStop },
            { type: "diff", stop: now },
          ]),
        },
      ],
      backupSteps: [{ exitCode: 0 }],
    });

    expect(result.commands.filter((cmd) => cmd.startsWith("backup"))).toStrictEqual([
      "backup --type=diff",
    ]);
    expect(result.reports).toHaveLength(2);

    // Tick 1 preserves the previous known timestamp instead of emitting 0.
    expect(result.reports[0]?.["peal_backup_last_success_timestamp"]).toBe(staleFullStop);
    expect(result.reports[0]?.["peal_backup_last_failure_timestamp"]).toBe(now);

    // Tick 2 picks up the completed backup timestamp and resets failed_at to 0.
    expect(result.reports[1]?.["peal_backup_last_success_timestamp"]).toBe(now);
    expect(result.reports[1]?.["peal_backup_last_failure_timestamp"]).toBe(0);
  });

  it("splits ALTER ROLE LOGIN PASSWORD and ALTER ROLE SET into separate valid Postgres statements", () => {
    const script = schedulerScript(true);
    expect(script).not.toMatch(/ALTER ROLE [^\n]+PASSWORD[^\n]+SET default_transaction_read_only/u);
    expect(script).toContain("ALTER ROLE peal_metrics LOGIN PASSWORD %L");
    expect(script).toContain("ALTER ROLE peal_metrics SET default_transaction_read_only = on");
    expect(script).toContain("trap on_term TERM INT");
  });
});
