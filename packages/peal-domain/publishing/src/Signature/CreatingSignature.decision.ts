import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import {
  DefaultSignatureChosen,
  hasRoom,
  LimitReached,
  limits,
  Saved,
  Shelved,
} from "../Saved/Saved.aggregate.ts";
import {
  CreateSignature,
  scopeKeyOf,
  SignatureCreated,
  SignatureExists,
} from "./CreateSignature.command.ts";
import { nameOfSignature, Signature } from "./Signature.aggregate.ts";

/**
 * Save a signature as one decision across the signature, its name and the
 * workspace's saved things: a name no other signature has, room under the
 * limit, and, as its scope's default, in place of the one before.
 */
export class CreatingSignature extends Domain.Decision(CreateSignature, {
  reads: { signature: Signature, name: Name, saved: Saved },
  keyOf: (cmd) => ({
    signature: cmd.signatureId,
    name: nameKeyOf(cmd.workspaceId, "signature", cmd.name),
    saved: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ signature, name, saved }, cmd) {
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (signature.state._tag !== "Absent")
      return yield* SignatureExists.make({ signatureId: cmd.signatureId });
    if (!isFreeFor(name.state, cmd.signatureId)) return yield* NameInUse.make({ name: cmd.name });
    if (!hasRoom(saved.state, "signature", cmd.signatureId)) {
      return yield* LimitReached.make({ kind: "signature", maximum: limits.signature });
    }

    return [
      signature.record(
        SignatureCreated.make({
          workspaceId: cmd.workspaceId,
          name: cmd.name,
          text: cmd.text,
          scope: cmd.scope,
        }),
      ),
      name.record(NameTaken.make({ itemId: cmd.signatureId })),
      saved.record(Shelved.make({ kind: "signature", itemId: cmd.signatureId })),
      ...(cmd.isDefault
        ? [
            saved.record(
              DefaultSignatureChosen.make({
                scope: scopeKeyOf(cmd.scope),
                signatureId: cmd.signatureId,
                text: cmd.text,
              }),
            ),
          ]
        : []),
    ];
  }),
  reply: ({ signature }) => ({ name: nameOfSignature(signature) }),
}) {}
