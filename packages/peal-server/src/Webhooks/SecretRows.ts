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
  /** Whether the endpoint was seen to hold it; drawn rows wait for the model's word. */
  readonly recorded: boolean;
  /** The endpoint's version that recorded it: null until then, and on rows recorded before versions were kept. */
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

/**
 * What an endpoint holds as the model has it at a version: the secrets it
 * signs with, its header set (null for none). A kind left out is not
 * touched.
 */
export interface Keep {
  readonly secretIds?: ReadonlyArray<string>;
  readonly setId?: string | null;
}

const newer = (a: number | null, b: number): number => (a === null ? b : Math.max(a, b));

/**
 * Whether a recorded row is one the endpoint's version `version` replaced:
 * not kept, and recorded at an older version, or at none (a row recorded
 * before versions were kept is older than any).
 */
const replaced = (
  row: { readonly recorded: boolean; readonly version: number | null },
  version: number,
  kept: boolean,
) => row.recorded && !kept && (row.version === null || row.version < version);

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
    /**
     * At once: marks what the endpoint holds at `version` as recorded, and
     * deletes, of each kind named, the recorded rows that version replaced
     * (older, or recorded before versions were kept, and not held). It
     * never deletes a row not yet recorded, which a command may be about
     * to record, nor one recorded at a newer version.
     */
    readonly record: (endpointId: string, keep: Keep, version: number) => Effect.Effect<void>;
    /** Deletes secrets and sets a refused command drew, unless something recorded them since. */
    readonly abandon: (drawn: {
      readonly secretIds: ReadonlyArray<string>;
      readonly setIds: ReadonlyArray<string>;
    }) => Effect.Effect<void>;
    /** Deletes everything of an endpoint. */
    readonly discard: (endpointId: string) => Effect.Effect<void>;
    /** Up to `limit` endpoints with a row at no version (drawn, or recorded before versions) made before `before`: the ones to settle with the model. */
    readonly unsettled: (before: Date, limit: number) => Effect.Effect<ReadonlyArray<string>>;
    /** Deletes the endpoint's rows not recorded and made before `before`: once the model said it does not hold them. */
    readonly dropUnrecorded: (endpointId: string, before: Date) => Effect.Effect<void>;
  }
>()("Peal/Webhooks/SecretRows") {}

/** The rows in memory, fresh each time the Layer is built. */
export const MemorySecretRows = Layer.sync(SecretRows, () => {
  let secrets: ReadonlyArray<SecretRow> = [];
  let values: ReadonlyArray<HeaderRow> = [];
  return SecretRows.of({
    putSecret: (row) =>
      Effect.sync(() => {
        secrets = [...secrets.filter((kept) => kept.secretId !== row.secretId), row];
      }),
    secret: (secretId) =>
      Effect.sync(() => Option.fromUndefinedOr(secrets.find((row) => row.secretId === secretId))),
    secretsOf: (endpointId) =>
      Effect.sync(() =>
        secrets
          .filter((row) => row.endpointId === endpointId)
          .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
      ),
    putHeaders: (rows) =>
      Effect.sync(() => {
        values = [...values, ...rows];
      }),
    headers: (setId) =>
      Effect.sync(() =>
        values.filter((row) => row.setId === setId).toSorted((a, b) => a.position - b.position),
      ),
    record: (endpointId, keep, version) =>
      Effect.sync(() => {
        if (keep.secretIds !== undefined) {
          const kept = keep.secretIds;
          secrets = secrets
            .filter(
              (row) =>
                row.endpointId !== endpointId ||
                !replaced(row, version, kept.includes(row.secretId)),
            )
            .map((row) =>
              row.endpointId === endpointId && kept.includes(row.secretId)
                ? {
                    ...row,
                    recorded: true,
                    version: newer(row.recorded ? row.version : null, version),
                  }
                : row,
            );
        }
        if (keep.setId !== undefined) {
          const kept = keep.setId;
          values = values
            .filter(
              (row) => row.endpointId !== endpointId || !replaced(row, version, row.setId === kept),
            )
            .map((row) =>
              row.endpointId === endpointId && row.setId === kept
                ? {
                    ...row,
                    recorded: true,
                    version: newer(row.recorded ? row.version : null, version),
                  }
                : row,
            );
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
      }),
    unsettled: (before, limit) =>
      Effect.sync(() =>
        [
          ...new Set(
            [...secrets, ...values]
              .values()
              .filter((row) => row.version === null && row.createdAt < before)
              .map((row) => row.endpointId),
          ),
        ].slice(0, limit),
      ),
    dropUnrecorded: (endpointId, before) =>
      Effect.sync(() => {
        const dropped = (row: SecretRow | HeaderRow) =>
          row.endpointId === endpointId && !row.recorded && row.createdAt < before;
        secrets = secrets.filter((row) => !dropped(row));
        values = values.filter((row) => !dropped(row));
      }),
  });
});
