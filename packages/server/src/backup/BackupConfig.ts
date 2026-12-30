import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { redactTelemetryText } from "../telemetry/Observability.ts";

export const DEFAULT_BACKUP_WORK_DIR = "/work";
export const DEFAULT_BACKUP_PATH_ENV =
  "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/lib/postgresql/18/bin";

const PLACEHOLDER_SECRET_FRAGMENTS = ["replace-me", "dev-only", "replace-in-production"] as const;

export class BackupConfigError extends Schema.TaggedError<
  BackupConfigError,
  { readonly brand: unique symbol }
>()("BackupConfigError", {
  reason: Schema.String,
}) {}

export interface ParsedPostgresConnection {
  readonly database: string;
  readonly host: string;
  readonly password: Option.Option<Redacted.Redacted<string>>;
  readonly port: number;
  readonly sslMode: Option.Option<string>;
  readonly user: string;
}

export interface BackupS3Config {
  readonly accessKeyId: Redacted.Redacted<string>;
  readonly bucket: string;
  readonly endpoint: string;
  readonly region: string;
  readonly secretAccessKey: Redacted.Redacted<string>;
}

export interface BackupAxiomConfig {
  readonly axiomApiToken: Option.Option<Redacted.Redacted<string>>;
  readonly axiomLogsDataset: Option.Option<string>;
  readonly axiomOtlpEndpoint: Option.Option<string>;
  readonly nodeEnv: string;
  readonly serverImage: Option.Option<string>;
}

export interface OfflineBackupConfigValues {
  readonly axiom: BackupAxiomConfig;
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly pathEnv: string;
  readonly workDir: string;
}

export interface BackupConfigValues extends OfflineBackupConfigValues {
  readonly databaseUrl: Redacted.Redacted<string>;
  readonly s3: BackupS3Config;
}

const optionalNonEmptyString = (name: string): Config.Config<Option.Option<string>> =>
  Config.option(Config.String(name)).pipe(
    Config.map((value) =>
      Option.flatMap(value, (raw) => {
        const trimmed = raw.trim();

        return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
      }),
    ),
  );

const optionalNonEmptyRedacted = (
  name: string,
): Config.Config<Option.Option<Redacted.Redacted<string>>> =>
  Config.option(Config.Redacted(name)).pipe(
    Config.map((value) =>
      Option.flatMap(value, (raw) => {
        const trimmed = Redacted.value(raw).trim();

        return trimmed.length > 0 ? Option.some(Redacted.make(trimmed)) : Option.none();
      }),
    ),
  );

const isWeakOrPlaceholderKey = (secret: string): boolean => {
  const trimmed = secret.trim();

  if (trimmed.length < 32) {
    return true;
  }

  const lower = trimmed.toLowerCase();

  if (lower === "peal") {
    return true;
  }

  return PLACEHOLDER_SECRET_FRAGMENTS.some((fragment) => lower.includes(fragment));
};

export const validateBackupEncryptionKey = (
  key: Redacted.Redacted<string>,
): Effect.Effect<Redacted.Redacted<string>, BackupConfigError> => {
  const trimmed = Redacted.value(key).trim();

  if (isWeakOrPlaceholderKey(trimmed)) {
    return Effect.fail(
      new BackupConfigError({
        reason:
          "PEAL_BACKUP_ENCRYPTION_KEY must be a non-placeholder secret of at least 32 characters.",
      }),
    );
  }

  return Effect.succeed(Redacted.make(trimmed));
};

const ALLOWED_PG_PROTOCOLS = new Set(["postgres:", "postgresql:"]);

const decodePort = (rawPort: string): Effect.Effect<number, BackupConfigError> => {
  const port = rawPort.length > 0 ? Number(rawPort) : 5432;
  const isValid = Number.isInteger(port) && port >= 1 && port <= 65_535;

  return isValid
    ? Effect.succeed(port)
    : Effect.fail(new BackupConfigError({ reason: "DATABASE_URL must specify a valid TCP port." }));
};

const decodeOptionalTrimmed = (raw: string | null): Option.Option<string> => {
  const trimmed = raw?.trim() ?? "";

  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

const decodeOptionalCredential = (raw: string): Option.Option<Redacted.Redacted<string>> =>
  raw.length > 0 ? Option.some(Redacted.make(decodeURIComponent(raw))) : Option.none();

const decodeHostAndDatabase = (
  parsed: URL,
): Effect.Effect<{ readonly database: string; readonly host: string }, BackupConfigError> => {
  const host = parsed.hostname.trim();
  const rawDatabase = parsed.pathname.replace(/^\/+/u, "");
  const database = rawDatabase.length > 0 ? decodeURIComponent(rawDatabase) : "";

  return host.length > 0 && database.length > 0
    ? Effect.succeed({ database, host })
    : Effect.fail(
        new BackupConfigError({
          reason: "DATABASE_URL must include both a host and a database name.",
        }),
      );
};

const extractPostgresConnection = (
  parsed: URL,
): Effect.Effect<ParsedPostgresConnection, BackupConfigError> =>
  Effect.gen(function* () {
    if (!ALLOWED_PG_PROTOCOLS.has(parsed.protocol)) {
      return yield* new BackupConfigError({
        reason: "DATABASE_URL must use the postgres:// or postgresql:// scheme.",
      });
    }

    const { database, host } = yield* decodeHostAndDatabase(parsed);
    const port = yield* decodePort(parsed.port);
    const user = parsed.username.length > 0 ? decodeURIComponent(parsed.username) : "postgres";

    return {
      database,
      host,
      password: decodeOptionalCredential(parsed.password),
      port,
      sslMode: decodeOptionalTrimmed(parsed.searchParams.get("sslmode")),
      user,
    };
  });

/**
 * Parses a PostgreSQL connection URL into discrete connection fields so child processes
 * (`pg_dump`, `psql`, `pg_restore`) receive the password exclusively via `PGPASSWORD`
 * environment variable and never in command-line arguments.
 */
export const parsePostgresConnection = (
  databaseUrl: Redacted.Redacted<string>,
): Effect.Effect<ParsedPostgresConnection, BackupConfigError> =>
  Effect.try({
    catch: () =>
      new BackupConfigError({
        reason: "DATABASE_URL is not a valid postgres:// or postgresql:// connection URL.",
      }),
    try: () => new URL(Redacted.value(databaseUrl).trim()),
  }).pipe(Effect.flatMap(extractPostgresConnection));

/**
 * Replaces the target database path component of a PostgreSQL connection URL while
 * preserving credentials, host, port, and query parameters.
 */
export const withPostgresDatabase = (
  databaseUrl: Redacted.Redacted<string>,
  databaseName: string,
): Effect.Effect<Redacted.Redacted<string>, BackupConfigError> =>
  Effect.try({
    catch: () =>
      new BackupConfigError({
        reason: "DATABASE_URL is not a valid postgres:// connection URL.",
      }),
    try: () => {
      const parsed = new URL(Redacted.value(databaseUrl).trim());
      parsed.pathname = `/${encodeURIComponent(databaseName)}`;

      return Redacted.make(parsed.toString());
    },
  });

const OfflineBackupConfigSchema: Config.Config<OfflineBackupConfigValues> = Config.all({
  axiom: Config.all({
    axiomApiToken: optionalNonEmptyRedacted("AXIOM_API_TOKEN"),
    axiomLogsDataset: optionalNonEmptyString("AXIOM_LOGS_DATASET"),
    axiomOtlpEndpoint: optionalNonEmptyString("AXIOM_OTLP_ENDPOINT"),
    nodeEnv: Config.String("NODE_ENV").pipe(Config.withDefault("production")),
    serverImage: optionalNonEmptyString("PEAL_SERVER_IMAGE"),
  }),
  encryptionKey: Config.Redacted("PEAL_BACKUP_ENCRYPTION_KEY"),
  pathEnv: Config.String("PATH").pipe(Config.withDefault(DEFAULT_BACKUP_PATH_ENV)),
}).pipe(Config.map((raw) => ({ ...raw, workDir: DEFAULT_BACKUP_WORK_DIR })));

const BackupConfigSchema: Config.Config<BackupConfigValues> = Config.all({
  databaseUrl: Config.Redacted("DATABASE_URL"),
  offline: OfflineBackupConfigSchema,
  s3: Config.all({
    accessKeyId: Config.Redacted("S3_ACCESS_KEY_ID"),
    bucket: Config.String("S3_BUCKET"),
    endpoint: Config.String("S3_ENDPOINT"),
    region: Config.String("S3_REGION").pipe(Config.withDefault("auto")),
    secretAccessKey: Config.Redacted("S3_SECRET_ACCESS_KEY"),
  }),
}).pipe(
  Config.map(({ databaseUrl, offline, s3 }) => ({
    ...offline,
    databaseUrl,
    s3: {
      ...s3,
      bucket: s3.bucket.trim(),
      endpoint: s3.endpoint.trim(),
      region: s3.region.trim(),
    },
  })),
);

const readConfig = <A>(config: Config.Config<A>): Effect.Effect<A, BackupConfigError> =>
  config.pipe(
    Effect.mapError(
      (cause) =>
        new BackupConfigError({
          reason: redactTelemetryText(String(cause.message)),
        }),
    ),
  );

export const loadOfflineBackupConfig: Effect.Effect<OfflineBackupConfigValues, BackupConfigError> =
  Effect.gen(function* () {
    const raw = yield* readConfig(OfflineBackupConfigSchema);
    const encryptionKey = yield* validateBackupEncryptionKey(raw.encryptionKey);

    return { ...raw, encryptionKey };
  });

export const loadBackupConfig: Effect.Effect<BackupConfigValues, BackupConfigError> = Effect.gen(
  function* () {
    const raw = yield* readConfig(BackupConfigSchema);
    const encryptionKey = yield* validateBackupEncryptionKey(raw.encryptionKey);
    yield* parsePostgresConnection(raw.databaseUrl);

    if (raw.s3.bucket.length === 0 || raw.s3.endpoint.length === 0) {
      return yield* new BackupConfigError({
        reason: "S3_BUCKET and S3_ENDPOINT must be non-empty.",
      });
    }

    return {
      ...raw,
      encryptionKey,
    };
  },
);
