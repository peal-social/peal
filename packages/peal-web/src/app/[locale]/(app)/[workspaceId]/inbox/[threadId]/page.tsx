import { ArrowLeftIcon } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Button } from "peal-ui/components/button";

import { ThreadScreen } from "#components/inbox/thread-screen.tsx";
import { SplitDetail } from "#components/shell/frame-view.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import {
  inboxStateOfParams,
  threadIdOf,
  withInboxQuery,
} from "#inbox/inbox-query.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { workspacePath } from "#shell/workspace-path.ts";
import { viewerOf } from "#workspaces/membership.ts";

// One thread of the inbox: the comments under a post on one social
// account, for members who may read them (inbox:read). Answering and
// archiving take inbox:reply; the private replies sent, messages:read;
// sending one, messages:send.
const InboxThreadPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/[workspaceId]/inbox/[threadId]">) => {
  const { locale, threadId, workspaceId } = await params;
  const query = await searchParams;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const may = new Set(membership.permissions);

  if (!may.has("inbox:read")) {
    notFound();
  }

  const t = await getTranslations("Inbox");

  // On a phone, back to the list as it was beside the item.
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
      <ThreadScreen
        mayMessage={may.has("messages:send")}
        mayReadMessages={may.has("messages:read")}
        mayReply={may.has("inbox:reply")}
        threadId={threadIdOf(threadId)}
        workspaceId={membership.id}
      />
    </SplitDetail>
  );
};

export const generateMetadata = workspacePageTitle("comment");

export default InboxThreadPage;
