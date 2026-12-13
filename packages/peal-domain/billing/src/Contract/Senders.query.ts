import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { Identity, SealedIdentity } from "./Sender.ts";

/**
 * What the senders of form requests wrote, opened, by request: what staff
 * need to find the contract a request is about and write to its sender.
 * Null for a request from a member's session, one not received, or one
 * whose sender was forgotten. Staff only; at most 200 at once.
 */
export class Senders extends Domain.Query(
  "Senders",
  {
    input: { requestIds: Schema.Array(ContractRequestId).check(Schema.isMaxLength(200)) },
    success: Schema.Record(Schema.String, Schema.NullOr(Identity)),
    middleware: [Session],
    rejects: [StaffOnly],
  },
  {
    description:
      "What the senders of form requests to cancel or withdraw wrote (name, email address, the contract they named), by request id; null once forgotten. Staff only, 200 at most.",
  },
) {}

export const SendersLive = Senders.toLayer(
  Effect.gen(function* () {
    const requests = yield* ContractRequest;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ requestIds }) {
      yield* staffOnly();
      const opened = yield* Effect.forEach(
        requestIds,
        (requestId) =>
          Effect.gen(function* () {
            const { sender } = yield* requests.get(ContractRequest.ref(requestId));
            const identity =
              sender === null
                ? Option.none()
                : yield* vault.open(SealedIdentity, sender.identity).pipe(Effect.orDie);

            return [requestId, Option.getOrNull(identity)] as const;
          }),
        { concurrency: 1 },
      );

      return Object.fromEntries(opened);
    });
  }),
);
