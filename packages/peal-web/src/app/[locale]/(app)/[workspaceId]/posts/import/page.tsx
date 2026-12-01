import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { PostImport } from "#components/posts/post-import.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { workspacePath } from "#shell/workspace-path.ts";
import { viewerOf } from "#workspaces/membership.ts";

// What an import asks of the member: to give posts their time, and to read
// the workspace's posts and channels.
const needed: readonly string[] = [
  "post:schedule",
  "post:read",
  "social-accounts:read",
];

// Imports posts from a CSV file: each row's post sent as the composer
// sends one, which needs post:schedule; anyone without what an import
// asks finds no page.
const PostImportPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/posts/import">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (
    !needed.every((permission) => membership.permissions.includes(permission))
  ) {
    notFound();
  }

  const t = await getTranslations("Posts.Import");

  return (
    <div className="flex flex-col gap-8">
      <Link
        href={workspacePath(membership.slug, "/posts")}
        className="text-muted-foreground self-start text-sm underline-offset-4 hover:underline"
      >
        {t("allPosts")}
      </Link>
      <PostImport workspaceId={membership.id} />
    </div>
  );
};

export const generateMetadata = workspacePageTitle("import");

export default PostImportPage;
