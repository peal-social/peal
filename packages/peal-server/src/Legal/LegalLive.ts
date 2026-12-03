import * as Layer from "effect/Layer";
import { InternalApi } from "peal-domain-legal/InternalApi.api";
import { Legal, LegalHandlers } from "peal-domain-legal/Legal.model";
import { MemberApi } from "peal-domain-legal/MemberApi.api";
import { StaffApi } from "peal-domain-legal/StaffApi.api";
import type { Grants } from "peal-domain-shared/Grants";
import type { Auth } from "../Auth/Auth.ts";
import { VaultFromLegal } from "./LegalVault.ts";
import { OfficerLive } from "./OfficerLive.ts";

/** The legal model, with its handlers. */
export const legalModel = Legal.layer(LegalHandlers);

/**
 * The legal model's Apis: `legal` (a person's own connections, served with
 * the member Apis), `legal-staff` (authorities' requests, served with the
 * staff routes) and `legal-internal` (in process only: the access model's
 * closure sends `PlaceHold`, the journal writer `OpenJournalDay`).
 */
export const legalApis = { member: MemberApi, staff: StaffApi, internal: InternalApi } as const;

/**
 * The permissions the legal model checks: none. A person reads their own
 * connections signed in, whatever their role; an authority's request is
 * answered by staff holding the legal role (the `Officer` middleware),
 * which is Better Auth's role, not a workspace's.
 */
export const grants: Grants = {};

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
