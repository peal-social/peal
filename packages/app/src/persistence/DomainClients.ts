import * as DomainEffectUI from "@alchemy.run/domain/EffectUI";
import { PealApi } from "@peal/domain";

/**
 * Unified `@alchemy.run/domain/EffectUI` client bindings derived directly from `PealApi`.
 * Commands automatically generate idempotent `commandId` values and invalidate matching views.
 */
export const pealDomainUi = DomainEffectUI.make(PealApi, { staleTime: "30 seconds" });
