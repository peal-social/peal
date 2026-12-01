import { Option, Schema } from "effect";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import type { PlatformName as Platform } from "peal-domain-publishing/Rules/PlatformName";
import { nameOf } from "peal-domain-publishing/Saved/Name.id";
import {
  maxSignatureNameLength,
  SignatureText,
} from "peal-domain-publishing/Signature/CreateSignature.command";

// A signature as its pages read it and its form holds it, and what the
// form would save. A signature for one channel is the model's signature
// for one social account.

/** Where a signature is meant for, as the pages name it. */
export type SignatureScope =
  | { readonly _tag: "workspace" }
  | { readonly _tag: "platform"; readonly platform: Platform }
  | { readonly _tag: "channel"; readonly channelId: string };

/** A signature of the workspace. */
export interface Signature {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly scope: SignatureScope;
  /** Whether it is its scope's default. */
  readonly isDefault: boolean;
}

/** What a signature's form saves. */
export interface SignatureDetails {
  readonly name: string;
  readonly text: string;
  readonly scope: SignatureScope;
  readonly isDefault: boolean;
}

export const ScopeKindSchema = Schema.Literals([
  "workspace",
  "platform",
  "channel",
]);

export type ScopeKind = typeof ScopeKindSchema.Type;

const decodePlatform = Schema.decodeUnknownOption(PlatformName);

/** The platform a select named, if it named one. */
export const platformOf = (value: string | null): Option.Option<Platform> =>
  decodePlatform(value);

/**
 * The form's fields. The platform and the channel are kept while another
 * kind of scope is chosen, so going back finds them.
 */
export interface SignatureDraft {
  /** The channel of a channel's signature; empty until one is chosen. */
  readonly channelId: string;
  readonly isDefault: boolean;
  readonly name: string;
  /** The platform of a platform's signature; none until one is chosen. */
  readonly platform: Platform | undefined;
  readonly scope: ScopeKind;
  readonly text: string;
}

export const emptySignatureDraft: SignatureDraft = {
  channelId: "",
  isDefault: false,
  name: "",
  platform: undefined,
  scope: "workspace",
  text: "",
};

/** The form of a signature the workspace keeps. */
export const signatureDraftOf = (signature: Signature): SignatureDraft => ({
  channelId:
    signature.scope._tag === "channel" ? signature.scope.channelId : "",
  isDefault: signature.isDefault,
  name: signature.name,
  platform:
    signature.scope._tag === "platform" ? signature.scope.platform : undefined,
  scope: signature.scope._tag,
  text: signature.text,
});

const scopeOf = ({
  channelId,
  platform,
  scope,
}: SignatureDraft): Option.Option<SignatureScope> => {
  if (scope === "workspace") {
    return Option.some({ _tag: "workspace" });
  }

  if (scope === "platform") {
    return Option.fromUndefinedOr(platform).pipe(
      Option.map((chosen): SignatureScope => ({
        _tag: "platform",
        platform: chosen,
      }))
    );
  }

  return channelId === ""
    ? Option.none()
    : Option.some({ _tag: "channel", channelId });
};

const isName = Schema.is(nameOf(maxSignatureNameLength));

const isText = Schema.is(SignatureText);

/**
 * What the form would save, if the model would take it: a name, a text
 * within the limit, and a scope that names its platform or its channel.
 */
export const signatureDetailsOf = (
  draft: SignatureDraft
): Option.Option<SignatureDetails> => {
  const name = draft.name.trim();
  const text = draft.text.trim();

  return isName(name) && isText(text)
    ? scopeOf(draft).pipe(
        Option.map((scope) => ({
          isDefault: draft.isDefault,
          name,
          scope,
          text,
        }))
      )
    : Option.none();
};

/** The signatures new posts take when they ask for the defaults. */
export const defaultSignatures = (
  signatures: readonly Signature[]
): readonly Signature[] => signatures.filter(({ isDefault }) => isDefault);
