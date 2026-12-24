import type { GenericEndpointContext } from "better-auth";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * How large a SAML response may be. Better Auth reads it on the thread that serves every other
 * request, in steps that search the whole message again for each signature reference and for each
 * element of the same name, and most of them run before the signature is checked. A few times more
 * content therefore takes hundreds of times longer, and anyone can post a response.
 */
const MAX_ENCODED_LENGTH = 64 * 1024;
/** Tags, comments and the like, counting an opening and a closing tag as two. */
const MAX_MARKUP = 2000;
const MAX_SAME_NAME = 20;
const MAX_BY_NAME: ReadonlyMap<string, number> = new Map([
  // Identity providers list every group a person is in.
  ["Attribute", 100],
  ["AttributeValue", 500],
  // The response and its assertion can each be signed. SAML core 5.4 allows a signature one
  // reference, with two transforms.
  ["Signature", 2],
  ["Reference", 2],
  ["Transform", 4],
]);

const MARKUP_PATTERN = /<(?:[^\s<>/:]*:)?(?<name>\w*)/gu;

const isWithinSamlLimits = (encodedResponse: string): boolean => {
  if (encodedResponse.length > MAX_ENCODED_LENGTH) {
    return false;
  }

  const xml = Buffer.from(encodedResponse, "base64").toString();
  const seen = new Map<string, number>();
  let markup = 0;
  for (const { groups } of xml.matchAll(MARKUP_PATTERN)) {
    markup += 1;
    // Closing tags have no name here.
    const name = groups?.["name"] ?? "";
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    if (
      markup > MAX_MARKUP ||
      (name.length > 0 && count > (MAX_BY_NAME.get(name) ?? MAX_SAME_NAME))
    ) {
      return false;
    }
  }

  return true;
};

export const SAML_RESPONSE_PATH = "/sso/saml2/sp/acs/:providerId";
const decodeSamlResponse = Schema.decodeUnknownOption(
  Schema.Struct({ SAMLResponse: Schema.String }),
);

/** Sends a person whose identity provider's answer is over the limits back to the login page. */
export const refuseOversizedSamlResponse = (ctx: GenericEndpointContext, loginUrl: string) => {
  const body = decodeSamlResponse(ctx.body);
  if (Option.isSome(body) && !isWithinSamlLimits(body.value.SAMLResponse)) {
    throw ctx.redirect(`${loginUrl}?error=saml_response_too_large`);
  }
};
