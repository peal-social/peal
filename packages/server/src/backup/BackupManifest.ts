import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { BACKUP_OBJECT_PREFIX } from "./BackupScope.ts";

export const BACKUP_ID_PATTERN = /^[0-9]{8}T[0-9]{6}Z$/u;

export const BackupPartSchema = Schema.Struct({
  bytes: Schema.Finite,
  key: Schema.String,
  sha256: Schema.String,
});

export type BackupPart = typeof BackupPartSchema.Type;

export const BackupManifestSchema = Schema.Struct({
  backupId: Schema.String,
  completedAt: Schema.String,
  parts: Schema.Struct({
    database: BackupPartSchema,
    domainObjects: BackupPartSchema,
  }),
  postgresVersion: Schema.String,
  startedAt: Schema.String,
  tableCounts: Schema.Record(Schema.String, Schema.Finite),
  version: Schema.Literal(1),
});

export type BackupManifest = typeof BackupManifestSchema.Type;

export class BackupManifestError extends Schema.TaggedError<
  BackupManifestError,
  { readonly brand: unique symbol }
>()("BackupManifestError", {
  reason: Schema.String,
}) {}

const BackupManifestJsonSchema = Schema.fromJsonString(BackupManifestSchema);
const encodeManifestEffect = Schema.encodeEffect(BackupManifestJsonSchema);
const decodeManifestEffect = Schema.decodeUnknownEffect(BackupManifestJsonSchema);

export interface BackupObjectKeys {
  readonly database: string;
  readonly domainObjects: string;
  readonly manifest: string;
  readonly prefix: string;
}

export const isValidBackupId = (backupId: string): boolean => BACKUP_ID_PATTERN.test(backupId);

export const validateBackupId = (backupId: string): Effect.Effect<string, BackupManifestError> => {
  const trimmed = backupId.trim();

  if (!isValidBackupId(trimmed)) {
    return Effect.fail(
      new BackupManifestError({
        reason: `Invalid backup ID "${trimmed}": expected UTC timestamp format YYYYMMDDTHHMMSSZ.`,
      }),
    );
  }

  return Effect.succeed(trimmed);
};

export const formatBackupId = (utc: DateTime.Utc): string => {
  const iso = DateTime.formatIso(utc);
  const compact = iso.slice(0, 19).replaceAll("-", "").replaceAll(":", "");

  return `${compact}Z`;
};

export const parseBackupIdEpochMs = (backupId: string): Option.Option<number> => {
  if (!isValidBackupId(backupId)) {
    return Option.none();
  }

  const iso = `${backupId.slice(0, 4)}-${backupId.slice(4, 6)}-${backupId.slice(6, 8)}T${backupId.slice(9, 11)}:${backupId.slice(11, 13)}:${backupId.slice(13, 15)}Z`;
  const parsed = DateTime.make(iso);

  return Option.map(parsed, DateTime.toEpochMillis);
};

export const backupObjectKeys = (backupId: string): BackupObjectKeys => {
  const prefix = `${BACKUP_OBJECT_PREFIX}${backupId}/`;

  return {
    database: `${prefix}database.dump.age`,
    domainObjects: `${prefix}domain-objects.copy.age`,
    manifest: `${prefix}manifest.json.age`,
    prefix,
  };
};

export const extractBackupIdFromKey = (key: string): Option.Option<string> => {
  if (!key.startsWith(BACKUP_OBJECT_PREFIX)) {
    return Option.none();
  }

  const rest = key.slice(BACKUP_OBJECT_PREFIX.length);
  const slashIndex = rest.indexOf("/");

  if (slashIndex <= 0) {
    return Option.none();
  }

  const candidate = rest.slice(0, slashIndex);

  return isValidBackupId(candidate) ? Option.some(candidate) : Option.none();
};

export const encodeBackupManifest = (
  manifest: BackupManifest,
): Effect.Effect<Uint8Array, BackupManifestError> =>
  encodeManifestEffect(manifest).pipe(
    Effect.mapBoth({
      onFailure: (cause) =>
        new BackupManifestError({
          reason: `Failed to encode backup manifest: ${String(cause.message)}`,
        }),
      onSuccess: (json) => new TextEncoder().encode(json),
    }),
  );

export const decodeBackupManifest = (
  bytes: Uint8Array,
): Effect.Effect<BackupManifest, BackupManifestError> =>
  decodeManifestEffect(new TextDecoder().decode(bytes)).pipe(
    Effect.mapError(
      (cause) =>
        new BackupManifestError({
          reason: `Failed to decode backup manifest: ${String(cause.message)}`,
        }),
    ),
  );
