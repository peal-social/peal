import { BunRuntime } from "@effect/platform-bun";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Match from "effect/Match";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as OtlpLogger from "effect/observability/OtlpLogger";
import * as OtlpSerialization from "effect/observability/OtlpSerialization";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { resolveAxiomOtlpConfig } from "../config/ServerConfig.ts";
import { PublicHttp, PublicHttpLive } from "../outbound/PublicHttp.ts";
import { makeRedactingOtlpHttpClient, resolveServiceVersion } from "../telemetry/Observability.ts";
import {
  BackupError,
  BackupPlatformLayer,
  checkBackupHealth,
  listCompleteBackups,
  runBackupOnce,
  runScheduledCycle,
} from "./Backup.ts";
import type { BackupAxiomConfig, BackupConfigValues } from "./BackupConfig.ts";
import { loadBackupConfig, loadOfflineBackupConfig } from "./BackupConfig.ts";
import { BACKUP_POLL_INTERVAL_MINUTES } from "./BackupScope.ts";
import { makeS3BackupStore } from "./BackupStore.ts";
import { downloadBackup, runOfflineDrill } from "./OfflineDrill.ts";
import { restoreBackup, runDrill } from "./Restore.ts";

interface OfflineDrillCommand {
  readonly _tag: "offlineDrill";
  readonly backupId: string | undefined;
  readonly sourceDir: string;
}

type BucketCommand =
  | { readonly _tag: "run" }
  | { readonly _tag: "once" }
  | { readonly _tag: "list" }
  | { readonly _tag: "health" }
  | { readonly _tag: "restore"; readonly backupId: string; readonly targetDatabase: string }
  | { readonly _tag: "download"; readonly backupId: string; readonly intoDir: string }
  | { readonly _tag: "drill"; readonly backupId: string | undefined };

type BackupCliCommand = BucketCommand | OfflineDrillCommand;

const parseFlagPair = (
  args: readonly string[],
  index: number,
  allowedFlags: ReadonlySet<string>,
  commandName: string,
): Effect.Effect<readonly [string, string], BackupError> => {
  const flag = args[index] ?? "";
  const value = args[index + 1];

  return allowedFlags.has(flag) && value !== undefined
    ? Effect.succeed([flag, value] as const)
    : Effect.fail(new BackupError({ reason: `Unknown ${commandName} argument: ${flag}` }));
};

const parseNamedFlags = (
  args: readonly string[],
  allowedFlags: ReadonlySet<string>,
  commandName: string,
): Effect.Effect<ReadonlyMap<string, string>, BackupError> => {
  const pairIndices: number[] = [];

  for (let index = 0; index < args.length; index += 2) {
    pairIndices.push(index);
  }

  return Effect.forEach(
    pairIndices,
    (index) => parseFlagPair(args, index, allowedFlags, commandName),
    { concurrency: 1 },
  ).pipe(Effect.map((pairs) => new Map(pairs)));
};

const parseDrillArgs = (args: readonly string[]): Effect.Effect<BackupCliCommand, BackupError> =>
  parseNamedFlags(args, new Set(["--backup", "--from"]), "drill").pipe(
    Effect.map((flags) => {
      const backupId = flags.get("--backup");
      const sourceDir = flags.get("--from");

      return sourceDir !== undefined
        ? { _tag: "offlineDrill" as const, backupId, sourceDir }
        : { _tag: "drill" as const, backupId };
    }),
  );

const parseDownloadArgs = (args: readonly string[]): Effect.Effect<BackupCliCommand, BackupError> =>
  parseNamedFlags(args, new Set(["--backup", "--into"]), "download").pipe(
    Effect.flatMap((flags) => {
      const backupId = flags.get("--backup");
      const intoDir = flags.get("--into");

      return backupId !== undefined && intoDir !== undefined
        ? Effect.succeed({ _tag: "download" as const, backupId, intoDir })
        : Effect.fail(
            new BackupError({
              reason: "Usage: peal-backup download --backup <id> --into <directory>",
            }),
          );
    }),
  );

const parseRestoreArgs = (args: readonly string[]): Effect.Effect<BackupCliCommand, BackupError> =>
  parseNamedFlags(args, new Set(["--backup", "--into"]), "restore").pipe(
    Effect.flatMap((flags) => {
      const backupId = flags.get("--backup");
      const targetDatabase = flags.get("--into");

      return backupId !== undefined && targetDatabase !== undefined
        ? Effect.succeed({ _tag: "restore" as const, backupId, targetDatabase })
        : Effect.fail(
            new BackupError({
              reason: "Usage: peal-backup restore --backup <id> --into <database>",
            }),
          );
    }),
  );

const COMMAND_PARSERS: ReadonlyMap<
  string,
  (args: readonly string[]) => Effect.Effect<BackupCliCommand, BackupError>
> = new Map([
  ["download", parseDownloadArgs],
  ["drill", parseDrillArgs],
  ["health", () => Effect.succeed({ _tag: "health" as const })],
  ["list", () => Effect.succeed({ _tag: "list" as const })],
  ["once", () => Effect.succeed({ _tag: "once" as const })],
  ["restore", parseRestoreArgs],
  ["run", () => Effect.succeed({ _tag: "run" as const })],
]);

const parseCliArgs = (argv: readonly string[]): Effect.Effect<BackupCliCommand, BackupError> => {
  const command = argv[0] ?? "run";
  const parser = COMMAND_PARSERS.get(command);

  return parser !== undefined
    ? parser(argv.slice(1))
    : Effect.fail(
        new BackupError({
          reason: `Unknown command "${command}". Expected one of: run, once, list, health, restore, download, drill.`,
        }),
      );
};

const makeBackupLoggingLayer = (
  axiomConfig: BackupAxiomConfig,
): Layer.Layer<OtlpExporter.Flusher, never, PublicHttp> => {
  const resolved = resolveAxiomOtlpConfig({
    axiomApiToken: axiomConfig.axiomApiToken,
    axiomLogsDataset: axiomConfig.axiomLogsDataset,
    axiomMetricsDataset: Option.none(),
    axiomOtlpEndpoint: axiomConfig.axiomOtlpEndpoint,
    axiomTracesDataset: Option.none(),
    nodeEnv: axiomConfig.nodeEnv,
  });

  if (Option.isNone(resolved)) {
    return OtlpExporter.layerFlusher;
  }

  const axiom = resolved.value;
  const serviceVersion = resolveServiceVersion({ serverImage: axiomConfig.serverImage });
  const redactingHttpLayer = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(PublicHttp, (publicHttp) => makeRedactingOtlpHttpClient(publicHttp.client)),
  );

  return OtlpLogger.layer({
    compression: "none",
    exportInterval: Duration.seconds(2),
    headers: {
      Authorization: `Bearer ${Redacted.value(axiom.apiToken)}`,
      "X-Axiom-Dataset": axiom.logsDataset,
    },
    mergeWithExisting: true,
    resource: {
      attributes: {
        "deployment.environment": axiomConfig.nodeEnv,
      },
      serviceName: "peal-backup",
      ...(serviceVersion !== undefined ? { serviceVersion } : {}),
    },
    shutdownTimeout: Duration.seconds(3),
    url: `${axiom.baseUrl}/v1/logs`,
  }).pipe(Layer.provide(OtlpSerialization.layerJson), Layer.provide(redactingHttpLayer));
};

const formatAge = (ageMs: number): string => {
  const totalMinutes = Math.max(0, Math.floor(ageMs / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return `${String(days)}d${String(hours)}h`;
  }

  if (hours > 0) {
    return `${String(hours)}h${String(minutes)}m`;
  }

  return `${String(minutes)}m`;
};

const writeStdoutLine = (line: string): Effect.Effect<void> =>
  Effect.tryPromise({
    catch: () => undefined,
    try: () => Bun.write(Bun.stdout, `${line}\n`).then(() => undefined),
  }).pipe(Effect.ignore);

const writeStderrLine = (line: string): Effect.Effect<void> =>
  Effect.tryPromise({
    catch: () => undefined,
    try: () => Bun.write(Bun.stderr, `${line}\n`).then(() => undefined),
  }).pipe(Effect.ignore);

/** Sends a log line to Axiom only, for a message the CLI already prints to stderr. */
const withoutConsoleLogger = Effect.updateService(
  Logger.CurrentLoggers,
  (loggers) => new Set([...loggers].filter((logger) => logger !== Logger.defaultLogger)),
);

const executeBucketCommand = (command: BucketCommand, config: BackupConfigValues) =>
  Effect.gen(function* () {
    const store = yield* makeS3BackupStore(config.s3);

    return yield* Match.value(command).pipe(
      Match.tagsExhaustive({
        download: (command) =>
          downloadBackup({
            backupId: command.backupId,
            encryptionKey: config.encryptionKey,
            intoDir: command.intoDir,
            store,
            workDir: config.workDir,
          }),
        drill: (command) =>
          runDrill({
            ...(command.backupId !== undefined ? { backupId: command.backupId } : {}),
            encryptionKey: config.encryptionKey,
            pathEnv: config.pathEnv,
            store,
            workDir: config.workDir,
          }).pipe(Effect.asVoid),
        health: () =>
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const status = yield* checkBackupHealth({
              nowMs,
              store,
              workDir: config.workDir,
            });
            yield* writeStdoutLine(`ok source=${status.source} age=${formatAge(status.ageMs)}`);
          }),
        list: () =>
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            const backups = yield* listCompleteBackups(store);

            if (backups.length === 0) {
              yield* writeStdoutLine("No completed backups found.");

              return;
            }

            yield* Effect.forEach(
              backups,
              (entry) =>
                writeStdoutLine(
                  `${entry.backupId}\tage=${formatAge(nowMs - entry.timestampMs)}\tbytes=${String(entry.totalBytes)}`,
                ),
              { concurrency: 1 },
            );
          }),
        once: () =>
          runBackupOnce({
            databaseUrl: config.databaseUrl,
            encryptionKey: config.encryptionKey,
            pathEnv: config.pathEnv,
            store,
            workDir: config.workDir,
          }).pipe(Effect.asVoid),
        restore: (command) =>
          restoreBackup({
            backupId: command.backupId,
            databaseUrl: config.databaseUrl,
            encryptionKey: config.encryptionKey,
            pathEnv: config.pathEnv,
            store,
            targetDatabase: command.targetDatabase,
            workDir: config.workDir,
          }).pipe(Effect.asVoid),
        run: () =>
          Effect.gen(function* () {
            yield* Effect.logInfo("peal-backup: scheduler started").pipe(
              Effect.annotateLogs({ pollIntervalMinutes: BACKUP_POLL_INTERVAL_MINUTES }),
            );

            while (true) {
              yield* runScheduledCycle({
                databaseUrl: config.databaseUrl,
                encryptionKey: config.encryptionKey,
                pathEnv: config.pathEnv,
                store,
                workDir: config.workDir,
              }).pipe(
                Effect.catch((error) =>
                  Effect.logError(`peal-backup: cycle failed: ${error.message}`),
                ),
              );
              yield* Effect.sleep(Duration.minutes(BACKUP_POLL_INTERVAL_MINUTES));
            }
          }),
      }),
    );
  });

const platformLayer = Layer.mergeAll(BackupPlatformLayer, PublicHttpLive());

const withBackupLogging = <R>(
  command: Effect.Effect<void, BackupError, R>,
  axiomConfig: BackupAxiomConfig,
) =>
  command.pipe(
    Effect.tapError((error) =>
      Effect.logError(`peal-backup: ${error.message}`).pipe(withoutConsoleLogger),
    ),
    Effect.ensuring(
      Effect.flatMap(OtlpExporter.Flusher, (flusher) => flusher.flush).pipe(Effect.ignore),
    ),
    Effect.provide(makeBackupLoggingLayer(axiomConfig)),
  );

const runBucketCommand = (command: BucketCommand) =>
  loadBackupConfig.pipe(
    Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
    Effect.flatMap((config) =>
      withBackupLogging(executeBucketCommand(command, config), config.axiom),
    ),
  );

const runOfflineDrillCommand = (command: OfflineDrillCommand) =>
  loadOfflineBackupConfig.pipe(
    Effect.mapError((cause) => new BackupError({ reason: cause.reason })),
    Effect.flatMap((config) =>
      withBackupLogging(
        runOfflineDrill({
          backupId: command.backupId,
          encryptionKey: config.encryptionKey,
          pathEnv: config.pathEnv,
          sourceDir: command.sourceDir,
          workDir: config.workDir,
        }).pipe(Effect.asVoid),
        config.axiom,
      ),
    ),
  );

const mainProgram = Effect.gen(function* () {
  const command = yield* parseCliArgs(process.argv.slice(2));

  if (command._tag === "offlineDrill") {
    yield* runOfflineDrillCommand(command);
  } else {
    yield* runBucketCommand(command);
  }
}).pipe(
  Effect.tapError((error) => writeStderrLine(`peal-backup: ${error.message}`)),
  Effect.provide(platformLayer),
);

BunRuntime.runMain(mainProgram);
