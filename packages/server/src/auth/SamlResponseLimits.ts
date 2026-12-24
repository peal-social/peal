import type { GenericEndpointContext } from "better-auth";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * How large and how complicated a SAML response may be. Better Auth reads it on the thread that
 * serves every other request, and anyone can post one. Most steps run before the signature is
 * checked, and some repeat work: each element is compared with its siblings, and canonicalization
 * writes a namespace again on every element that uses it. The slowest response measured within these
 * limits, a correctly signed one with 480 groups, takes 0.16 seconds; one that isn't signed, 0.02.
 */
const MAX_ENCODED_LENGTH = 64 * 1024;
/** Elements that aren't part of the list of attributes. Identity providers send about 60. */
const MAX_OTHER_ELEMENTS = 200;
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
const MAX_CHILDREN = 120;
const MAX_DEPTH = 30;
const MAX_ATTRIBUTES = 30;
/** The longest namespace SAML and XML signatures use has 82 characters. */
const MAX_NAMESPACE_LENGTH = 200;

const ATTRIBUTE = String.raw`\s+[^\s<>/="'&]+\s*=\s*(?:"[^"<]*"|'[^'<]*')`;
/**
 * One tag. The match is strict on purpose: a response with anything else in it, such as a comment,
 * a document type or a stray `<`, is refused, so the parser can't read it differently.
 */
const TAG = new RegExp(
  String.raw`<(?:/(?<closed>[^\s<>/="'&!?]+)\s*|(?<opened>[^\s<>/="'&!?]+)(?<attributes>(?:${ATTRIBUTE})*)\s*(?<empty>/?))>[^<]*`,
  "uy",
);
const BEFORE_FIRST_TAG = /^\uFEFF?(?:<\?xml\s[^<>?]*\?>)?\s*/u;
const ATTRIBUTES = /(?<name>[^\s=]+)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/gu;
/** Characters that canonicalization writes as several. No real namespace has one. */
const ESCAPED = /["&<>\s]/u;

const localNameOf = (name: string): string => name.slice(name.indexOf(":") + 1);

const hasPlainAttributes = (attributes: string): boolean => {
  let count = 0;
  for (const { groups } of attributes.matchAll(ATTRIBUTES)) {
    count += 1;
    const name = groups?.["name"] ?? "";
    const value = groups?.["double"] ?? groups?.["single"] ?? "";
    if (
      count > MAX_ATTRIBUTES ||
      ((name === "xmlns" || name.startsWith("xmlns:")) &&
        (value.length > MAX_NAMESPACE_LENGTH || ESCAPED.test(value)))
    ) {
      return false;
    }
  }

  return true;
};

const isWithinSamlLimits = (encodedResponse: string): boolean => {
  if (encodedResponse.length > MAX_ENCODED_LENGTH) {
    return false;
  }

  const xml = Buffer.from(encodedResponse, "base64").toString();
  const seen = new Map<string, number>();
  /** How many children each element that is still open has so far. */
  const open: { children: number; readonly max: number }[] = [];
  let others = 0;
  let position = BEFORE_FIRST_TAG.exec(xml)?.[0].length ?? 0;

  while (position < xml.length) {
    TAG.lastIndex = position;
    const match = TAG.exec(xml);
    if (match === null) {
      return false;
    }

    position = TAG.lastIndex;
    const opened = match.groups?.["opened"];
    if (opened === undefined) {
      open.pop();
      continue;
    }

    const name = localNameOf(opened);
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    others += name === "Attribute" || name === "AttributeValue" ? 0 : 1;
    const parent = open.at(-1);
    if (parent !== undefined) {
      parent.children += 1;
    }

    if (
      others > MAX_OTHER_ELEMENTS ||
      count > (MAX_BY_NAME.get(name) ?? MAX_SAME_NAME) ||
      (parent !== undefined && parent.children > parent.max) ||
      !hasPlainAttributes(match.groups?.["attributes"] ?? "")
    ) {
      return false;
    }

    if (match.groups?.["empty"] === "") {
      open.push({ children: 0, max: name === "Attribute" ? Infinity : MAX_CHILDREN });
      if (open.length > MAX_DEPTH) {
        return false;
      }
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
