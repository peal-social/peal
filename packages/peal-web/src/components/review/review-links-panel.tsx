"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Access } from "peal-domain-publishing/Review/Access";
import type { Access as AccessLevel } from "peal-domain-publishing/Review/Access";
import type { LinkEntry } from "peal-domain-publishing/Review/PostLinkList.view";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Label } from "peal-ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "peal-ui/components/select";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { linksAtom, linksKey, revokeLink } from "#review/api.ts";
import { failureOfExit, failureText } from "#review/failure-text.ts";
import { reviewAddress } from "#review/link-token.ts";
import { makeLink } from "#review/make-link.ts";

// How long a link works, in hours: a day, a week, two weeks, a month, 90
// days.
const lifetimes = [24, 168, 336, 720, 2160] as const;

/** A link just made: its address is shown once, never again. */
interface MadeLink {
  readonly linkId: string;
  readonly access: AccessLevel;
  readonly expiresAt: DateTime.Utc;
}

interface ReviewLinksPanelProps {
  /** Whether the member may make and revoke links (post:approve). */
  readonly canManage: boolean;
  readonly postId: string;
  readonly workspaceId: string;
}

/** Where a link stands now: working, or ended and why. */
export const linkStatusOf = (
  link: LinkEntry,
  now: DateTime.Utc
): "active" | "expired" | "revoked" => {
  if (link.closed !== null) {
    return link.closed;
  }

  return DateTime.isLessThan(now, link.expiresAt) ? "active" : "expired";
};

/** A post's links, oldest first, each with its state and a way to end it. */
export const LinksListView = ({
  canManage,
  links,
  now,
  onRevoke,
  pending,
}: {
  readonly canManage: boolean;
  readonly links: readonly LinkEntry[];
  readonly now: DateTime.Utc;
  readonly onRevoke: (linkId: string) => void;
  readonly pending: boolean;
}) => {
  const t = useTranslations("Review");
  const format = useFormatter();

  return links.length === 0 ? (
    <p className="text-muted-foreground text-sm">{t("links.empty")}</p>
  ) : (
    <ul className="flex flex-col gap-2">
      {links.map((link) => {
        const status = linkStatusOf(link, now);

        return (
          <li
            key={link.linkId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
          >
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant={status === "active" ? "default" : "outline"}>
                {t("links.status", { status })}
              </Badge>
              <span>{t("links.access", { access: link.access })}</span>
              <span className="text-muted-foreground text-xs">
                {t("links.until", {
                  until: format.dateTime(DateTime.toDate(link.expiresAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })}
              </span>
            </span>
            {canManage && status === "active" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                focusableWhenDisabled
                onClick={() => {
                  onRevoke(link.linkId);
                }}
              >
                {t("links.revoke")}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};

/**
 * The links that show the post to people without an account: making one,
 * whose address is shown once, and the list of those made, to revoke
 * them. The server draws the token and answers it once; the model knows a
 * link by its digest. Only a member who may make links reads them
 * (post:approve).
 */
export const ReviewLinksPanel = ({
  canManage,
  postId,
  workspaceId,
}: ReviewLinksPanelProps) => {
  const t = useTranslations("Review");
  const locale = useLocale();
  const format = useFormatter();
  const id = useId();
  const create = useAtomSet(makeLink, { mode: "promiseExit" });
  const revoke = useAtomSet(revokeLink, { mode: "promiseExit" });
  const [access, setAccess] = useState<AccessLevel>("comment");
  const [hours, setHours] = useState<(typeof lifetimes)[number]>(336);
  const query = linksAtom(linksKey(workspaceId, postId));
  const links = useAtomValue(query);
  const reload = useAtomRefresh(query);

  const [made, setMade] = useState<{
    readonly url: string;
    readonly link: MadeLink;
  } | null>(null);

  const [isPending, startTransition] = useTransition();

  const make = () => {
    startTransition(async () => {
      // Each try is another link: the server draws its token, and one whose
      // answer was lost is held by nobody, revoked from the list or left to
      // expire.
      const exit = await create({
        access,
        lifetimeHours: hours,
        postId,
        workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        const link: MadeLink = {
          access,
          expiresAt: exit.value.expiresAt,
          linkId: exit.value.linkId,
        };

        setMade({
          link,
          url: reviewAddress(window.location.origin, locale, exit.value.token),
        });
      } else {
        const failure = failureOfExit(exit);

        toast.error(
          failure === null ||
            failure._tag === "Unexpected" ||
            failure._tag === "Unavailable"
            ? t("links.createFailed")
            : `${t("links.createFailed")} ${failureText(t, failure)}`
        );
      }
    });
  };

  const end = (linkId: string) => {
    startTransition(async () => {
      const exit = await revoke({ linkId, workspaceId });

      if (Exit.isSuccess(exit)) {
        // Its address, if it is still shown, opens nothing now.
        setMade((current) =>
          current?.link.linkId === linkId ? null : current
        );
        toast.success(t("links.revoked"));
      } else {
        toast.error(t("links.revokeFailed"));
      }
    });
  };

  const listed = (() => {
    if (AsyncResult.isInitial(links)) {
      return null;
    }

    if (AsyncResult.isFailure(links)) {
      return (
        <Alert variant="destructive">
          <AlertDescription>
            <span className="flex flex-wrap items-center justify-between gap-2">
              {t("links.loadFailed")}
              <Button variant="outline" size="sm" onClick={reload}>
                {t("retry")}
              </Button>
            </span>
          </AlertDescription>
        </Alert>
      );
    }

    return (
      <LinksListView
        canManage={canManage}
        links={links.value}
        now={DateTime.nowUnsafe()}
        pending={isPending}
        onRevoke={end}
      />
    );
  })();

  const copy = async (url: string) => {
    await navigator.clipboard.writeText(url);
    toast.success(t("links.copied"));
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="font-medium">
          {t("links.title")}
        </h3>
        <p className="text-muted-foreground text-sm">
          {t("links.description")}
        </p>
      </div>
      {canManage ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-2">
            <Label id={`${id}-access`}>{t("links.accessLabel")}</Label>
            <Select
              value={access}
              disabled={isPending}
              onValueChange={(value) => {
                const chosen = Access.literals.find((level) => level === value);

                if (chosen !== undefined) {
                  setAccess(chosen);
                }
              }}
            >
              <SelectTrigger aria-labelledby={`${id}-access`}>
                <SelectValue>{t("links.access", { access })}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Access.literals.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t("links.access", { access: value })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label id={`${id}-lifetime`}>{t("links.lifetimeLabel")}</Label>
            <Select
              value={String(hours)}
              disabled={isPending}
              onValueChange={(value) => {
                const chosen = lifetimes.find(
                  (lifetime) => String(lifetime) === value
                );

                if (chosen !== undefined) {
                  setHours(chosen);
                }
              }}
            >
              <SelectTrigger aria-labelledby={`${id}-lifetime`}>
                <SelectValue>
                  {t("links.lifetime", { days: hours / 24 })}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {lifetimes.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {t("links.lifetime", { days: value / 24 })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button disabled={isPending} focusableWhenDisabled onClick={make}>
            {isPending ? t("links.creating") : t("links.create")}
          </Button>
        </div>
      ) : null}
      {made === null ? null : (
        <Alert>
          <AlertTitle>{t("links.madeTitle")}</AlertTitle>
          <AlertDescription>
            <span className="flex flex-col gap-2">
              <span>
                {t("links.madeDescription", {
                  access: made.link.access,
                  until: format.dateTime(DateTime.toDate(made.link.expiresAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })}
              </span>
              <code className="bg-muted rounded px-2 py-1 text-xs break-all">
                {made.url}
              </code>
              <span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void copy(made.url);
                  }}
                >
                  {t("links.copy")}
                </Button>
              </span>
            </span>
          </AlertDescription>
        </Alert>
      )}
      {canManage ? listed : null}
    </section>
  );
};
