import { Option } from "effect";

import { currentUserOrNone } from "#auth/session.ts";
import { TwoStepSection } from "#components/account/two-step-section.tsx";

/**
 * Two-step verification, turned on where something requires it (a
 * workspace), as the account page turns it on: the account's settings are
 * a workspace's page, which a workspace that requires it would not open.
 * Once on, the page renders again and opens. Better Auth asks for the
 * account's password; an account made through a provider sets one first
 * from the sign-in page's password reset.
 */
export const TwoStepTurnOnHere = async () => {
  const me = await currentUserOrNone();

  return Option.match(me, {
    onNone: () => null,
    onSome: ({ user }) => (
      <TwoStepSection
        emailVerified={user.emailVerified}
        enabled={user.twoStepEnabled}
      />
    ),
  });
};
