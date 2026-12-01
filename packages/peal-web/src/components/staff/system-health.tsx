import { DateTime } from "effect";
import { useTranslations } from "next-intl";
import { Badge } from "peal-ui/components/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "peal-ui/components/table";

import { Instant } from "#components/staff/instant.tsx";
import { Fact, Section } from "#components/staff/section.tsx";
import { Link } from "#i18n/navigation.ts";
import type {
  PostsDue,
  RateCaller,
  RateLimits,
  ServerHealth,
} from "#staff/health.ts";

const iso = DateTime.formatIso;

type Waiting = PostsDue["soon"];

// A window's posts: when each is due, and its workspace.
const WaitingPosts = ({ waiting }: { readonly waiting: Waiting }) => {
  const t = useTranslations("Staff.system");

  if (waiting.posts.length === 0) {
    return null;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("dueColumns.at")}</TableHead>
          <TableHead>{t("dueColumns.workspace")}</TableHead>
          <TableHead>{t("dueColumns.post")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {waiting.posts.map((post) => (
          <TableRow key={post.postId}>
            <TableCell>
              <Instant value={iso(post.scheduledAt)} />
            </TableCell>
            <TableCell>
              <Link
                href={`/admin/workspaces/${encodeURIComponent(post.workspaceId)}`}
              >
                <code>{post.workspaceId}</code>
              </Link>
            </TableCell>
            <TableCell>
              <code>{post.postId}</code>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

/**
 * The server's health: whether it can serve, the release it runs, the
 * posts overdue and due within the hour in every workspace, Effect
 * Cluster's runners and the work they have waiting, and the crons.
 */
export const SystemHealthView = ({
  due,
  health,
}: {
  readonly due: PostsDue;
  readonly health: ServerHealth;
}) => {
  const t = useTranslations("Staff.system");
  const { cluster } = health;

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid gap-4 sm:grid-cols-4">
        <Fact label={t("database")}>
          {health.ready ? (
            <Badge variant="secondary">{t("ready")}</Badge>
          ) : (
            <Badge variant="destructive">{t("notReady")}</Badge>
          )}
        </Fact>
        <Fact label={t("release")}>{health.release ?? t("noRelease")}</Fact>
        <Fact label={t("overdue")}>
          {due.overdue.total > 0 ? (
            <Badge variant="destructive">{due.overdue.total}</Badge>
          ) : (
            due.overdue.total
          )}
        </Fact>
        <Fact label={t("checkedAt")}>
          <Instant value={health.checkedAt} />
        </Fact>
      </dl>
      <p className="text-muted-foreground text-sm">{t("overdueHint")}</p>
      {due.overdue.total === 0 ? null : (
        <Section title={t("overdueTitle")}>
          <WaitingPosts waiting={due.overdue} />
        </Section>
      )}
      <Section
        title={t("dueTitle")}
        description={t("dueTotal", { total: due.soon.total })}
      >
        <WaitingPosts waiting={due.soon} />
      </Section>
      <Section title={t("clusterTitle")} description={t("clusterDescription")}>
        {cluster.clustered ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              {t("runners", {
                healthy: cluster.runners.healthy,
                registered: cluster.runners.registered,
              })}
            </p>
            {cluster.work.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t("noWork")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("workColumns.entity")}</TableHead>
                    <TableHead>{t("workColumns.waiting")}</TableHead>
                    <TableHead>{t("workColumns.late")}</TableHead>
                    <TableHead>{t("workColumns.oldest")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {cluster.work.map((work) => (
                    <TableRow key={work.entityType}>
                      <TableCell>
                        <code>{work.entityType}</code>
                      </TableCell>
                      <TableCell>{work.waiting}</TableCell>
                      <TableCell>
                        {work.late > 0 ? (
                          <Badge variant="destructive">{work.late}</Badge>
                        ) : (
                          work.late
                        )}
                      </TableCell>
                      <TableCell>
                        {work.oldestDueAt === null ? (
                          "—"
                        ) : (
                          <Instant value={work.oldestDueAt} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">{t("notClustered")}</p>
        )}
      </Section>
      <Section title={t("cronsTitle")} description={t("cronsDescription")}>
        <ul className="divide-y rounded-md border">
          {health.crons.map((cron) => (
            <li
              key={cron.name}
              className="flex justify-between gap-2 px-4 py-2 text-sm"
            >
              <code>{cron.name}</code>
              <code className="text-muted-foreground">{cron.cron}</code>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
};

// A caller: its key, or its application and the person it acts for.
const CallerName = ({ caller }: { readonly caller: RateCaller }) => {
  const t = useTranslations("Staff.rateLimits");

  if (caller.kind === "key") {
    return t("key", { keyId: caller.keyId ?? "" });
  }

  if (caller.kind === "other") {
    return t("other");
  }

  return (
    <>
      {t("application", { clientId: caller.clientId ?? "" })}
      {caller.userId === null ? null : (
        <>
          {" · "}
          <Link href={`/admin/users/${encodeURIComponent(caller.userId)}`}>
            <code>{caller.userId}</code>
          </Link>
        </>
      )}
    </>
  );
};

/**
 * The public API's rate limits: what this server allows a minute, the
 * rate card's limit without a payment method, and the busiest callers of
 * the last minutes, by key or by application and person.
 */
export const RateLimitsView = ({ limits }: { readonly limits: RateLimits }) => {
  const t = useTranslations("Staff.rateLimits");

  return (
    <div className="flex flex-col gap-6">
      <dl className="grid gap-4 sm:grid-cols-3">
        <Fact label={t("perMinute")}>{limits.perMinute}</Fact>
        <Fact label={t("withoutPaymentMethod")}>
          {limits.withoutPaymentMethod}
        </Fact>
        <Fact label={t("since")}>
          <Instant value={limits.since} />
        </Fact>
      </dl>
      <Section title={t("callersTitle")} description={t("callersDescription")}>
        {limits.callers.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.caller")}</TableHead>
                <TableHead>{t("columns.minute")}</TableHead>
                <TableHead>{t("columns.count")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {limits.callers.map((caller) => (
                <TableRow
                  key={`${caller.kind}:${caller.keyId ?? caller.clientId ?? ""}:${caller.userId ?? ""}:${caller.minute}`}
                >
                  <TableCell>
                    <CallerName caller={caller} />
                  </TableCell>
                  <TableCell>
                    <Instant value={caller.minute} />
                  </TableCell>
                  <TableCell>
                    {caller.overLimit ? (
                      <Badge variant="destructive">
                        {t("overLimit", { count: caller.count })}
                      </Badge>
                    ) : (
                      caller.count
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>
    </div>
  );
};
