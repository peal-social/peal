import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { updatePosts } from "../Permissions.ts";
import { nameKeyOf } from "../Saved/Name.id.ts";
import type { SavedState } from "../Saved/Saved.aggregate.ts";
import { SignatureChanged } from "./ChangeSignature.command.ts";
import { Scope, SignatureCreated } from "./CreateSignature.command.ts";
import { RemoveSignature, SignatureRemoved } from "./RemoveSignature.command.ts";
import { SignatureId } from "./Signature.id.ts";
import { SignatureNotFound } from "./SignatureNotFound.rejection.ts";

export const SignatureState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Kept", {
    workspaceId: WorkspaceId,
    name: Schema.String,
    text: Schema.String,
    scope: Scope,
  }),
  Schema.TaggedStruct("Removed", { workspaceId: WorkspaceId }),
]);
export type SignatureState = typeof SignatureState.Type;
export type KeptSignature = Extract<SignatureState, { readonly _tag: "Kept" }>;

// Folding a signature's events. The aggregate and its view share these.
export const signatureFold = {
  SignatureCreated: (_: SignatureState, e: SignatureCreated): SignatureState => ({
    _tag: "Kept",
    workspaceId: e.workspaceId,
    name: e.name,
    text: e.text,
    scope: e.scope,
  }),
  SignatureChanged: (s: SignatureState, e: SignatureChanged): SignatureState =>
    s._tag === "Kept" ? { ...s, name: e.name, text: e.text, scope: e.scope } : s,
  SignatureRemoved: (s: SignatureState, _: SignatureRemoved): SignatureState =>
    s._tag === "Kept" ? { _tag: "Removed", workspaceId: s.workspaceId } : s,
};

/** The signature, if the workspace has it. */
export const signatureIn = (
  s: SignatureState,
  workspaceId: WorkspaceId,
): KeptSignature | undefined =>
  s._tag === "Kept" && s.workspaceId === workspaceId ? s : undefined;

/** The signature's name, as a decision's reply says it. */
export const nameOfSignature = (
  signature: SignatureState | ReadonlyArray<SignatureState>,
): string => {
  const s = "_tag" in signature ? signature : signature[0];
  return s?._tag === "Kept" ? s.name : "";
};

/** The default signature of a scope, if it has one. */
export const defaultOf = (saved: SavedState, scope: string): string | undefined =>
  saved.defaultSignatures.find((each) => each.scope === scope)?.signatureId;

/**
 * A block of text a workspace keeps to end its posts with: a sign-off, a
 * disclosure, a set of hashtags, for every social account, one platform's or one
 * social account. Written by members for the platforms' public.
 */
export class Signature extends Domain.Aggregate(
  "Signature",
  {
    id: SignatureId,
    state: SignatureState,
    initial: { _tag: "Absent" },
    events: [SignatureCreated, SignatureChanged],
    commands: [RemoveSignature],
    keyOf: (command) => command.signatureId,
    decide: {
      RemoveSignature: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Kept")
          return yield* SignatureNotFound.make({ signatureId: cmd.signatureId });
        yield* memberWith(updatePosts, s.workspaceId);

        return [
          SignatureRemoved.make({ freedName: nameKeyOf(s.workspaceId, "signature", s.name) }),
        ];
      }),
    },
    evolve: {
      SignatureCreated: (s, e) => signatureFold.SignatureCreated(s, e),
      SignatureChanged: (s, e) => signatureFold.SignatureChanged(s, e),
      SignatureRemoved: (s, e) => signatureFold.SignatureRemoved(s, e),
    },
  },
  { description: "A workspace's signature: text to end posts with, for a scope." },
) {}
