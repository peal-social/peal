import { DateTime } from "effect";
import { useTranslations } from "next-intl";
import type { Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import type { Overseen } from "peal-domain-webhooks/Endpoint/Oversight.view";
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

/**
 * A workspace's webhook endpoints as staff see them (the webhooks model's
 * `Oversight`): the host each delivers to, never its whole address, its
 * headers or its secret; whether it is on, and why not.
 */
export const EndpointsView = ({
  endpoints,
}: {
  readonly endpoints: readonly Overseen[];
}) => {
  const t = useTranslations("Staff.workspace");

  if (endpoints.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("noWebhook")}</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("webhookColumns.host")}</TableHead>
          <TableHead>{t("webhookColumns.state")}</TableHead>
          <TableHead>{t("webhookColumns.events")}</TableHead>
          <TableHead>{t("webhookColumns.socialAccounts")}</TableHead>
          <TableHead>{t("webhookColumns.changed")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {endpoints.map((endpoint) => (
          <TableRow key={endpoint.endpointId}>
            <TableCell>{endpoint.host}</TableCell>
            <TableCell>
              {t("webhookState", {
                state:
                  endpoint.status._tag === "Enabled"
                    ? "enabled"
                    : endpoint.status.reason,
              })}
              {endpoint.status._tag === "Disabled" ? (
                <span className="text-muted-foreground block text-sm">
                  <Instant value={DateTime.formatIso(endpoint.status.at)} />
                </span>
              ) : null}
            </TableCell>
            <TableCell>{endpoint.eventTypes}</TableCell>
            <TableCell>{endpoint.socialAccounts}</TableCell>
            <TableCell>
              <Instant value={DateTime.formatIso(endpoint.updatedAt)} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

// How the last attempt of a delivery ended: the receiver's status code,
// or why no answer came. Never what the receiver answered.
const LastAttempt = ({ row }: { readonly row: Row }) => {
  const t = useTranslations("Staff.workspace");
  const last = row.attempts.at(-1);

  if (last === undefined) {
    return <span className="text-muted-foreground">–</span>;
  }

  return last.outcome._tag === "Answered" ? (
    <code className="font-mono">{last.outcome.status}</code>
  ) : (
    t("unanswered", { reason: last.outcome.reason })
  );
};

/**
 * A page of a workspace's deliveries, newest first (the webhooks model's
 * staff `Deliveries`): the event sent to which endpoint, its attempts and
 * where it stands, then the page's link to the next (`next`), so this
 * view needs no router.
 */
export const DeliveriesView = ({
  deliveries,
  hosts,
  next,
}: {
  readonly deliveries: readonly Row[];
  /** Each endpoint's host, by id, from the workspace's oversight. */
  readonly hosts: Readonly<Record<string, string>>;
  /** The link to the next page, when there is one. */
  readonly next: ReactNode;
}) => {
  const t = useTranslations("Staff.workspace");

  if (deliveries.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("noDelivery")}</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("deliveryColumns.at")}</TableHead>
            <TableHead>{t("deliveryColumns.event")}</TableHead>
            <TableHead>{t("deliveryColumns.endpoint")}</TableHead>
            <TableHead>{t("deliveryColumns.status")}</TableHead>
            <TableHead>{t("deliveryColumns.attempts")}</TableHead>
            <TableHead>{t("deliveryColumns.last")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {deliveries.map((delivery) => (
            <TableRow key={`${delivery.deliveryId}:${delivery.run}`}>
              <TableCell>
                <Instant value={DateTime.formatIso(delivery.createdAt)} />
              </TableCell>
              <TableCell>
                <code className="font-mono">{delivery.type}</code>
              </TableCell>
              <TableCell>
                {hosts[delivery.endpointId] ?? (
                  <code className="font-mono">{delivery.endpointId}</code>
                )}
              </TableCell>
              <TableCell>
                {t("deliveryStatus", { status: delivery.status })}
                {delivery.reason === null ? null : (
                  <span className="text-muted-foreground block text-sm">
                    {t("deliveryReason", { reason: delivery.reason })}
                  </span>
                )}
              </TableCell>
              <TableCell>{delivery.attempts.length}</TableCell>
              <TableCell>
                <LastAttempt row={delivery} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {next}
    </div>
  );
};
