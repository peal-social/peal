import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { ArticleScreen } from "#components/articles/article-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// An article of a blog, in the editor, with what it can do next.
const ArticlePage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/blogs/[channelId]/[articleId]">) => {
  const { articleId, channelId, locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  return (
    <div className="flex flex-col gap-8">
      <ArticleScreen
        articleId={articleId}
        site={channelId}
        permissions={membership.permissions}
        workspaceId={membership.id}
      />
    </div>
  );
};

export const generateMetadata = workspacePageTitle("article");

export default ArticlePage;
