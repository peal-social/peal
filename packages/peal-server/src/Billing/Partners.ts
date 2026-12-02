import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Whose customer a workspace is, as `payerOf` bills it: the partner's
 * home workspace it was made for, or null.
 */
export class Partners extends Context.Service<
  Partners,
  { readonly partnerOf: (workspaceId: WorkspaceId) => Effect.Effect<WorkspaceId | null> }
>()("Peal/Billing/Partners") {}

/** Read from access's `CustomerOf`, in process. */
export const PartnersLive = Layer.effect(
  Partners,
  Effect.gen(function* () {
    const context = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();
    return {
      partnerOf: (workspaceId: WorkspaceId) =>
        AccessInternalApi.Client.pipe(
          Effect.flatMap((access) => access.CustomerOf.get(workspaceId)),
          Effect.map((customership) => customership?.partnerId ?? null),
          Effect.orDie,
          Effect.provide(context),
        ),
    };
  }),
);

/** No workspace is a partner's customer: billing hosted alone, in its tests. */
export const NoPartners = Layer.succeed(Partners, { partnerOf: () => Effect.succeed(null) });
