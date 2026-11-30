import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";

import { NotAvailableYet } from "#components/not-available-yet.tsx";
import { routing } from "#i18n/routing.ts";
import { isParkedPage } from "#shell/parked-pages.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's page not on the domain models yet (`parkedPages`,
// parked.ts), its home included: "Not available yet" in the workspace's
// frame, for its members. Any other address is not found.
const ParkedWorkspacePage = async ({
  params,
}: PageProps<"/[locale]/[workspaceId]/[[...rest]]">) => {
  const { locale, rest = [], workspaceId } = await params;

  if (!hasLocale(routing.locales, locale) || !isParkedPage(rest)) {
    notFound();
  }

  await viewerOf(locale, workspaceId);

  return <NotAvailableYet />;
};

export default ParkedWorkspacePage;
