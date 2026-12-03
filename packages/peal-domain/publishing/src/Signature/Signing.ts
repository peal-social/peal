import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { Content, Part } from "../Post/Content.ts";
import type { PlatformName } from "../Rules/PlatformName.ts";
import type { SavedState } from "../Saved/Saved.aggregate.ts";

// From packages/peal-server/src/publishing/domain/signature.ts on main
// (`signed`, `withDefaultSignatures`): a signature, applied, is text of the
// post, so the platforms' limits count it when the post gets its time and
// nothing is added twice. The web composer signs by hand with the same
// functions.

// What a signature's text is compared by: composed alike, whatever the
// spaces a text ends with.
const settled = (text: string): string => text.normalize("NFC").trimEnd();

/**
 * The text with the signature under it, after a blank line; the text as it
 * is when it already ends with it, the signature alone under no text.
 */
export const signedText = (text: string, signature: string): string => {
  if (settled(text).endsWith(settled(signature))) return text;
  const body = text.trimEnd();
  return body === "" ? signature : `${body}\n\n${signature}`;
};

// The text without the signature under it, when it ends with it.
const unsigned = (text: string, signature: string): string =>
  settled(text).endsWith(settled(signature))
    ? settled(text).slice(0, -settled(signature).length).trimEnd()
    : text;

// One part with the signature under its text, or under one social
// account's own text there, which it gets from the part's text when it had
// none.
const signedPart = (
  part: Part,
  socialAccountId: SocialAccountId | undefined,
  signature: string,
): Part => {
  if (socialAccountId === undefined) return { ...part, text: signedText(part.text, signature) };
  const overrides = part.overrides ?? [];
  const own = overrides.find((each) => each.socialAccountId === socialAccountId);
  if (own !== undefined) {
    return {
      ...part,
      overrides: overrides.map((each) =>
        each.socialAccountId === socialAccountId
          ? {
              ...each,
              text: signedText(each.text.trim() === "" ? part.text : each.text, signature),
            }
          : each,
      ),
    };
  }
  return {
    ...part,
    overrides: [...overrides, { socialAccountId, text: signedText(part.text, signature) }],
  };
};

/**
 * The content with the signature under its last part (a thread is signed
 * at its end): under the text for every social account, or under
 * `socialAccountId`'s own text.
 */
export const signedContent = (
  content: Content,
  socialAccountId: SocialAccountId | undefined,
  signature: string,
): Content => ({
  ...content,
  parts: content.parts.map((part, index) =>
    index === content.parts.length - 1 ? signedPart(part, socialAccountId, signature) : part,
  ),
});

/** A social account a post goes to, as signing reads it: its platform when known. */
export interface SignedAccount {
  readonly socialAccountId: SocialAccountId;
  readonly platform: PlatformName | null;
}

/** The text of a scope's default signature, when it has one and its text is kept. */
const defaultText = (saved: SavedState, scope: string): string | undefined =>
  saved.defaultSignatures.find((each) => each.scope === scope)?.text;

/**
 * The content with the workspace's default signatures, as a new post that
 * asks for them is written, under its last part (a thread is signed at its
 * end):
 *
 * - the post's text takes the workspace's default;
 * - a social account whose own default, or else its platform's, is another
 *   gets a text of its own (its own text, or the post's) signed with that
 *   one instead of the workspace's;
 * - a social account with a text of its own takes its default, the
 *   workspace's when it has none of its own;
 * - a text that ends with its signature already is left as it is.
 */
export const withDefaultSignatures = (
  content: Content,
  accounts: ReadonlyArray<SignedAccount>,
  saved: SavedState,
): Content => {
  const last = content.parts.at(-1);
  if (last === undefined) return content;
  const general = defaultText(saved, "workspace");
  const overrides = [...(last.overrides ?? [])];
  for (const account of accounts) {
    const own =
      defaultText(saved, `social-account:${account.socialAccountId}`) ??
      (account.platform === null ? undefined : defaultText(saved, `platform:${account.platform}`));
    const index = overrides.findIndex((each) => each.socialAccountId === account.socialAccountId);
    const written = overrides[index];
    const signature = own ?? general;
    if (signature === undefined || (own === undefined && written === undefined)) continue;
    const base = written === undefined || written.text.trim() === "" ? last.text : written.text;
    const text = signedText(
      own === undefined || general === undefined ? base : unsigned(base, general),
      signature,
    );
    if (written === undefined) overrides.push({ socialAccountId: account.socialAccountId, text });
    else overrides[index] = { ...written, text };
  }
  const signedLast: Part = {
    ...last,
    text: general === undefined ? last.text : signedText(last.text, general),
    ...(overrides.length === 0 ? {} : { overrides }),
  };
  return { ...content, parts: [...content.parts.slice(0, -1), signedLast] };
};

/** Whether signing changed any text of the content: what makes the composer stop for a look. */
export const textsChanged = (before: Content, after: Content): boolean =>
  before.parts.length !== after.parts.length ||
  after.parts.some((part, index) => {
    const was = before.parts[index];
    if (was === undefined || was.text !== part.text) return true;
    const wasOwn = new Map((was.overrides ?? []).map((each) => [each.socialAccountId, each.text]));
    const own = part.overrides ?? [];
    return (
      wasOwn.size !== own.length ||
      own.some((each) => wasOwn.get(each.socialAccountId) !== each.text)
    );
  });
