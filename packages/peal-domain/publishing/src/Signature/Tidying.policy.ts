import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { FreeName, Name } from "../Saved/Name.aggregate.ts";
import { Saved, Unshelve } from "../Saved/Saved.aggregate.ts";
import { SignatureChanged } from "./ChangeSignature.command.ts";
import { SignatureRemoved } from "./RemoveSignature.command.ts";
import { Signature } from "./Signature.aggregate.ts";

/**
 * Whenever a signature is renamed or removed, let its former name go;
 * whenever it is removed, stop counting it, which also ends its being a
 * default. Both are safe to run twice.
 */
export class SignatureTidying extends Domain.Policy(
  "SignatureTidying",
  { from: Signature, on: [SignatureChanged, SignatureRemoved] },
  {
    description:
      "Lets a renamed or removed signature's name go, and stops counting a removed signature.",
  },
) {}

export const SignatureTidyingLive = SignatureTidying.toLayer(
  Effect.gen(function* () {
    const names = yield* Name;
    const saved = yield* Saved;
    const signatures = yield* Signature;

    return Effect.fn(function* ({ source, event }) {
      if (event.freedName !== null)
        yield* names.send(FreeName.make({ nameKey: event.freedName, itemId: source.id }));
      if (event._tag !== "SignatureRemoved") return;
      const signature = yield* signatures.get(source);
      if (signature._tag !== "Removed") return;
      yield* saved.send(
        Unshelve.make({ workspaceId: signature.workspaceId, kind: "signature", itemId: source.id }),
      );
    });
  }),
);
