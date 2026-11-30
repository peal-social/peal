import { ConstructionIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import {
  EmptyState,
  EmptyStateDescription,
  EmptyStateIcon,
  EmptyStateTitle,
} from "peal-ui/components/empty-state";

/**
 * A page whose screen is not on the domain models yet (parked.ts): an
 * empty state (DESIGN.md, "Empty states") that says so, and nothing else.
 */
export const NotAvailableYet = async () => {
  const t = await getTranslations("NotAvailableYet");

  return (
    <EmptyState>
      <EmptyStateIcon icon={<ConstructionIcon />} />
      <EmptyStateTitle>{t("title")}</EmptyStateTitle>
      <EmptyStateDescription>{t("description")}</EmptyStateDescription>
    </EmptyState>
  );
};
