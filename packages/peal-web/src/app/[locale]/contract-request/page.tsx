import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { ContractRequestPage, tokenOf } from "#contract/page.tsx";
import { routing } from "#i18n/routing.ts";

export const generateMetadata = async ({
  params,
}: PageProps<"/[locale]/contract-request">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const t = await getTranslations({
    locale,
    namespace: "Contract.confirmation",
  });

  return { title: t("title") };
};

// Where the link emailed to a request's address leads: the request to
// cancel a contract or withdraw from one that this address sent from the
// form, to apply to one of the contracts it manages. Nobody signs in for
// it; the token is the query's, sent on in a request's body.
const ContractRequest = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/contract-request">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  return <ContractRequestPage token={tokenOf(await searchParams)} />;
};

export default ContractRequest;
