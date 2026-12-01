import { DateTime } from "effect";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { Instant } from "#components/staff/instant.tsx";
import { Section } from "#components/staff/section.tsx";
import { SettleCreditProblem } from "#components/staff/settle-credit-problem.tsx";
import { routing } from "#i18n/routing.ts";
import { openCreditProblems } from "#staff/reads.ts";
import { staffRead } from "#staff/server.ts";

// Billing as staff handle it beside a workspace's own page (whose
// customer and free tier are there): the money owed back that the payment
// provider did not give, open (billing's `CreditProblems`), each settled
// by hand by its key.

/** An amount in a currency's minor units, as a number of the currency, by the digits it takes. */
const inUnits = (amount: number, currency: string): number =>
  amount /
  10 **
    (new Intl.NumberFormat("en", {
      currency,
      style: "currency",
    }).resolvedOptions().maximumFractionDigits ?? 2);

const BillingAccountsPage = async ({
  params,
}: PageProps<"/[locale]/admin/billing-accounts">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const t = await getTranslations("Staff.billingAccounts");
  const format = await getFormatter();
  const open = await staffRead(openCreditProblems);
  const problems = Object.entries(open?.problems ?? {});

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("refundsDescription")}</p>
      </div>
      <Section
        title={t("creditProblems.title")}
        description={t("creditProblems.description")}
      >
        <div className="flex flex-col gap-6">
          {problems.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("creditProblems.none")}
            </p>
          ) : (
            <ul className="divide-y rounded-md border">
              {problems.map(([key, problem]) => (
                <li key={key} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <code className="font-mono">{key}</code>
                  <span>
                    {t("creditProblems.line", {
                      amount: format.number(
                        inUnits(problem.amount, problem.currency.toUpperCase()),
                        {
                          currency: problem.currency.toUpperCase(),
                          style: "currency",
                        }
                      ),
                      code: problem.code ?? "",
                      hasCode: String(problem.code !== null),
                      kind: problem.kind,
                    })}
                  </span>
                  <span className="text-muted-foreground">
                    <Instant value={DateTime.formatIso(problem.recordedAt)} />
                    {" · "}
                    <code className="font-mono">{problem.reference}</code>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <SettleCreditProblem />
        </div>
      </Section>
    </div>
  );
};

export default BillingAccountsPage;
