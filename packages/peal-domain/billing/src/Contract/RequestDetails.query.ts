import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { Money, Refusal, RequestKind } from "./Request.ts";
import { RequestPhase } from "./RequestState.ts";
import { RequestEmail, SealedIdentity } from "./Sender.ts";

/**
 * One request, as the server's routes for the form read it: what it asks,
 * when it came, where it stands and what became of it, and the address its
 * sender gave, which the link it emailed was sent to (null once forgotten). Null for an id no
 * request was received under. Internal: only the in-process InternalApi
 * serves it, to the routes that checked the link first.
 */
export class RequestDetails extends Domain.Query(
  "RequestDetails",
  {
    input: { requestId: ContractRequestId },
    success: Schema.NullOr(
      Schema.Struct({
        kind: RequestKind,
        phase: RequestPhase,
        receivedAt: Schema.DateTimeUtc,
        desiredAt: Schema.NullOr(Schema.DateTimeUtc),
        until: Schema.NullOr(Schema.DateTimeUtc),
        email: Schema.NullOr(RequestEmail),
        customerId: Schema.NullOr(WorkspaceId),
        effectiveAt: Schema.NullOr(Schema.DateTimeUtc),
        refunded: Schema.NullOr(Money),
        refusal: Schema.NullOr(Refusal),
      }),
    ),
  },
  {
    description:
      "One request to cancel or withdraw: what it asks, when it came, where it stands and what became of it.",
  },
) {}

export const RequestDetailsLive = RequestDetails.toLayer(
  Effect.gen(function* () {
    const requests = yield* ContractRequest;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ requestId }) {
      const s = yield* requests.get(ContractRequest.ref(requestId));
      if (s.kind === null || s.receivedAt === null) return null;
      const identity =
        s.sender === null
          ? Option.none()
          : yield* vault.open(SealedIdentity, s.sender.identity).pipe(Effect.orDie);

      return {
        kind: s.kind,
        phase: s.phase,
        receivedAt: s.receivedAt,
        desiredAt: s.desiredAt,
        until: s.until,
        email: identity.pipe(
          Option.map(({ email }) => email),
          Option.getOrNull,
        ),
        customerId: s.customerId,
        effectiveAt: s.effectiveAt,
        refunded: s.refunded,
        refusal: s.refusal,
      };
    });
  }),
);
