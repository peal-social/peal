import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { SkillScreen } from "#components/agent/skills-settings.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A new skill for the agent, for members who may use it (assistant:use).
const NewSkillPage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/settings/agent/skills/new">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { me, membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes("assistant:use")) {
    notFound();
  }

  return (
    <SkillScreen
      mayShare={membership.permissions.includes("assistant:configure")}
      skillId={null}
      userId={me.user.id}
      workspaceId={membership.id}
    />
  );
};

export const generateMetadata = workspacePageTitle("newSkill");

export default NewSkillPage;
