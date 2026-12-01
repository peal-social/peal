import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { ComposerScreen } from "#components/posts/composer-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// Opens a post of the workspace: a draft, a scheduled post or one that
// waits in the composer, one that went out in its detail.
const PostPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/posts/[postId]">) => {
  const { locale, postId, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me, membership } = await viewerOf(locale, workspaceId);

  return (
    <ComposerScreen
      permissions={membership.permissions}
      postId={postId}
      userId={me.user.id}
      workspaceId={membership.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("post");

export default PostPage;
