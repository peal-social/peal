import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CurrentReturnOrigins } from "peal-domain-social-accounts/ConnectLink/ReturnOrigins.context";
import { ReturnOrigins } from "peal-domain-social-accounts/ConnectLink/ReturnOrigins.middleware";

const Named = Schema.Struct({ input: Schema.Struct({ workspaceId: WorkspaceId }) });
const workspaceOf = Schema.decodeUnknownOption(Named);

/**
 * The social accounts model's `ReturnOrigins` middleware: where a connect
 * link made in a workspace may send its holder back, as the access model's
 * partner accounts say. A partner's key acting in a workspace it owns gets
 * the partner's origins; the partner's own people get them in its home
 * workspace. Anyone else gets none, so their links take no `returnUrl`.
 */
export const SocialAccountsReturnOriginsLive = Layer.effect(
  ReturnOrigins,
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;

    const originsOf = (partnerId: string) =>
      access.Tenancy({ partnerId: WorkspaceId.make(partnerId) }).pipe(
        Effect.map((tenant) => (tenant._tag === "Open" ? tenant.returnOrigins : [])),
        Effect.orDie,
      );
    return (effect, { payload }) =>
      Effect.gen(function* () {
        const named = workspaceOf(payload);
        if (Option.isNone(named))
          return yield* Effect.provideService(effect, CurrentReturnOrigins, []);
        const actor = yield* CurrentActor;
        const partnerKey =
          actor._tag === "Member" && actor.via?._tag === "PartnerKey"
            ? actor.via.partnerId
            : undefined;
        const origins = [
          ...(yield* originsOf(named.value.input.workspaceId)),
          ...(partnerKey === undefined ? [] : yield* originsOf(partnerKey)),
        ];
        return yield* Effect.provideService(effect, CurrentReturnOrigins, [...new Set(origins)]);
      });
  }),
);
