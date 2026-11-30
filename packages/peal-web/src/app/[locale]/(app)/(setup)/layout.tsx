import { Option } from "effect";

import { currentUserOrNone } from "#auth/session.ts";
import { PlainFrame } from "#components/app-shell.tsx";
import { SetupFrame } from "#components/setup/setup-frame.tsx";
import { toAccountLanguage } from "#i18n/to-account-language.ts";
import { createWorkspacePath, workspacePath } from "#shell/workspace-path.ts";
import { membershipOf } from "#workspaces/membership.ts";

// Around the setup page, at `/` and `/create`: its own frame, without the
// app's sidebar or bottom bar, with the way back to the workspace the
// session keeps active, when the person is still its member. Someone
// signed out gets the app's plain frame, and the page sends them to sign
// in. A page shown in another language than the account's goes to it
// first (`toAccountLanguage`).
const SetupLayout = async ({ children, params }: LayoutProps<"/[locale]">) => {
  const [{ locale }, me] = await Promise.all([params, currentUserOrNone()]);

  await toAccountLanguage(me, locale, ["", createWorkspacePath.slice(1)]);

  if (Option.isNone(me)) {
    return <PlainFrame>{children}</PlainFrame>;
  }

  const { activeWorkspaceId, user } = me.value;

  const home =
    activeWorkspaceId === null
      ? Option.none()
      : await membershipOf(activeWorkspaceId, user.id);

  return (
    <SetupFrame
      back={Option.isSome(home) ? workspacePath(home.value.id) : null}
      email={user.email}
    >
      {children}
    </SetupFrame>
  );
};

export default SetupLayout;
