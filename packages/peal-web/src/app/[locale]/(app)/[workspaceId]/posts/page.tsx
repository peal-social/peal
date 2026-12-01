import { Schema } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { PostList } from "#components/publishing/post-list.tsx";
import { routing } from "#i18n/routing.ts";
import { layoutOf } from "#posts/posts-layout.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

const isText = Schema.is(Schema.String);

// The workspace's posts, whatever their state: the list, filtered by the
// query string (`#posts/post-list-filter.ts`), each opening on its page;
// or the calendar layout (`?layout=calendar`), its view, date and filters
// in the query too (`#posts/calendar-query.ts`). It needs post:read and
// social-accounts:read: anyone else finds no page.
const PostsPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/[workspaceId]/posts">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (
    !(
      membership.permissions.includes("post:read") &&
      membership.permissions.includes("social-accounts:read")
    )
  ) {
    notFound();
  }

  // Only single values are filters; a name given twice is ignored.
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([name, value]) =>
      isText(value) ? [[name, value]] : []
    )
  );

  return (
    <PostList
      layout={layoutOf(query)}
      permissions={membership.permissions}
      query={query.toString()}
      workspaceId={membership.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("posts");

export default PostsPage;
