import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PlatformName } from "../Rules/PlatformName.ts";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { nameOf } from "../Saved/Name.id.ts";
import { DefaultSignatureChosen, LimitReached, Shelved } from "../Saved/Saved.aggregate.ts";
import { SignatureId } from "./Signature.id.ts";

// The old server's limits (`domain/signature.ts` on main).

/** The longest name a signature has. */
export const maxSignatureNameLength = 60;

/** The longest text a signature adds to a post. */
export const maxSignatureLength = 2000;

/** What a signature adds to a post: plain text, without spaces around it. */
export const SignatureText = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxSignatureLength),
  Schema.makeFilter((text: string) => text === text.trim() && !text.includes("\u0000"), {
    expected: "text without spaces around it or NUL characters",
  }),
);

/** Where a signature is meant for: every social account of the workspace, those of one platform, or one social account. */
export const Scope = Schema.Union([
  Schema.TaggedStruct("workspace", {}),
  Schema.TaggedStruct("platform", { platform: PlatformName }),
  Schema.TaggedStruct("socialAccount", { socialAccountId: SocialAccountId }),
]);
export type Scope = typeof Scope.Type;

/** What a scope is compared by: a scope has one default signature at most. */
export const scopeKeyOf = (scope: Scope): string => {
  if (scope._tag === "platform") return `platform:${scope.platform}`;
  if (scope._tag === "socialAccount") return `social-account:${scope.socialAccountId}`;
  return "workspace";
};

/** What a member writes of a signature. */
export const SignatureDetails = {
  name: nameOf(maxSignatureNameLength),
  text: SignatureText,
  scope: Scope,
};

/** Another signature already has this id. */
export class SignatureExists extends Domain.Rejection(
  "SignatureExists",
  { signatureId: SignatureId },
  { httpApiStatus: 409, description: "A signature already has this id." },
) {}

/** A member saved a signature: a block of text to end posts with (a sign-off, a disclosure, hashtags). */
export class SignatureCreated extends Domain.Event("SignatureCreated", {
  workspaceId: WorkspaceId,
  ...SignatureDetails,
}) {}

/**
 * Save a signature, under a name no other signature of the workspace has.
 * `isDefault` makes it its scope's default, in place of any other: the one
 * new posts that ask for defaults end with.
 */
export class CreateSignature extends Domain.Command(
  "CreateSignature",
  {
    middleware: [Session, Audited],
    input: {
      signatureId: SignatureId,
      workspaceId: WorkspaceId,
      isDefault: Schema.Boolean,
      ...SignatureDetails,
    },
    events: [SignatureCreated, NameTaken, Shelved, DefaultSignatureChosen],
    rejects: [MissingPermission, NameInUse, LimitReached, SignatureExists],
    reply: { name: Schema.String },
  },
  {
    description:
      "Saves a signature: text to end posts with, for the whole workspace, one platform or one social account. `isDefault` makes it its scope's default, in place of another. Its name is the workspace's only signature of that name, whatever its case; a workspace keeps 50. Needs post:update.",
  },
) {}
