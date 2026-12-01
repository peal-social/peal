import { Effect } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { readBilling } from "peal-domain-billing/Grants";
import { connectSocialAccounts } from "peal-domain-social-accounts/Permissions";

import { SetupCard } from "#components/setup/setup-card.tsx";
import { setupHiddenPlatformsConfig } from "#home/setup-config.ts";
import { redirect } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { setupChannelsPath, workspacePath } from "#shell/workspace-path.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A new workspace's second step, once it is made: its channels, connected
// one sign-in after the other, or skipped for later. A member who may not
// connect channels goes to the workspace's home.
const SetupChannelsPage = async ({
  params,
}: PageProps<"/[locale]/create/[workspaceId]/channels">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes(connectSocialAccounts)) {
    return redirect({ href: workspacePath(membership.slug), locale });
  }

  // A sign-in's callback page names the workspace by its id, as it is
  // outside the app's frame, which knows the slugs: the address shows the
  // slug, as every other one does.
  if (workspaceId !== membership.slug) {
    return redirect({ href: setupChannelsPath(membership.slug), locale });
  }

  const hidden = await Effect.runPromise(setupHiddenPlatformsConfig);

  return (
    <div className="mx-auto w-full max-w-xl py-24">
      <SetupCard
        hidden={hidden}
        mayReadBilling={membership.permissions.includes(readBilling)}
        workspaceId={membership.id}
      />
    </div>
  );
};

export { setupChannelsPageTitle as generateMetadata } from "#shell/page-title.ts";

export default SetupChannelsPage;
