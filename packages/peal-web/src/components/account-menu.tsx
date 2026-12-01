import { Option } from "effect";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "peal-ui/components/button";

import { currentUserOrNone } from "#auth/session.ts";
import { AccountMenuView } from "#components/account-menu-view.tsx";
import { Link } from "#i18n/navigation.ts";

// The frame's account corner: the signed-in user, read from the session
// while the page renders, or a way to sign in, also when that read fails.
// Their pages open in the settings of the workspace open
// (`workspaceSlug`), or, outside any, of the one the session keeps active.
export const AccountMenu = async ({
  supportChat = false,
  workspaceSlug,
}: {
  /** Whether the menu has Support, which opens the support chat. */
  readonly supportChat?: boolean;
  readonly workspaceSlug?: string;
}) => {
  const me = await currentUserOrNone();
  const t = await getTranslations("UserMenu");

  return Option.match(me, {
    onNone: () => (
      <Link
        href="/login"
        className={buttonVariants({ size: "sm", variant: "ghost" })}
      >
        {t("signIn")}
      </Link>
    ),
    onSome: ({ activeWorkspaceId, user }) => (
      <AccountMenuView
        name={user.name}
        email={user.email}
        image={user.image}
        supportChat={supportChat}
        userId={user.id}
        workspaceSlug={workspaceSlug ?? activeWorkspaceId}
      />
    ),
  });
};
