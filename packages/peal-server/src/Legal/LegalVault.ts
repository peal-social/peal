import * as Domain from "@alchemy.run/domain";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import { migrate } from "../Migrations.ts";
import { DrizzleLegalKeyStore } from "./DrizzleStores.ts";

/**
 * The legal model's own Vault, which seals what a hold keeps under the
 * hold's own subjects (`legal-hold.<userId>.identity` and `.account`). It
 * travels with the stores under a name of its own, never as `Domain.Vault`:
 * a model's Layer seals with whatever `Domain.Vault` it finds, so only the
 * legal model's host turns this one into its `Domain.Vault`. Its keys live
 * apart from every other model's, so a person's erasure, which shreds keys
 * elsewhere, never reaches them: only the hold's terms shred these.
 */
export class LegalVault extends Context.Service<LegalVault, Domain.Vault["Service"]>()("Peal/Legal/Vault") {}

/** What the hold's keys are wrapped under; without it they are stored as they are, which a deployed server must not do. */
const rootKeyWrap = Layer.unwrap(
  Effect.gen(function* () {
    const root = yield* Config.option(Config.Redacted("PEAL_LEGAL_ROOT_KEY"));
    if (Option.isSome(root)) return Domain.RootKeyWrap(root.value);
    yield* Effect.logWarning("PEAL_LEGAL_ROOT_KEY is not set: the legal model's keys are stored unwrapped");
    return Domain.NoKeyWrap;
  }),
).pipe(Layer.orDie);

const asLegalVault = Layer.effect(
  LegalVault,
  Effect.gen(function* () {
    return yield* Domain.Vault;
  }),
);

/** The legal model's Vault in memory: its keys go with the process. For tests and the local entry. */
export const MemoryLegalVault: Layer.Layer<LegalVault> = Layer.suspend(() =>
  asLegalVault.pipe(
    Layer.provide(Domain.VaultLive),
    Layer.provide(Layer.merge(Domain.MemoryKeyStore, Domain.NoKeyWrap)),
  ),
);

/**
 * The legal model's Vault on Postgres: one key per subject in `legal.keys`
 * (`DrizzleLegalKeyStore`), each wrapped under `PEAL_LEGAL_ROOT_KEY`, 32
 * random bytes as text. The table's backups must expire, as the root key
 * narrows what a restore brings back to the life of that key.
 */
export const DrizzleLegalVault = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  asLegalVault.pipe(
    Layer.provide(Domain.VaultLive),
    Layer.provide(Layer.merge(DrizzleLegalKeyStore(url), rootKeyWrap)),
    // The keys' table is in the migration chain: applied before the first key is read.
    Layer.provide(Layer.effectDiscard(migrate(url).pipe(Effect.orDie))),
  );

/** The legal host's `Domain.Vault`: its own, from the stores. */
export const VaultFromLegal = Layer.effect(
  Domain.Vault,
  Effect.gen(function* () {
    return yield* LegalVault;
  }),
);
