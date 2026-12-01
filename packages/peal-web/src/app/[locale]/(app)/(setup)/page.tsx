import { Option } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { currentUser } from "#auth/session.ts";
import { FirstWorkspace } from "#components/first-workspace.tsx";
import { redirect } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { workspacePath } from "#shell/workspace-path.ts";
import { homeOf, membershipOf } from "#workspaces/membership.ts";
import { elidesBefore, firstNameOf } from "#workspaces/new-workspace.ts";

// `/` opens the person's workspace, for someone signed in: the one the
// session keeps active, while they are still its member. Every way into
// the app lands here (signing in or up, a confirmed address, an accepted
// invitation, the OAuth pages). Otherwise the setup page opens a workspace
// this browser has seen them in, or has them make their first one, its
// name offered after them in their account's language (`FirstWorkspace`);
// staff acting as them are told they have none, as staff may not create
// one. Anyone signed out is sent to sign in.
const AppPage = async ({ params }: PageProps<"/[locale]">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const me = await currentUser();

  if (Option.isNone(me)) {
    return redirect({ href: "/login", locale });
  }

  const { activeWorkspaceId, impersonatedBy, user } = me.value;

  const home =
    activeWorkspaceId === null
      ? Option.none()
      : await membershipOf(activeWorkspaceId, user.id);

  if (Option.isSome(home)) {
    return redirect({ href: workspacePath(home.value.id), locale });
  }

  if (impersonatedBy !== null) {
    // The session staff act in keeps no workspace active: they land in the
    // person's own, as the access model lists them.
    const theirs = await homeOf(activeWorkspaceId);

    if (Option.isSome(theirs)) {
      return redirect({ href: workspacePath(theirs.value), locale });
    }

    const t = await getTranslations("AppPage");

    return (
      <p className="text-muted-foreground mx-auto max-w-sm py-24 text-center text-sm">
        {t("staffNoWorkspace")}
      </p>
    );
  }

  const t = await getTranslations({
    locale: user.locale,
    namespace: "AppPage",
  });

  const first = firstNameOf(user.name);

  const name =
    first === null
      ? t("defaultNameNoOne")
      : t("defaultName", {
          elided: elidesBefore(first) ? "yes" : "no",
          name: first,
        });

  return <FirstWorkspace name={name} userId={user.id} />;
};

export { setupPageTitle as generateMetadata } from "#shell/page-title.ts";

export default AppPage;
