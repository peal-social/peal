import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { updatePosts } from "../Permissions.ts";
import { isFreeFor, Name, NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import { DefaultSignatureChosen, Saved } from "../Saved/Saved.aggregate.ts";
import { ChangeSignature, SignatureChanged } from "./ChangeSignature.command.ts";
import { scopeKeyOf } from "./CreateSignature.command.ts";
import { defaultOf, nameOfSignature, Signature, signatureIn } from "./Signature.aggregate.ts";
import { SignatureNotFound } from "./SignatureNotFound.rejection.ts";

/**
 * Change a signature as one decision across the signature, its new name and
 * the workspace's saved things: a signature that moves to another scope, or
 * stops being a default, gives its former scope's default up; one made the
 * default takes it from the signature before.
 */
export class ChangingSignature extends Domain.Decision(ChangeSignature, {
  reads: { signature: Signature, name: Name, saved: Saved },
  keyOf: (cmd) => ({
    signature: cmd.signatureId,
    name: nameKeyOf(cmd.workspaceId, "signature", cmd.name),
    saved: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ signature, name, saved }, cmd) {
    const kept = signatureIn(signature.state, cmd.workspaceId);
    if (kept === undefined) return yield* SignatureNotFound.make({ signatureId: cmd.signatureId });
    yield* memberWith(updatePosts, cmd.workspaceId);
    if (!isFreeFor(name.state, cmd.signatureId)) return yield* NameInUse.make({ name: cmd.name });

    const before = nameKeyOf(cmd.workspaceId, "signature", kept.name);
    const after = nameKeyOf(cmd.workspaceId, "signature", cmd.name);
    const oldScope = scopeKeyOf(kept.scope);
    const newScope = scopeKeyOf(cmd.scope);
    const wasDefault = defaultOf(saved.state, oldScope) === cmd.signatureId;
    const givesUp = wasDefault && (oldScope !== newScope || !cmd.isDefault);
    // Made the default, or kept as the default under another text: new posts sign with the text it has now.
    const takes =
      cmd.isDefault &&
      (defaultOf(saved.state, newScope) !== cmd.signatureId ||
        saved.state.defaultSignatures.find(
          (each: { readonly scope: string }) => each.scope === newScope,
        )?.text !== cmd.text);
    return [
      signature.record(
        SignatureChanged.make({
          name: cmd.name,
          text: cmd.text,
          scope: cmd.scope,
          freedName: before === after ? null : before,
        }),
      ),
      ...(name.state._tag === "Free"
        ? [name.record(NameTaken.make({ itemId: cmd.signatureId }))]
        : []),
      ...(givesUp
        ? [saved.record(DefaultSignatureChosen.make({ scope: oldScope, signatureId: null }))]
        : []),
      ...(takes
        ? [
            saved.record(
              DefaultSignatureChosen.make({
                scope: newScope,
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
