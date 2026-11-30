"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import {
  SettingsCard,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
} from "peal-ui/components/settings";
import { Switch } from "peal-ui/components/switch";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { refusalOfResult } from "#api/refusals.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { RefusalLine } from "#components/refusal-line.tsx";
import { SettingsGroup } from "#components/settings/settings-group.tsx";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";
import {
  chooseDefault,
  clicksAtom,
  defaultAtom,
  linksPageAtom,
  linksPageKey,
} from "#short-links/links.ts";

// Whether the workspace's new posts shorten their links by default, read
// live; owners and admins change it (`mayChange`).
const DefaultRow = ({
  mayChange,
  workspaceId,
}: {
  readonly mayChange: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ShortLinks.settings");
  const atom = defaultAtom(workspaceId);
  const status = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const update = useAtomSet(chooseDefault, { mode: "promiseExit" });
  const [isPending, startTransition] = useTransition();
  const id = useId();

  if (AsyncResult.isFailure(status)) {
    return <SettingsLoadFailed onRetry={reload} />;
  }

  if (!AsyncResult.isSuccess(status)) {
    return <SettingsLoading />;
  }

  const change = (byDefault: boolean) => {
    startTransition(async () => {
      const exit = await update({ byDefault, workspaceId });

      if (Exit.isSuccess(exit)) {
        toast.success(t("saved"));
      } else {
        toast.error(t("saveFailed"));
      }
    });
  };

  return (
    <SettingsCard>
      <SettingsRow>
        <SettingsRowText>
          <SettingsRowLabel htmlFor={id}>{t("label")}</SettingsRowLabel>
          <SettingsRowDescription id={`${id}-hint`}>
            {mayChange ? t("hint") : t("readOnly")}
          </SettingsRowDescription>
        </SettingsRowText>
        <SettingsRowControl>
          <Switch
            id={id}
            checked={status.value?.byDefault ?? false}
            disabled={!mayChange || isPending}
            aria-describedby={`${id}-hint`}
            onCheckedChange={change}
          />
        </SettingsRowControl>
      </SettingsRow>
    </SettingsCard>
  );
};

// One link's clicks by UTC day, live, the latest first.
const LinkClicks = ({
  code,
  workspaceId,
}: {
  readonly code: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ShortLinks.list");
  const result = useAtomValue(clicksAtom(`${workspaceId} ${code}`));

  if (AsyncResult.isFailure(result)) {
    return <RefusalLine refusal={refusalOfExitOf(result)} />;
  }

  if (!AsyncResult.isSuccess(result)) {
    return <p className="text-muted-foreground text-sm">{t("loadingDays")}</p>;
  }

  const days = Object.entries(result.value?.days ?? {}).toSorted(([a], [b]) =>
    b.localeCompare(a)
  );

  return days.length === 0 ? (
    <p className="text-muted-foreground text-sm">{t("noClicks")}</p>
  ) : (
    <table className="w-full max-w-sm text-sm">
      <thead>
        <tr className="text-muted-foreground text-left">
          <th className="py-1 font-medium">{t("day")}</th>
          <th className="py-1 text-right font-medium">{t("clicks")}</th>
        </tr>
      </thead>
      <tbody>
        {days.map(([day, clicks]) => (
          <tr key={day}>
            <td className="py-1 tabular-nums">{day}</td>
            <td className="py-1 text-right tabular-nums">{clicks}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

// A failed read's refusal, as `RefusalLine` words it.
const refusalOfExitOf = <A, E>(result: AsyncResult.AsyncResult<A, E>) =>
  Option.getOrNull(refusalOfResult(result));

// One page of the workspace's links, and the way to the next.
const LinksPage = ({
  after,
  onNext,
  workspaceId,
}: {
  readonly after: string | null;
  readonly onNext: (cursor: string) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ShortLinks.list");
  const format = useFormatter();
  const atom = linksPageAtom(linksPageKey(workspaceId, after));
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const [open, setOpen] = useState<string | null>(null);

  if (AsyncResult.isFailure(result)) {
    const refusal = refusalOfExitOf(result);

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
          {entries.map((link) => (
            <li key={link.code} className="flex flex-col gap-3 px-4 py-3">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-sm font-medium">
                    {link.destination}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {t("made", {
                      date: format.dateTime(DateTime.toDate(link.createdAt), {
                        dateStyle: "medium",
                      }),
                    })}
                  </span>
                </div>
                {link.disabled ? (
                  <Badge variant="outline">{t("off")}</Badge>
                ) : null}
                <span className="text-sm tabular-nums">
                  {t("clicksCount", { count: link.clicks })}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={open === link.code}
                  onClick={() => {
                    setOpen(open === link.code ? null : link.code);
                  }}
                >
                  {open === link.code ? t("hideDays") : t("showDays")}
                </Button>
              </div>
              {open === link.code ? (
                <LinkClicks code={link.code} workspaceId={workspaceId} />
              ) : null}
            </li>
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

// Every page read so far, one after the other.
const Links = ({ workspaceId }: { readonly workspaceId: string }) => {
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null]);

  return (
    <div className="flex flex-col gap-4">
      {cursors.map((after, index) => (
        <LinksPage
          key={after ?? ""}
          after={after}
          workspaceId={workspaceId}
          onNext={(cursor) => {
            setCursors([...cursors.slice(0, index + 1), cursor]);
          }}
        />
      ))}
    </div>
  );
};

/**
 * The workspace's short links: the default for new posts, then its links
 * with their clicks over the last 30 days (UTC), each opening its clicks
 * by day, both live once the page has hydrated. The list needs
 * analytics:read, which the short links model checks.
 */
export const ShortLinksSettings = ({
  mayChange,
  workspaceId,
}: {
  readonly mayChange: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("ShortLinks.list");
  const settings = useTranslations("ShortLinks.settings");
  const hydrated = useHydrated();

  return (
    <>
      <SettingsGroup
        title={settings("title")}
        description={settings("description")}
      >
        {hydrated ? (
          <DefaultRow mayChange={mayChange} workspaceId={workspaceId} />
        ) : (
          <SettingsLoading />
        )}
      </SettingsGroup>
      <SettingsGroup title={t("title")} description={t("description")}>
        {hydrated ? <Links workspaceId={workspaceId} /> : <SettingsLoading />}
      </SettingsGroup>
    </>
  );
};
