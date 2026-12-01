import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { configureAssistant } from "peal-domain-assistant/Permissions";
import { uploadMedia } from "peal-domain-media/Grants";

import { EditorScreen } from "#components/studio/editor-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// The Studio's editor, for members who may compose a video into the
// library (assistant:use and media:upload, as a slideshow asks): not-found
// for anyone else. The draft is the signed-in person's, keyed by their id.
const EditorPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/editor">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me, membership } = await viewerOf(locale, workspaceId);
  const may = new Set(membership.permissions);

  if (!may.has("assistant:use") || !may.has(uploadMedia)) {
    notFound();
  }

  return (
    <EditorScreen
      workspaceId={membership.id}
      mayConfigure={may.has(configureAssistant)}
      userId={me.user.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("editor");

export default EditorPage;
