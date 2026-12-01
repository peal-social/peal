"use client";

import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";

import { accountTitle, sitesAtom } from "#articles/sites.ts";
import type { Site } from "#articles/sites.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";

/**
 * What names a blog: its website's name while the website is connected,
 * none once it is not (a website disconnected since, whose articles stay).
 */
export const blogNameOf = (
  sites: readonly Site[],
  siteId: string
): string | null => {
  const site = sites.find(({ id }) => id === siteId);

  return site === undefined ? null : accountTitle(site);
};

const LoadedBlogName = ({
  site,
  workspaceId,
}: {
  readonly site: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceShell.pages");
  const tPosts = useTranslations("Posts");
  const sites = useAtomValue(sitesAtom(workspaceId));

  if (!AsyncResult.isSuccess(sites)) {
    return t("blog");
  }

  return blogNameOf(sites.value, site) ?? tPosts("disconnectedChannel");
};

/**
 * A blog's step in the breadcrumb: its website's name, read with the
 * visitor's cookies once the page has hydrated, and "Blog" until then.
 */
export const BlogName = ({
  site,
  workspaceId,
}: {
  readonly site: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceShell.pages");
  const hydrated = useHydrated();

  return hydrated ? (
    <LoadedBlogName site={site} workspaceId={workspaceId} />
  ) : (
    t("blog")
  );
};
