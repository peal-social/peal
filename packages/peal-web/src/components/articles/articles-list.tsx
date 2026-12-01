"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";

import { articlesAtom, articlesKeyOf } from "#articles/api.ts";
import { articlePathOf, blogPathOf } from "#articles/blog-paths.ts";
import { rosterAtom, sitesAtom } from "#articles/sites.ts";
import {
  ArticlesListView,
  ArticlesLoading,
} from "#components/articles/articles-list-view.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";

interface ArticlesListProps {
  readonly canCreate: boolean;
  /** The website whose blog this is. */
  readonly site: string;
  readonly workspaceId: string;
}

const LoadedArticles = ({
  canCreate,
  site,
  workspaceId,
}: ArticlesListProps) => {
  const workspaceHref = useWorkspaceHref();
  const articlesQuery = articlesAtom(articlesKeyOf(workspaceId, site));
  const articles = useAtomValue(articlesQuery);
  const sites = useAtomValue(sitesAtom(workspaceId));
  const refreshArticles = useAtomRefresh(articlesQuery);
  const refreshSites = useAtomRefresh(rosterAtom(workspaceId));

  return (
    <ArticlesListView
      articles={articles}
      canCreate={canCreate}
      site={site}
      hrefs={{
        article: (articleId) =>
          workspaceHref(
            workspaceId,
            articlePathOf({ id: articleId, socialAccountId: site })
          ),
        newArticle: workspaceHref(workspaceId, `${blogPathOf(site)}/new`),
      }}
      link={Link}
      onRetry={() => {
        refreshArticles();
        refreshSites();
      }}
      sites={sites}
    />
  );
};

/**
 * A blog: its website's articles, newest first, each opening in the
 * editor. They and the websites are read with the visitor's cookies,
 * which only the browser sends, so they load once the page has hydrated:
 * the server renders the loading state, as the browser's first render
 * does.
 */
export const ArticlesList = (props: ArticlesListProps) => {
  const hydrated = useHydrated();

  return hydrated ? <LoadedArticles {...props} /> : <ArticlesLoading />;
};
