import { ArrowLeftIcon } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Button } from "peal-ui/components/button";

import { ReviewScreen } from "#components/inbox/review-screen.tsx";
import { SplitDetail } from "#components/shell/frame-view.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { inboxStateOfParams, withInboxQuery } from "#inbox/inbox-query.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { workspacePath } from "#shell/workspace-path.ts";
import { viewerOf } from "#workspaces/membership.ts";

// One location's reviews (`threadId` is the location's social account),
// for members who may read the inbox (inbox:read). Answering takes
// inbox:reply.
const InboxReviewsPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/[workspaceId]/inbox/reviews/[threadId]">) => {
  const { locale, threadId, workspaceId } = await params;
  const query = await searchParams;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes("inbox:read")) {
    notFound();
  }

  const t = await getTranslations("InboxReviews");

  const back = withInboxQuery(
    workspacePath(membership.id, "/inbox"),
    inboxStateOfParams(query)
  );

  return (
    <SplitDetail
      back={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("thread.back")}
          render={<Link href={back} />}
        >
          <ArrowLeftIcon aria-hidden />
        </Button>
      }
      title={t("thread.pageName")}
    >
      <ReviewScreen
        mayReply={membership.permissions.includes("inbox:reply")}
        socialAccountId={threadId}
        workspaceId={membership.id}
      />
    </SplitDetail>
  );
};

export const generateMetadata = workspacePageTitle("review");

export default InboxReviewsPage;
