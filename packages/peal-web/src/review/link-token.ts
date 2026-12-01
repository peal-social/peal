import { Option } from "effect";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";
import type { LinkId } from "peal-domain-publishing/Review/Link.id";

// A review link's token: 256 random bits the server draws when a member
// makes the link (`#review/make-link.ts`), answered once and handed out in
// the fragment of its address (`/review#<token>`), never sent anywhere by
// the holder's browser. The model knows a link only by the token's SHA-256
// (`linkIdOf`), which the holder's page asks for.

const decoded = Option.liftThrowable(decodeURIComponent);

/**
 * A review link's token, from the fragment of its address (`#token`).
 * A fragment that is not a well-formed address component, as one cut short
 * in a message, is taken as it is: it opens nothing, and the page says the
 * link was not found rather than failing.
 */
export const tokenOfFragment = (fragment: string): string => {
  const raw = fragment.startsWith("#") ? fragment.slice(1) : fragment;

  return decoded(raw).pipe(Option.getOrElse(() => raw));
};

/** The link a token opens, as the model names it: its token's digest. */
export const linkOfToken = (token: string): LinkId => linkIdOf(token);

/**
 * The address of a link: the review page of the app's own origin, in the
 * maker's language (English needs no prefix), the token in its fragment.
 */
export const reviewAddress = (
  origin: string,
  locale: string,
  token: string
): string => `${origin}${locale === "en" ? "" : `/${locale}`}/review#${token}`;
