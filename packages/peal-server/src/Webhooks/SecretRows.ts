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
  readonly createdAt: Date;
}

/** What an endpoint keeps once a command recorded it: the rest of its kind is forgotten. */
export interface Keep {
  readonly secretIds?: ReadonlyArray<string>;
  /** The header set the endpoint now holds; null for none. */
  readonly setId?: string | null;
}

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
    /** The set an endpoint holds: its newest recorded one. */
    readonly currentSet: (endpointId: string) => Effect.Effect<ReadonlyArray<HeaderRow>>;
    /** Marks what the endpoint now holds as recorded, and deletes the others of each kind named. */
    readonly record: (endpointId: string, keep: Keep) => Effect.Effect<void>;
    /** Deletes secrets and sets a refused command drew. */
    readonly abandon: (drawn: { readonly secretIds: ReadonlyArray<string>; readonly setIds: ReadonlyArray<string> }) => Effect.Effect<void>;
    /** Deletes everything of an endpoint. */
    readonly discard: (endpointId: string) => Effect.Effect<void>;
    /** Deletes what no endpoint recorded since before `before`. */
    readonly sweep: (before: Date) => Effect.Effect<void>;
  }
>()("Peal/Webhooks/SecretRows") {}

/** The rows in memory, fresh each time the Layer is built. */
export const MemorySecretRows = Layer.sync(SecretRows, () => {
  let secrets: ReadonlyArray<SecretRow> = [];
  let values: ReadonlyArray<HeaderRow> = [];
  const newestRecordedSet = (endpointId: string): string | undefined =>
    values
      .filter((row) => row.endpointId === endpointId && row.recorded)
      .toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.setId;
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
        const setId = newestRecordedSet(endpointId);
        return values.filter((row) => row.setId === setId).toSorted((a, b) => a.position - b.position);
      }),
    record: (endpointId, keep) =>
      Effect.sync(() => {
        if (keep.secretIds !== undefined) {
          const kept = keep.secretIds;
          secrets = secrets
            .filter((row) => row.endpointId !== endpointId || kept.includes(row.secretId))
            .map((row) => (kept.includes(row.secretId) ? { ...row, recorded: true } : row));
        }
        if (keep.setId !== undefined) {
          const kept = keep.setId;
          values = values
            .filter((row) => row.endpointId !== endpointId || row.setId === kept)
            .map((row) => (row.setId === kept ? { ...row, recorded: true } : row));
        }
      }),
    abandon: ({ secretIds, setIds }) =>
      Effect.sync(() => {
        secrets = secrets.filter((row) => !secretIds.includes(row.secretId));
        values = values.filter((row) => !setIds.includes(row.setId));
      }),
    discard: (endpointId) =>
      Effect.sync(() => {
        secrets = secrets.filter((row) => row.endpointId !== endpointId);
        values = values.filter((row) => row.endpointId !== endpointId);
      }),
    sweep: (before) =>
      Effect.sync(() => {
        secrets = secrets.filter((row) => row.recorded || row.createdAt >= before);
        values = values.filter((row) => row.recorded || row.createdAt >= before);
      }),
  });
});
