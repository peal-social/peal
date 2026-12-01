import { DateTime } from "effect";
import { useTranslations } from "next-intl";
import type { Connection } from "peal-domain-legal/Journal/Connection";
import type {
  DisclosedAccount,
  Disclosure,
} from "peal-domain-legal/Request/Disclosure";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "peal-ui/components/table";
import type { ReactNode } from "react";

import { Instant } from "#components/staff/instant.tsx";
import { Fact } from "#components/staff/section.tsx";

// A category the request did not ask for: nothing of it was read out.
const NotCovered = () => {
  const t = useTranslations("Staff.legal.answer");

  return <span className="text-muted-foreground">{t("notCovered")}</span>;
};

// A covered list, which may hold nothing: emptied after its year, or never
// there.
const Listed = ({
  children,
  empty,
}: {
  readonly children: readonly ReactNode[];
  readonly empty: string;
}) =>
  children.length === 0 ? (
    <span className="text-muted-foreground">{empty}</span>
  ) : (
    <ul className="flex flex-col gap-1">{children}</ul>
  );

// What a request got of one closed account.
const HeldAccount = ({ account }: { readonly account: DisclosedAccount }) => {
  const t = useTranslations("Staff.legal.answer");

  return (
    <li className="rounded-lg border p-4">
      <dl className="grid gap-4 sm:grid-cols-2">
        <Fact label={t("userId")}>
          <code className="font-mono">{account.userId}</code>
        </Fact>
        <Fact label={t("closedAt")}>
          <Instant value={DateTime.formatIso(account.closedAt)} />
        </Fact>
        <Fact label={t("identity")}>
          {account.identity === null ? (
            <NotCovered />
          ) : (
            <span className="flex flex-col gap-1">
              <span>{account.identity.name}</span>
              <span>{account.identity.email}</span>
            </span>
          )}
        </Fact>
        <Fact label={t("signIn")}>
          {account.identifiers === null ? (
            <NotCovered />
          ) : (
            <Listed empty={t("noneKept")}>
              {account.identifiers.map(({ accountId, provider }) => (
                <li key={`${provider}:${accountId}`}>
                  {provider} <code className="font-mono">{accountId}</code>
                </li>
              ))}
            </Listed>
          )}
        </Fact>
        <Fact label={t("payments")}>
          {account.payments === null ? (
            <NotCovered />
          ) : (
            <Listed empty={t("noneKept")}>
              {account.payments.map((customer) => (
                <li key={customer}>
                  <code className="font-mono">{customer}</code>
                </li>
              ))}
            </Listed>
          )}
        </Fact>
      </dl>
    </li>
  );
};

// A value that may be missing from a connection.
const Cell = ({ value }: { readonly value: string | null }) =>
  value === null ? (
    <span className="text-muted-foreground">–</span>
  ) : (
    <code className="font-mono">{value}</code>
  );

const Connections = ({
  connections,
}: {
  readonly connections: readonly Connection[];
}) => {
  const t = useTranslations("Staff.legal.answer");

  if (connections.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">{t("noConnections")}</p>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.at")}</TableHead>
          <TableHead>{t("columns.ipAddress")}</TableHead>
          <TableHead>{t("columns.protocol")}</TableHead>
          <TableHead>{t("columns.access")}</TableHead>
          <TableHead>{t("columns.userId")}</TableHead>
          <TableHead>{t("columns.apiKeyId")}</TableHead>
          <TableHead>{t("columns.impersonatedBy")}</TableHead>
          <TableHead>{t("columns.workspaceId")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {connections.map((connection) => (
          <TableRow key={connection.id}>
            <TableCell>
              <Instant value={DateTime.formatIso(connection.at)} />
            </TableCell>
            <TableCell>
              <Cell value={connection.address} />
            </TableCell>
            <TableCell>{connection.protocol}</TableCell>
            <TableCell>
              {t("signedInWith", { way: connection.signedInWith })}
            </TableCell>
            <TableCell>
              <Cell value={connection.userId} />
            </TableCell>
            <TableCell>
              <Cell value={connection.keyId} />
            </TableCell>
            <TableCell>
              <Cell value={connection.impersonatedBy} />
            </TableCell>
            <TableCell>
              <Cell value={connection.workspaceId} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

/**
 * What a legal request got, once recorded: the record's id, the closed
 * accounts the subject names and the connections that made content, each
 * category only where the request covered it. What it did not cover reads
 * "Not covered by this request": the server sent none of it.
 */
export const LegalAnswerView = ({
  answer,
}: {
  readonly answer: Disclosure;
}) => {
  const t = useTranslations("Staff.legal.answer");

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm">
        {t("recorded")} <code className="font-mono">{answer.requestId}</code>,{" "}
        <Instant value={DateTime.formatIso(answer.answeredAt)} />
      </p>
      <section className="flex flex-col gap-3">
        <h3 className="font-medium">{t("held")}</h3>
        {answer.accounts.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noHeld")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {answer.accounts.map((account) => (
              <HeldAccount
                key={`${account.userId}:${DateTime.formatIso(account.closedAt)}`}
                account={account}
              />
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="font-medium">{t("connections")}</h3>
        {answer.connections === null ? (
          <p className="text-sm">
            <NotCovered />
          </p>
        ) : (
          <Connections connections={answer.connections} />
        )}
      </section>
    </div>
  );
};
