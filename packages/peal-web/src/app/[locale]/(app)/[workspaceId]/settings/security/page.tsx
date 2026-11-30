import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { buttonVariants } from "peal-ui/components/button";

import { WorkspaceSecurityForm } from "#components/settings/workspace-security-form.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { hrefOf } from "#shell/navigation.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// What the workspace requires of its members: every member reads it; an
// owner in person requires two-step verification, once their own account
// has it on.
const SecurityPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/security">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me, membership: workspace } = await viewerOf(locale, workspaceId);

  const t = await getTranslations("TwoStep");
  const may = new Set(workspace.permissions);

  return (
    <WorkspaceSecurityForm
      workspaceId={workspace.id}
      mayChange={may.has("organization:secure") && me.impersonatedBy === null}
      ownEnabled={me.user.twoStepEnabled}
      accountLink={
        <Link
          href={hrefOf(workspace.id, "accountSecurity")}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("goToAccount")}
        </Link>
      }
    />
  );
};

export const generateMetadata = workspacePageTitle("security");

export default SecurityPage;
