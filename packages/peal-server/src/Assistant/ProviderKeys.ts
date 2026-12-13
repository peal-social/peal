import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type { ProviderId } from "peal-domain-assistant/Provider/Catalogue";
import { Keys } from "peal-domain-assistant/Provider/Keys.external";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { TokenCipher } from "../SocialAccounts/TokenCipher.ts";

/** One key a workspace gave for a provider, sealed: never a key in clear. */
export interface KeyRow {
  readonly workspaceId: WorkspaceId;
  readonly provider: ProviderId;
  /** The store's number for it, per workspace and provider, which `ConnectProvider` records. */
  readonly generation: number;
  /** `<keyId>.<iv>.<ciphertext>`, bound to the workspace, the provider and the whole address. */
  readonly sealed: string;
  readonly keyId: string;
  readonly savedAt: Date;
}

/**
 * The sealed keys of the providers each workspace connected, outside the
 * model: Postgres in the server (`assistant.keys`), memory in tests and
 * the local entry.
 */
export class KeyRows extends Context.Service<
  KeyRows,
  {
    /** Keeps a key under its generation; false when the workspace has that generation for the provider already. */
    readonly insert: (row: KeyRow) => Effect.Effect<boolean>;
    /** The newest generation of the provider in the workspace, its key discarded or not. */
    readonly latest: (
      workspaceId: WorkspaceId,
      provider: ProviderId,
    ) => Effect.Effect<Option.Option<number>>;
    /** One generation of the provider's keys in the workspace; none once discarded. */
    readonly get: (
      workspaceId: WorkspaceId,
      provider: ProviderId,
      generation: number,
    ) => Effect.Effect<Option.Option<KeyRow>>;
    /**
     * Deletes the keys of the provider in the workspace up to generation
     * `upTo`, every one when null, and keeps each generation's number, so
     * that no later key is given one a late discard would reach.
     */
    readonly discard: (
      workspaceId: WorkspaceId,
      provider: ProviderId,
      upTo: number | null,
    ) => Effect.Effect<void>;
    /** Deletes every key of the provider in the workspace, and its numbers: the workspace is gone. */
    readonly remove: (workspaceId: WorkspaceId, provider: ProviderId) => Effect.Effect<void>;
  }
>()("Peal/Assistant/KeyRows") {}

/** Whether a row still holds its key: a discarded one keeps its generation only. */
export const holdsKey = (row: KeyRow): boolean => row.sealed !== "";

/** The rows in memory, fresh each time the Layer is built. */
export const MemoryKeyRows = Layer.sync(KeyRows, () => {
  const rows = new Map<string, Array<KeyRow>>();
  const keyOf = (workspaceId: string, provider: string) => `${workspaceId}\u0000${provider}`;
  const of = (workspaceId: string, provider: string) =>
    rows.get(keyOf(workspaceId, provider)) ?? [];
  return {
    insert: (row) =>
      Effect.sync(() => {
        const kept = of(row.workspaceId, row.provider);
        if (kept.some((one) => one.generation === row.generation)) return false;
        rows.set(
          keyOf(row.workspaceId, row.provider),
          [...kept, row].sort((a, b) => a.generation - b.generation),
        );
        return true;
      }),
    latest: (workspaceId, provider) =>
      Effect.sync(() => Option.fromUndefinedOr(of(workspaceId, provider).at(-1)?.generation)),
    get: (workspaceId, provider, generation) =>
      Effect.sync(() =>
        Option.fromUndefinedOr(
          of(workspaceId, provider).find((row) => row.generation === generation && holdsKey(row)),
        ),
      ),
    discard: (workspaceId, provider, upTo) =>
      Effect.sync(() => {
        const kept = of(workspaceId, provider);
        if (kept.length === 0) return;
        rows.set(
          keyOf(workspaceId, provider),
          kept.map((row) =>
            upTo === null || row.generation <= upTo ? { ...row, sealed: "", keyId: "" } : row,
          ),
        );
      }),
    remove: (workspaceId, provider) =>
      Effect.sync(() => void rows.delete(keyOf(workspaceId, provider))),
  };
});

/** What a key is sealed for: a key copied to another workspace, provider or address opens as none. */
const bindingOf = (workspaceId: WorkspaceId, provider: ProviderId, address: string) =>
  `assistant:provider:${workspaceId}:${provider}:${address}`;

/**
 * The workspaces' provider keys, sealed with the server's keyring (the
 * social accounts' {@link TokenCipher}, `PEAL_TOKEN_KEYS`, used as it is)
 * for the workspace, the provider and the whole address, each under the
 * next generation. The server seals a key before it sends
 * `ConnectProvider` with that generation; the adapters open it for one
 * call and keep it no longer. A key never reaches an event, a log or a span.
 *
 * Not done: deleting a key whose `ConnectProvider` was refused or never
 * sent (the model's documentation asks for a sweep of unrecorded keys
 * older than a quarter of an hour); such a key is never opened, since no
 * connection names its generation.
 */
export class ProviderKeys extends Context.Service<
  ProviderKeys,
  {
    readonly seal: (
      workspaceId: WorkspaceId,
      provider: ProviderId,
      address: string,
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<number>;
    /** The key of that generation, opened for `address`; none when it is gone or sealed for another address. */
    readonly open: (
      workspaceId: WorkspaceId,
      provider: ProviderId,
      address: string,
      generation: number,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>>;
    /** Deletes the provider's keys up to generation `upTo`, every one when null; never a newer one. */
    readonly discard: (
      workspaceId: WorkspaceId,
      provider: ProviderId,
      upTo: number | null,
    ) => Effect.Effect<void>;
  }
>()("Peal/Assistant/ProviderKeys") {}

export const ProviderKeysLive = Layer.effect(
  ProviderKeys,
  Effect.gen(function* () {
    const rows = yield* KeyRows;
    const cipher = yield* TokenCipher;

    const seal = (
      workspaceId: WorkspaceId,
      provider: ProviderId,
      address: string,
      key: Redacted.Redacted<string>,
    ): Effect.Effect<number> =>
      Effect.gen(function* () {
        const latest = yield* rows.latest(workspaceId, provider);
        const generation = Option.match(latest, {
          onNone: () => 1,
          onSome: (newest) => newest + 1,
        });
        const sealed = yield* cipher.seal(
          Redacted.value(key),
          bindingOf(workspaceId, provider, address),
        );
        const inserted = yield* rows.insert({
          workspaceId,
          provider,
          generation,
          sealed,
          keyId: cipher.keyId,
          savedAt: yield* DateTime.nowAsDate,
        });

        // Another key took this generation meanwhile: take the next one.
        return inserted ? generation : yield* seal(workspaceId, provider, address, key);
      });
    return ProviderKeys.of({
      seal,
      open: (workspaceId, provider, address, generation) =>
        Effect.gen(function* () {
          const row = yield* rows.get(workspaceId, provider, generation);
          if (Option.isNone(row)) return Option.none();
          const plain = yield* cipher
            .open(row.value.sealed, bindingOf(workspaceId, provider, address))
            .pipe(Effect.option);

          return Option.map(plain, Redacted.make);
        }),
      discard: (workspaceId, provider, upTo) => rows.discard(workspaceId, provider, upTo),
    });
  }),
);

/**
 * The assistant's `Keys` external system: the keys of a provider the
 * workspace removed, deleted up to the one it removed, so a key sealed
 * since for a new connection stays.
 */
export const KeysLive = Keys.toLayer(
  Effect.gen(function* () {
    const keys = yield* ProviderKeys;

    return {
      discard: ({ workspaceId, provider, upTo }) =>
        keys.discard(workspaceId, provider, upTo).pipe(Effect.as({})),
    };
  }),
);
