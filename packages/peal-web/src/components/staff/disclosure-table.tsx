import { DateTime } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import type { RequestRow } from "peal-domain-legal/Request/RequestIndex";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "peal-ui/components/table";

import { Instant } from "#components/staff/instant.tsx";

// What a request asked about: the kind of identifier, and the identifier.
const Subject = ({ subject }: { readonly subject: RequestRow["subject"] }) => {
  const t = useTranslations("Staff.legal.past");
  const [named] = Object.entries(subject);

  if (named === undefined) {
    return null;
  }

  const [kind, identifier] = named;

  return (
    <span className="flex flex-col gap-1">
      <span className="text-muted-foreground text-sm">
        {t("subject", { kind })}
      </span>
      <code className="font-mono break-all">{identifier}</code>
    </span>
  );
};

// The period of the connections a request named, if it named one, in the
// UTC days it was entered in.
const Period = ({ row }: { readonly row: RequestRow }) => {
  const t = useTranslations("Staff.legal.past");
  const format = useFormatter();

  if (row.since === null && row.until === null) {
    return null;
  }

  const day = (instant: DateTime.Utc) =>
    format.dateTime(DateTime.toDateUtc(instant), {
      dateStyle: "medium",
      timeZone: "UTC",
    });

  return (
    <span className="text-muted-foreground block text-sm">
      {t("period", {
        since: row.since === null ? t("open") : day(row.since),
        until: row.until === null ? t("now") : day(row.until),
      })}
    </span>
  );
};

// How much an answer returned, once the model counted it.
const Returned = ({ row }: { readonly row: RequestRow }) => {
  const t = useTranslations("Staff.legal.past");

  return row.accounts === null ? (
    <span className="text-muted-foreground">{t("notCounted")}</span>
  ) : (
    t("returned", {
      connections: row.connections ?? 0,
      held: row.accounts,
    })
  );
};

/**
 * The answers given to legal requests, newest first, as the legal model's
 * `Requests` lists them: what was asked, by whom and on what grounds, and
 * how much it returned, never the data.
 */
export const DisclosureTable = ({
  rows,
}: {
  readonly rows: readonly RequestRow[];
}) => {
  const t = useTranslations("Staff.legal.past");

  if (rows.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("empty")}</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.at")}</TableHead>
          <TableHead>{t("columns.staff")}</TableHead>
          <TableHead>{t("columns.authority")}</TableHead>
          <TableHead>{t("columns.legalBasis")}</TableHead>
          <TableHead>{t("columns.subject")}</TableHead>
          <TableHead>{t("columns.covers")}</TableHead>
          <TableHead>{t("columns.returned")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.requestId}>
            <TableCell>
              <Instant value={DateTime.formatIso(row.answeredAt)} />
            </TableCell>
            <TableCell>
              <code className="font-mono">{row.staffId}</code>
            </TableCell>
            <TableCell className="whitespace-normal">
              {row.authority}
              <span className="text-muted-foreground block text-sm">
                {row.reference}
              </span>
            </TableCell>
            <TableCell className="whitespace-normal">
              {row.legalBasis}
            </TableCell>
            <TableCell>
              <Subject subject={row.subject} />
            </TableCell>
            <TableCell className="whitespace-normal">
              {row.covers.map((cover) => t("cover", { cover })).join(", ")}
              <Period row={row} />
            </TableCell>
            <TableCell className="whitespace-normal">
              <Returned row={row} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};
