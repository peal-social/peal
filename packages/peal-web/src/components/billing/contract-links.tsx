"use client";

import { useTranslations } from "next-intl";

import { Link } from "#i18n/navigation.ts";

/**
 * The functions to cancel the contract and to withdraw from it, under the
 * words French law gives them (Code de la consommation L215-1-1, D215-1
 * and L221-21), from the billing page of a workspace that pays for a
 * subscription. Each opens its page for this workspace
 * (`?workspace=<paying workspace>`), where a member who manages billing
 * sends it in their own session, which the billing model judges.
 */
export const ContractLinks = ({
  workspaceId,
}: {
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Contract");
  const query = { workspace: workspaceId };

  return (
    <nav aria-label={t("linksLabel")}>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <li>
          <Link
            href={{ pathname: "/cancel", query }}
            className="underline underline-offset-4"
          >
            {t("cancel.title")}
          </Link>
        </li>
        <li>
          <Link
            href={{ pathname: "/withdraw", query }}
            className="underline underline-offset-4"
          >
            {t("withdraw.title")}
          </Link>
        </li>
      </ul>
    </nav>
  );
};
