"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateTime, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowDescription,
} from "peal-ui/components/settings";
import { useState } from "react";

import { refusalOfResult } from "#api/refusals.ts";
import { auditPageAtom, auditPageKey } from "#audit-logs/atoms.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { InTimeZone } from "#components/notices/in-time-zone.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import { browserTimeZone } from "#posts/zoned-time.ts";

/** One line of the audit log, as the list shows it. */
export interface AuditEntry {
  readonly id: string;
  readonly occurredAt: DateTime.Utc;
  readonly action: string;
  readonly result: "failure" | "success";
  readonly reason: string | null;
  readonly surface: string;
  readonly actor: { readonly type: "apiKey" | "user"; readonly id: string };
  readonly targets: readonly { readonly type: string; readonly id: string }[];
}

/**
 * One entry: what was done (`shortLinks.chooseDefault`), by whom (a
 * member or a key, by id), through which surface, when, what it acted on,
 * and a failure's reason.
 */
export const AuditEntryRow = ({ entry }: { readonly entry: AuditEntry }) => {
  const t = useTranslations("AuditLog");
  const format = useFormatter();

  return (
    <li className="flex flex-wrap items-start gap-4 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <code className="font-mono text-sm">{entry.action}</code>
        <span className="text-muted-foreground text-sm">
          {t("by", { actor: entry.actor.type, id: entry.actor.id })}
        </span>
        {entry.targets.length === 0 ? null : (
          <span className="text-muted-foreground font-mono text-xs">
            {entry.targets.map(({ id, type }) => `${type}:${id}`).join(" ")}
          </span>
        )}
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className="flex items-center gap-2">
          <Badge variant="outline">
            {t("surface", { surface: entry.surface })}
          </Badge>
          <Badge
            variant={entry.result === "success" ? "secondary" : "destructive"}
          >
            {entry.result === "success"
              ? t("success")
              : t("failure", { reason: entry.reason ?? "" })}
          </Badge>
        </span>
        <span className="text-muted-foreground text-sm tabular-nums">
          {format.dateTime(DateTime.toDate(entry.occurredAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </span>
      </div>
    </li>
  );
};

// One page of the log, and the way to the next.
const AuditPage = ({
  after,
  onNext,
  workspaceId,
}: {
  readonly after: string | null;
  readonly onNext: (cursor: string) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("AuditLog");
  const atom = auditPageAtom(auditPageKey(workspaceId, after));
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  if (AsyncResult.isFailure(result)) {
    const refusal = Option.getOrNull(refusalOfResult(result));

    return refusal?._tag === "Refused" &&
      refusal.key === "MissingPermission" ? (
      <SettingsCard>
        <SettingsRow>
          <SettingsRowDescription>{t("notAllowed")}</SettingsRowDescription>
        </SettingsRow>
      </SettingsCard>
    ) : (
      <SettingsLoadFailed onRetry={reload} />
    );
  }

  if (!AsyncResult.isSuccess(result)) {
    return <SettingsLoading />;
  }

  const { cursor, entries } = result.value;

  if (entries.length === 0 && after === null) {
    return (
      <SettingsCard>
        <SettingsRow>
          <SettingsRowDescription>{t("empty")}</SettingsRowDescription>
        </SettingsRow>
      </SettingsCard>
    );
  }

  return (
    <>
      <SettingsCard>
        <ul className="divide-y">
          {entries.map((entry) => (
            <AuditEntryRow key={entry.id} entry={entry} />
          ))}
        </ul>
      </SettingsCard>
      {cursor === null ? null : (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onNext(cursor);
            }}
          >
            {t("more")}
          </Button>
        </div>
      )}
    </>
  );
};

/**
 * The workspace's audit log, newest first, in the reader's time zone, once
 * the page has hydrated: every command its members and keys sent, kept 90
 * days. The audit logs model reads it to owners (audit-logs:read) and
 * tells anyone else so.
 */
export const AuditLog = ({ workspaceId }: { readonly workspaceId: string }) => {
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null]);

  if (!useHydrated()) {
    return <SettingsLoading />;
  }

  return (
    <InTimeZone timeZone={browserTimeZone()}>
      <div className="flex flex-col gap-4">
        {cursors.map((after, index) => (
          <AuditPage
            key={after ?? ""}
            after={after}
            workspaceId={workspaceId}
            onNext={(cursor) => {
              setCursors([...cursors.slice(0, index + 1), cursor]);
            }}
          />
        ))}
      </div>
    </InTimeZone>
  );
};
