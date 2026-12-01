import { Option } from "effect";

import type { AccountFacts } from "#auth/account-facts.ts";

/**
 * Whether the account must set a password before the account page offers
 * what needs one (changing it, two-step verification, closing the
 * account): only when the server says it has none (`GET /api/me`), as for
 * an account a sign-in provider made. When that could not be read, the
 * page stays as for an account with a password.
 */
export const needsPassword = (facts: Option.Option<AccountFacts>): boolean =>
  Option.match(facts, {
    onNone: () => false,
    onSome: ({ hasPassword }) => !hasPassword,
  });
