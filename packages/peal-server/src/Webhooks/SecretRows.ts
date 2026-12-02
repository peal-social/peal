import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** A signing secret of an endpoint, sealed: never the secret in clear. */
export interface SecretRow {
  readonly secretId: string;
  readonly endpointId: string;
  /** `<keyId>.<iv>.<ciphertext>`, bound to `webhook:<endpointId>`. */
  readonly sealed: string;
  readonly keyId: string;
  readonly recorded: boolean;
  /** The endpoint's version that recorded it; null until then, or when the command's outcome was not known. */
  readonly version: number | null;
  readonly createdAt: Date;
}

/** One value of a header set, sealed for its endpoint, its name and the origin it goes to. */
export interface HeaderRow {
  readonly setId: string;
  readonly position: number;
  readonly endpointId: string;
  readonly name: string;
  readonly origin: string;
  readonly sealed: string;
  readonly keyId: string;
  readonly recorded: boolean;
  readonly version: number | null;
  readonly createdAt: Date;
}

/** The origin an endpoint's deliveries go to, as the version that recorded it had it. */
export interface OriginRow {
  readonly endpointId: string;
  readonly origin: string;
  readonly version: number | null;
}

/**
 * What an endpoint holds once a command went through, as the model has it
 * at that command's version: the secrets it signs with, its header set
 * (null for none), the origin of its address. A kind left out is not
 * touched.
 */
export interface Keep {
  readonly secretIds?: ReadonlyArray<string>;
  readonly setId?: string | null;
  readonly origin?: string;
}

const newer = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.max(a, b));

/** Whether a recorded row is one an endpoint's version `version` replaced: recorded at an older known version, and not kept. */
const replaced = (row: { readonly recorded: boolean; readonly version: number | null }, version: number | null, kept: boolean) =>
  version !== null && row.recorded && row.version !== null && row.version < version && !kept;

/**
 * The sealed secrets and header values of every endpoint, outside the
 * model: what the webhooks model's `Secrets` external system keeps.
 * Postgres in the server (`webhooks.signing_secrets`,
 * `webhooks.header_values`), memory in tests and the local entry.
 */
export class SecretRows extends Context.Service<
  SecretRows,
  {
    readonly putSecret: (row: SecretRow) => Effect.Effect<void>;
    readonly secret: (secretId: string) => Effect.Effect<Option.Option<SecretRow>>;
    /** Every secret of an endpoint, oldest first. */
    readonly secretsOf: (endpointId: string) => Effect.Effect<ReadonlyArray<SecretRow>>;
    readonly putHeaders: (rows: ReadonlyArray<HeaderRow>) => Effect.Effect<void>;
    /** A set's values, in their order. */
    readonly headers: (setId: string) => Effect.Effect<ReadonlyArray<HeaderRow>>;
    /** The set an endpoint holds: the recorded one of its newest version. */
    readonly currentSet: (endpointId: string) => Effect.Effect<ReadonlyArray<HeaderRow>>;
    /** The origin the endpoint's newest recorded version has. */
    readonly origin: (endpointId: string) => Effect.Effect<Option.Option<string>>;
    /**
     * Marks what the endpoint holds at `version` as recorded, and deletes
     * of each kind named the rows recorded at an older known version that
     * it no longer holds. It never deletes a row not yet recorded, which
     * another command may be about to record, nor one recorded at a newer
     * version, nor one whose version is not known (`null`: the command's
     * outcome was not known, so the row stays until the endpoint goes).
     */
    readonly record: (endpointId: string, keep: Keep, version: number | null) => Effect.Effect<void>;
    /** Deletes secrets and sets a refused command drew, unless something recorded them since. */
    readonly abandon: (drawn: { readonly secretIds: ReadonlyArray<string>; readonly setIds: ReadonlyArray<string> }) => Effect.Effect<void>;
    /** Deletes everything of an endpoint, its origin included. */
    readonly discard: (endpointId: string) => Effect.Effect<void>;
    /** Deletes what no endpoint recorded since before `before`. */
    readonly sweep: (before: Date) => Effect.Effect<void>;
  }
>()("Peal/Webhooks/SecretRows") {}

/** The rows in memory, fresh each time the Layer is built. */
export const MemorySecretRows = Layer.sync(SecretRows, () => {
  let secrets: ReadonlyArray<SecretRow> = [];
  let values: ReadonlyArray<HeaderRow> = [];
  let origins: ReadonlyArray<OriginRow> = [];
  const byVersion = (a: { readonly version: number | null; readonly createdAt: Date }, b: typeof a) =>
    (b.version ?? -1) - (a.version ?? -1) || b.createdAt.getTime() - a.createdAt.getTime();
  return SecretRows.of({
    putSecret: (row) =>
      Effect.sync(() => {
        secrets = [...secrets.filter((kept) => kept.secretId !== row.secretId), row];
      }),
    secret: (secretId) => Effect.sync(() => Option.fromUndefinedOr(secrets.find((row) => row.secretId === secretId))),
    secretsOf: (endpointId) =>
      Effect.sync(() =>
        secrets.filter((row) => row.endpointId === endpointId).toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      ),
    putHeaders: (rows) =>
      Effect.sync(() => {
        values = [...values, ...rows];
      }),
    headers: (setId) =>
      Effect.sync(() => values.filter((row) => row.setId === setId).toSorted((a, b) => a.position - b.position)),
    currentSet: (endpointId) =>
      Effect.sync(() => {
        const setId = values.filter((row) => row.endpointId === endpointId && row.recorded).toSorted(byVersion)[0]?.setId;
        return values.filter((row) => row.setId === setId).toSorted((a, b) => a.position - b.position);
      }),
    origin: (endpointId) =>
      Effect.sync(() => Option.map(Option.fromUndefinedOr(origins.find((row) => row.endpointId === endpointId)), (row) => row.origin)),
    record: (endpointId, keep, version) =>
      Effect.sync(() => {
        if (keep.secretIds !== undefined) {
          const kept = keep.secretIds;
          secrets = secrets
            .filter((row) => row.endpointId !== endpointId || !replaced(row, version, kept.includes(row.secretId)))
            .map((row) =>
              row.endpointId === endpointId && kept.includes(row.secretId)
                ? { ...row, recorded: true, version: newer(row.recorded ? row.version : null, version) }
                : row,
            );
        }
        if (keep.setId !== undefined) {
          const kept = keep.setId;
          values = values
            .filter((row) => row.endpointId !== endpointId || !replaced(row, version, row.setId === kept))
            .map((row) =>
              row.endpointId === endpointId && row.setId === kept
                ? { ...row, recorded: true, version: newer(row.recorded ? row.version : null, version) }
                : row,
            );
        }
        if (keep.origin !== undefined) {
          const stored = origins.find((row) => row.endpointId === endpointId);
          if (stored === undefined || stored.version === null || (version !== null && version >= stored.version)) {
            origins = [...origins.filter((row) => row.endpointId !== endpointId), { endpointId, origin: keep.origin, version }];
          }
        }
      }),
    abandon: ({ secretIds, setIds }) =>
      Effect.sync(() => {
        secrets = secrets.filter((row) => row.recorded || !secretIds.includes(row.secretId));
        values = values.filter((row) => row.recorded || !setIds.includes(row.setId));
      }),
    discard: (endpointId) =>
      Effect.sync(() => {
        secrets = secrets.filter((row) => row.endpointId !== endpointId);
        values = values.filter((row) => row.endpointId !== endpointId);
        origins = origins.filter((row) => row.endpointId !== endpointId);
      }),
    sweep: (before) =>
      Effect.sync(() => {
        secrets = secrets.filter((row) => row.recorded || row.createdAt >= before);
        values = values.filter((row) => row.recorded || row.createdAt >= before);
      }),
  });
});
