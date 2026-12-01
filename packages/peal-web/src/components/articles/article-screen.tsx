"use client";

import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { useEffect } from "react";

import { articleAtom, articleKeyOf } from "#articles/api.ts";
import type { Article } from "#articles/api.ts";
import { articlePathOf } from "#articles/blog-paths.ts";
import { sitesAtom } from "#articles/sites.ts";
import type { Site } from "#articles/sites.ts";
import { ArticleEditor } from "#components/articles/article-editor.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";

interface ArticleScreenProps {
  /** The article to edit; none for a new one. */
  readonly articleId: string | undefined;
  /** The website whose blog the address names. */
  readonly site: string;
  readonly permissions: readonly string[];
  readonly workspaceId: string;
}

interface LoadedProps {
  readonly article: Article | undefined;
  readonly site: string;
  readonly permissions: readonly string[];
  readonly sites: readonly Site[];
  readonly workspaceId: string;
}

// A new state of the article starts the editor over on it: where it
// stands, and the change under way.
const stateKeyOf = (article: Article): string =>
  `${article.id}:${article.status._tag}:${article.change?.change ?? 0}`;

const Loaded = ({
  article,
  permissions,
  site,
  sites,
  workspaceId,
}: LoadedProps) => (
  <ArticleEditor
    key={article === undefined ? "new" : stateKeyOf(article)}
    {...(article === undefined ? {} : { article })}
    site={site}
    permissions={permissions}
    sites={sites}
    workspaceId={workspaceId}
  />
);

const ExistingArticle = ({
  articleId,
  ...props
}: Omit<LoadedProps, "article"> & { readonly articleId: string }) => {
  const t = useTranslations("Articles");

  const article = useAtomValue(
    articleAtom(articleKeyOf(props.workspaceId, articleId))
  );

  const router = useRouter();
  const workspaceHref = useWorkspaceHref();

  // An address that names another website's blog moves to the article's
  // own, so the breadcrumb names its website.
  const elsewhere =
    AsyncResult.isSuccess(article) &&
    article.value !== null &&
    article.value.socialAccountId !== props.site
      ? articlePathOf(article.value)
      : null;

  useEffect(() => {
    if (elsewhere !== null) {
      router.replace(workspaceHref(props.workspaceId, elsewhere));
    }
  }, [elsewhere, props.workspaceId, router, workspaceHref]);

  if (
    AsyncResult.isFailure(article) ||
    (AsyncResult.isSuccess(article) && article.value === null)
  ) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t("notFound")}</AlertDescription>
      </Alert>
    );
  }

  return AsyncResult.isSuccess(article) && article.value !== null ? (
    <Loaded article={article.value} {...props} />
  ) : null;
};

const LoadedArticleScreen = ({
  articleId,
  permissions,
  site,
  workspaceId,
}: ArticleScreenProps) => {
  const t = useTranslations("Articles");
  const sites = useAtomValue(sitesAtom(workspaceId));

  if (!AsyncResult.isSuccess(sites)) {
    return null;
  }

  if (articleId !== undefined) {
    return (
      <ExistingArticle
        articleId={articleId}
        site={site}
        permissions={permissions}
        sites={sites.value}
        workspaceId={workspaceId}
      />
    );
  }

  return sites.value.some(({ id }) => id === site) ? (
    <Loaded
      article={undefined}
      site={site}
      permissions={permissions}
      sites={sites.value}
      workspaceId={workspaceId}
    />
  ) : (
    <Alert>
      <AlertDescription>{t("list.siteNotFound")}</AlertDescription>
    </Alert>
  );
};

/**
 * Loads the workspace's websites, and the article, for the editor; a new
 * article starts on the blog's website. Both are read with the visitor's
 * cookies, which only the browser sends, so they load once the page has
 * hydrated, as the browser's first render shows nothing either.
 */
export const ArticleScreen = (props: ArticleScreenProps) => {
  const hydrated = useHydrated();

  return hydrated ? <LoadedArticleScreen {...props} /> : null;
};
