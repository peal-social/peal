import { DateTime } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import type { Identity } from "peal-domain-billing/Contract/Sender";

import { ContractRequestActions } from "#components/staff/contract-request-actions.tsx";
import { Instant } from "#components/staff/instant.tsx";
import { Section } from "#components/staff/section.tsx";
import { routing } from "#i18n/routing.ts";
import { contractRequestSenders, openContractRequests } from "#staff/reads.ts";
import { staffRead } from "#staff/server.ts";

// The requests to cancel a contract or withdraw from one not settled yet
// (billing's `OpenRequests`), oldest first: what each asked, when it came
// (the date that counts), what it waits for, and, for those that wait for
// staff, applying it to the contract its sender holds or closing it.
const ContractRequestsPage = async ({
  params,
}: PageProps<"/[locale]/admin/contract-requests">) => {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const t = await getTranslations("Staff.contractRequests");
  const open = await staffRead(openContractRequests);

  const listed = Object.entries(open?.requests ?? {});

  // What their senders wrote, opened by the billing model for staff alone.
  const senders: Readonly<Record<string, Identity | null>> =
    listed.length === 0
      ? {}
      : await staffRead((target) =>
          contractRequestSenders(
            target,
            listed.map(([requestId]) => requestId).slice(0, 200)
          )
        );

  const requests = listed
    .map(([id, request]) => [id, request, senders[id] ?? null] as const)
    .toSorted(
      ([, a], [, b]) =>
        DateTime.toEpochMillis(a.receivedAt) -
        DateTime.toEpochMillis(b.receivedAt)
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <Section title={t("open")} description={t("openDescription")}>
        {requests.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("none")}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {requests.map(([requestId, request, sender]) => (
              <li
                key={requestId}
                className="flex flex-col gap-2 px-4 py-3 text-sm"
              >
                <span className="font-medium">
                  {t("line", {
                    channel: request.channel,
                    kind: request.kind,
                    waiting: request.waiting,
                  })}
                </span>
                <span className="text-muted-foreground">
                  <Instant value={DateTime.formatIso(request.receivedAt)} />
                  {" · "}
                  <code className="font-mono">{requestId}</code>
                </span>
                {sender === null ? null : (
                  <span>
                    {t("sender", {
                      contract: sender.contract ?? "",
                      email: sender.email,
                      hasContract: String(sender.contract !== null),
                      name: sender.name,
                    })}
                  </span>
                )}
                {request.why === null ? null : (
                  <span>{t("why", { why: request.why })}</span>
                )}
                {request.waiting === "staff" || request.waiting === "link" ? (
                  <ContractRequestActions
                    requestId={requestId}
                    customerId={request.customerId}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
};

export default ContractRequestsPage;
