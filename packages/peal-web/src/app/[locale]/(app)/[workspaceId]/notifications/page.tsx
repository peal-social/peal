import { SettingsIcon } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { buttonVariants } from "peal-ui/components/button";

import { NoticeList } from "#components/notices/notice-list.tsx";
import { PageActions } from "#components/shell/frame-view.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { hrefOf } from "#shell/navigation.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The signed-in person's notifications, across their workspaces, in the
// frame of the workspace the address names. The list names each notice's
// workspace from the person's own list (the access model's `Workspaces`).
// Anyone signed out is sent to sign in; a workspace they do not belong to
// is not found.
const NotificationsPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/notifications">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me, membership } = await viewerOf(locale, workspaceId);
  const t = await getTranslations("Notices.page");

  return (
    <>
      <PageActions>
        <Link
          href={hrefOf(membership.id, "notificationSettings")}
          className={buttonVariants({ size: "sm", variant: "ghost" })}
        >
          <SettingsIcon aria-hidden />
          {t("preferences")}
        </Link>
      </PageActions>
      <NoticeList userId={me.user.id} />
    </>
  );
};

export const generateMetadata = workspacePageTitle("notifications");

export default NotificationsPage;
