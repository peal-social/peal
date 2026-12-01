import { Option, Schema } from "effect";
import { ArrowLeftIcon } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Button } from "peal-ui/components/button";

import { MessageScreen } from "#components/inbox/message-screen.tsx";
import { SplitDetail } from "#components/shell/frame-view.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import {
  conversationIdOf,
  inboxStateOfParams,
  withInboxQuery,
} from "#inbox/inbox-query.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { workspacePath } from "#shell/workspace-path.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The page's query: `cursor` names a page of older messages.
const QuerySchema = Schema.Struct({ cursor: Schema.optional(Schema.String) });

// One conversation, for members who may read direct messages
// (messages:read). Answering, marking it read and settling a message in
// doubt take messages:send.
const InboxConversationPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/[workspaceId]/inbox/messages/[conversationId]">) => {
  const { conversationId, locale, workspaceId } = await params;
  const query = await searchParams;

  const cursor = Schema.decodeUnknownOption(QuerySchema)(query).pipe(
    Option.flatMapNullishOr(({ cursor: named }) => named),
    Option.getOrElse(() => "")
  );

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);
  const may = new Set(membership.permissions);

  if (!may.has("messages:read")) {
    notFound();
  }

  const t = await getTranslations("InboxMessages");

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
      <MessageScreen
        conversationId={conversationIdOf(conversationId)}
        cursor={cursor}
        mayAnswer={may.has("messages:send")}
        workspaceId={membership.id}
      />
    </SplitDetail>
  );
};

export const generateMetadata = workspacePageTitle("message");

export default InboxConversationPage;
