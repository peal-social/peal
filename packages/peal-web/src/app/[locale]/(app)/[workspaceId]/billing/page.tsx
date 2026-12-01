import { Effect } from "effect";
import { hasLocale } from "next-intl";
import { notFound } from "next/navigation";
import { manageBilling, readBilling } from "peal-domain-billing/Grants";

import { termsUrlConfig } from "#billing/terms.ts";
import { BillingScreen } from "#components/billing/billing-screen.tsx";
import { routing } from "#i18n/routing.ts";
import { workspacePageTitle } from "#shell/page-title.ts";
import { viewerOf } from "#workspaces/membership.ts";

// A workspace's billing, for members with billing:read: its plan, what it
// used this month, and, for those with billing:manage, the order and the
// billing portal. Stripe sends the browser back here with ?checkout=done.
const BillingPage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/[workspaceId]/billing">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { membership } = await viewerOf(locale, workspaceId);

  if (!membership.permissions.includes(readBilling)) {
    notFound();
  }

  const { checkout } = await searchParams;
  const termsUrl = await Effect.runPromise(termsUrlConfig);

  return (
    <BillingScreen
      workspaceId={membership.id}
      canManage={membership.permissions.includes(manageBilling)}
      checkedOut={checkout === "done"}
      termsUrl={termsUrl}
    />
  );
};

export const generateMetadata = workspacePageTitle("billing");

export default BillingPage;
