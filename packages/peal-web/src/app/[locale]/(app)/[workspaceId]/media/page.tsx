import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { deleteMedia, readMedia, uploadMedia } from "peal-domain-media/Grants";

import { MediaLibrary } from "#components/media/media-library.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's media library, for its members: what they may do there
// (the media model's permissions) decides whether they see the uploader
// and the delete buttons. Anyone signed out is sent to sign in; a
// workspace they do not belong to does not exist for them.
const MediaPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/media">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  return (
    <MediaLibrary
      workspaceId={membership.id}
      canUpload={membership.permissions.includes(uploadMedia)}
      canDelete={membership.permissions.includes(deleteMedia)}
      making={{
        describe: membership.permissions.includes(uploadMedia),
        generate:
          membership.permissions.includes("assistant:use") &&
          membership.permissions.includes(uploadMedia),
        transcribe:
          membership.permissions.includes("assistant:use") &&
          membership.permissions.includes(readMedia),
      }}
    />
  );
};

export const generateMetadata = workspacePageTitle("media");

export default MediaPage;
