import { Schema } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { ComposerScreen } from "#components/posts/composer-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

const isText = Schema.is(Schema.String);

// Writes a new post for the workspace. `?at=YYYY-MM-DDTHH:mm`, as the
// calendar links it, starts its schedule at that date and time on the
// viewer's clock.
const NewPostPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/[workspaceId]/posts/new">) => {
  const { locale, workspaceId } = await params;
  const { at } = await searchParams;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me, membership } = await viewerOf(locale, workspaceId);

  return (
    <ComposerScreen
      permissions={membership.permissions}
      postId={undefined}
      startAt={isText(at) ? at : undefined}
      userId={me.user.id}
      workspaceId={membership.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("newPost");

export default NewPostPage;
