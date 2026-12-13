import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ContractRequest } from "./ContractRequest.aggregate.ts";
import { ForgetSender, SenderForgotten, unmatchedRetentionYears } from "./ForgetSender.command.ts";
import { SenderReleased } from "./ReleaseSender.command.ts";
import { RequestReceived } from "./RequestReceived.event.ts";
import { senderSubject } from "./Sender.ts";

/**
 * Whenever a request comes from the form, arm the end of its sender's
 * retention, `unmatchedRetentionYears` after its receipt; whenever the
 * contract a form's request was tied to goes, arm it again,
 * `unmatchedRetentionYears` after that; whenever a sender is forgotten,
 * shred the request's key, so what they wrote opens nowhere again, its
 * copies in views and backups included.
 */
export class SenderRetention extends Domain.Policy(
  "SenderRetention",
  { from: ContractRequest, on: [RequestReceived, SenderReleased, SenderForgotten] },
  {
    description:
      "Forgets what a form's sender wrote at the end of its retention, by shredding the request's key.",
  },
) {}

export const SenderRetentionLive = SenderRetention.toLayer(
  Effect.gen(function* () {
    const requests = yield* ContractRequest;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "SenderForgotten") {
        yield* vault.shred(senderSubject(source.id)).pipe(Effect.orDie);
        return;
      }
      if (event._tag === "SenderReleased") {
        yield* requests.schedule(ForgetSender.make({ requestId: source.id }), {
          at: DateTime.add(event.releasedAt, { years: unmatchedRetentionYears }),
          commandId: `forget-released:${source.id}`,
        });
        return;
      }
      if (event.channel !== "form") return;
      yield* requests.schedule(ForgetSender.make({ requestId: source.id }), {
        at: DateTime.add(event.receivedAt, { years: unmatchedRetentionYears }),
        commandId: `forget:${source.id}`,
      });
    });
  }),
);
