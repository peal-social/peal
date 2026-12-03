import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Signature, signatureFold, SignatureState } from "./Signature.aggregate.ts";
import { SignatureNotFound } from "./SignatureNotFound.rejection.ts";

/**
 * A signature as its workspace's members read it: its name, text and
 * scope. Which signature is each scope's default is on the workspace's
 * saved things.
 */
export class SignatureCard extends Domain.View(
  "SignatureCard",
  {
    from: [Signature],
    key: Signature,
    middleware: [Session],
    rejects: [MissingPermission, SignatureNotFound],
    state: SignatureState,
    initial: { _tag: "Absent" },
    evolve: {
      SignatureCreated: (s, e) => signatureFold.SignatureCreated(s, e),
      SignatureChanged: (s, e) => signatureFold.SignatureChanged(s, e),
      SignatureRemoved: (s, e) => signatureFold.SignatureRemoved(s, e),
    },
  },
  {
    description:
      "A signature: its name, its text and the social accounts it is meant for. Needs post:read.",
  },
) {}

/** A member of the signature's workspace with post:read; one removed or never saved is not found. */
export const SignatureCardLive = SignatureCard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept") {
        return yield* SignatureNotFound.make({ signatureId: request.key.id });
      }
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
