import { DateTime, Effect, Option, Schema } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { LogStatus, Row } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { Overseen } from "peal-domain-webhooks/Endpoint/Oversight.view";
import { buttonVariants } from "peal-ui/components/button";

import { staffQuery, staffView } from "#api/staff.ts";
import { FreeTierActions } from "#components/staff/free-tier-actions.tsx";
import { Instant } from "#components/staff/instant.tsx";
import { Fact, Section } from "#components/staff/section.tsx";
import { StaffEntriesView } from "#components/staff/staff-entries.tsx";
import {
  DeliveriesView,
  EndpointsView,
} from "#components/staff/workspace-webhooks.tsx";
import { Link, redirect } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { afterOf, nextPageHref } from "#staff/paging.ts";
import { customerOf, staffEntries, workspaceOf } from "#staff/reads.ts";
import { staffRead } from "#staff/server.ts";

const Oversight = Schema.Struct({
  endpoints: Schema.Record(Schema.String, Overseen),
});

const DeliveriesPage = Schema.Struct({
  cursor: Schema.NullOr(Schema.String),
  entries: Schema.Array(Row),
});

const decodeStatus = Schema.decodeUnknownOption(LogStatus);

// What staff read and do of one workspace, by its id (or a slug it holds
// or held, which leads to its id), when it asks for help: its name, slug
// and members (the access model's staff Api), its customer and free tier
// (billing's), its webhook endpoints by host and status and its
// deliveries without what the receivers answered (the webhooks'), and
// what staff did to it (the staff's audit log). The server has no staff
// read of a workspace's channels, posts or short links yet.
const WorkspacePage = async ({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/workspaces/[workspaceId]">) => {
  const { locale, workspaceId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const search = await searchParams;
  const after = afterOf(search["after"]);
  const status = decodeStatus(search["status"]).pipe(Option.getOrUndefined);

  // Only one status's deliveries, when the address names one.
  const input =
    status === undefined ? { workspaceId } : { status, workspaceId };

  const { customer, deliveries, done, oversight, workspace } = await staffRead(
    (target) =>
      Effect.all({
        customer: customerOf(target, workspaceId),
        done: staffEntries(target, { targetId: workspaceId }, undefined),
        workspace: workspaceOf(target, { workspaceId }).pipe(
          Effect.flatMap((found) =>
            found === null
              ? workspaceOf(target, { slug: workspaceId })
              : Effect.succeed(found)
          )
        ),
        deliveries: staffQuery(target, {
          after,
          input,
          model: "webhooks",
          name: "Deliveries",
          success: DeliveriesPage,
          take: 25,
        }),
        oversight: staffView(target, {
          key: workspaceId,
          model: "webhooks",
          name: "Oversight",
          state: Oversight,
        }),
      })
  );

  // A slug leads to the workspace's own page, by its id.
  if (workspace !== null && workspace.workspaceId !== workspaceId) {
    redirect({
      href: `/admin/workspaces/${encodeURIComponent(workspace.workspaceId)}`,
      locale,
    });
  }

  const endpoints = Object.values(oversight?.endpoints ?? {});

  const hosts = Object.fromEntries(
    endpoints.map(({ endpointId, host }) => [endpointId, host])
  );

  const t = await getTranslations("Staff.workspace");
  const billing = await getTranslations("Staff.billingAccounts");

  const pathname = `/admin/workspaces/${encodeURIComponent(workspaceId)}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div>
          <Link
            href="/admin/workspaces"
            className={buttonVariants({ size: "sm", variant: "link" })}
          >
            {t("back")}
          </Link>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">
          <code className="font-mono">{workspaceId}</code>
        </h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <Section title={t("accessTitle")} description={t("accessHint")}>
        {workspace?._tag === "Active" ? (
          <div className="flex flex-col gap-4">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact label={t("name")}>{workspace.name}</Fact>
              <Fact label={t("slug")}>
                <code className="font-mono">{workspace.slug}</code>
              </Fact>
              <Fact label={t("twoStep")}>
                {t("twoStepValue", {
                  required: String(workspace.twoStepRequired),
                })}
              </Fact>
              <Fact label={t("invitations")}>{workspace.invitations}</Fact>
            </dl>
            <ul className="divide-y rounded-md border">
              {Object.entries(workspace.members).map(([userId, role]) => (
                <li
                  key={userId}
                  className="flex justify-between gap-2 px-4 py-2 text-sm"
                >
                  <Link
                    href={`/admin/users/${encodeURIComponent(userId)}`}
                    className="font-mono underline underline-offset-4"
                  >
                    {userId}
                  </Link>
                  <span className="text-muted-foreground">
                    {t("role", { role })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {workspace === null ? t("notFound") : t("deleted")}
          </p>
        )}
      </Section>
      <Section title={t("customerTitle")} description={t("customerHint")}>
        {customer === null || !customer.opened ? (
          <p className="text-muted-foreground text-sm">{t("noCustomer")}</p>
        ) : (
          <dl className="grid gap-4 sm:grid-cols-3">
            <Fact label={t("plan")}>
              {t("planValue", {
                plan: customer.plan,
                standing: customer.standing,
              })}
            </Fact>
            <Fact label={t("paidFor")}>{customer.workspaces.join(", ")}</Fact>
            <Fact label={t("places")}>{customer.places}</Fact>
            {customer.lastFreeTierChange === null ? null : (
              <Fact label={t("lastFreeTierChange")}>
                {t("freeTierChangedBy", {
                  by: customer.lastFreeTierChange.by,
                  freeTier: String(customer.lastFreeTierChange.freeTier),
                })}{" "}
                <Instant
                  value={DateTime.formatIso(customer.lastFreeTierChange.at)}
                />
                {": "}
                {customer.lastFreeTierChange.reason}
              </Fact>
            )}
          </dl>
        )}
      </Section>
      <Section title={t("webhooksTitle")} description={t("webhooksHint")}>
        <EndpointsView endpoints={endpoints} />
      </Section>
      <Section title={t("deliveriesTitle")} description={t("deliveriesHint")}>
        <DeliveriesView
          deliveries={deliveries.entries}
          hosts={hosts}
          next={
            deliveries.cursor === null ? null : (
              <div>
                <Link
                  href={nextPageHref(pathname, deliveries.cursor, { status })}
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("nextDeliveries")}
                </Link>
              </div>
            )
          }
        />
      </Section>
      <Section title={billing("requireTitle")} description={t("freeTierHint")}>
        <FreeTierActions
          freeTier={
            customer === null || !customer.opened ? null : customer.freeTier
          }
          workspaceId={workspaceId}
        />
      </Section>
      <Section title={t("auditTitle")} description={t("auditHint")}>
        <StaffEntriesView entries={done.entries} />
      </Section>
    </div>
  );
};

export default WorkspacePage;
