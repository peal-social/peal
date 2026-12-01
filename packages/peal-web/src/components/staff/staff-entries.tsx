import { DateTime } from "effect";
import { useTranslations } from "next-intl";
import type { StaffRow } from "peal-domain-audit-logs/Staff/StaffIndex";
import type { ReactNode } from "react";

import { Instant } from "#components/staff/instant.tsx";

/**
 * The staff's audit log, newest first: when, who, what was done to what,
 * how it ended and the reason they gave. `next` is the link to older
 * entries, if any.
 */
export const StaffEntriesView = ({
  entries,
  next = null,
}: {
  readonly entries: readonly StaffRow[];
  readonly next?: ReactNode;
}) => {
  const t = useTranslations("Staff.audit");

  if (entries.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("empty")}</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <ul className="divide-y rounded-md border">
        {entries.map((entry) => (
          <li key={entry.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
            <span className="flex flex-wrap items-baseline gap-x-2">
              <code className="font-mono">{entry.action}</code>
              <span className="text-muted-foreground">
                {entry.refusal === null
                  ? t("result", { result: entry.result })
                  : t("refusal", { refusal: entry.refusal })}
              </span>
            </span>
            <span className="text-muted-foreground">
              <Instant value={DateTime.formatIso(entry.occurredAt)} />
              {" · "}
              {t("by", { staffId: entry.staffId })}
              {entry.targets.length === 0
                ? null
                : ` · ${entry.targets.map(({ id, type }) => `${type} ${id}`).join(", ")}`}
            </span>
            {entry.reason === null ? null : <span>{entry.reason}</span>}
          </li>
        ))}
      </ul>
      {next}
    </div>
  );
};
