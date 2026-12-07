import * as Layer from "effect/Layer";
import { Legal, LegalHandlers } from "peal-domain-legal/Legal.model";
import type { Auth } from "../Auth/Auth.ts";
import { VaultFromLegal } from "./LegalVault.ts";
import { OfficerLive } from "./OfficerLive.ts";

/** The legal model, with its handlers. */
const legalModel = Legal.layer(LegalHandlers);

/**
 * The legal model, hosted: over `session` (the `Session` middleware and
 * Better Auth's `Auth`, which the `Officer` middleware reads the staff's
 * roles from) and `shared` (the platform and the stores, the legal ones
 * among them: `LegalStores`). Its own Vault, the `LegalVault` from the
 * stores, is given to this model alone. None of its commands is audited,
 * so it needs no `Audited`; the journal writer, which is, uses this host's
 * internal client, so the host must not depend on it.
 */
export const hostLegal = <S, ES, RS, H, EH, RH>(
  session: Layer.Layer<S | Auth, ES, RS>,
  shared: Layer.Layer<H, EH, RH>,
) =>
  Layer.mergeAll(session, OfficerLive.pipe(Layer.provide(session))).pipe(
    Layer.provideMerge(legalModel),
    Layer.provide(VaultFromLegal),
    Layer.provide(shared),
  );
