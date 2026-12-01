import { DateTime, Effect, Schema, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { orderConsentVersion } from "peal-contract/billing-plans";
import type { SpendGroup } from "peal-domain-billing/Meter";
import {
  CalendarMonth,
  monthOf,
  PeriodId,
  periodId,
} from "peal-domain-billing/Period/Period.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { BillingApi, inWorkspace } from "#api/domain.ts";
import { callRoute } from "#api/server-route.ts";
import type { RouteBody, RouteRefused } from "#api/server-route.ts";

// The billing model as the billing page reads and changes it: where the
// workspace's customer stands and its usage this month (its views, live),
// its spend caps (a command), and the two routes the server keeps for the
// payment provider (peal-server's `Billing/BillingRoutes.ts`): checkout,
// which places the order, and the billing portal. The customer is the
// paying workspace: a workspace bills itself until the billing model says
// another pays for it.

/** What reads the billing again once a change of this tab's lands. */
export const billingChanged = (workspaceId: string): readonly string[] => [
  `billing:${workspaceId}`,
];

/** Where the customer paying as this workspace stands, live. */
export const standingAtom = Atom.family((customerId: string) => {
  const key = WorkspaceId.make(customerId);

  return liveView({
    follow: Stream.unwrap(
      BillingApi.Client.pipe(
        Effect.map((billing) =>
          billing.Standing.watch(key, inWorkspace(customerId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: billingChanged(customerId),
    read: BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        billing.Standing.get(key, inWorkspace(customerId))
      )
    ),
  });
});

/** The id of the customer's usage of the month `at` falls in (UTC). */
export const periodOfMonth = (customerId: string, at: DateTime.Utc): string =>
  periodId(WorkspaceId.make(customerId), monthOf(at));

/** The customer's usage of one month, meter by meter, live. */
export const usageAtom = Atom.family((key: string) => {
  const [customerId = "", month = ""] = key.split(" ");
  const period = PeriodId.make(month);

  return liveView({
    follow: Stream.unwrap(
      BillingApi.Client.pipe(
        Effect.map((billing) =>
          billing.Usage.watch(period, inWorkspace(customerId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: billingChanged(customerId),
    read: BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        billing.Usage.get(period, inWorkspace(customerId))
      )
    ),
  });
});

/** The key of a customer's usage this month. */
export const thisMonthKey = (customerId: string): string =>
  `${customerId} ${periodOfMonth(customerId, DateTime.nowUnsafe())}`;

/**
 * Which customer pays for the workspace, live: the paying workspace's id,
 * or null while billing has billed it to none (it then pays for itself).
 */
export const billedAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      BillingApi.Client.pipe(
        Effect.map((billing) =>
          billing.Billed.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state?.customerId ?? null)),
    keys: billingChanged(workspaceId),
    read: BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        billing.Billed.get(key, inWorkspace(workspaceId))
      ),
      Effect.map((billed) => billed?.customerId ?? null)
    ),
  });
});

/** The customer that pays for `workspaceId`: another workspace, or itself. */
export const payerOf = (
  workspaceId: string,
  customerId: string | null
): string => customerId ?? workspaceId;

/**
 * Whether this server bills, and its rate card: `Unmetered` on a server
 * without a payment provider, where nothing is limited. Read once.
 */
export const pricesAtom = Atom.family((workspaceId: string) =>
  domainRuntime.atom(
    BillingApi.Client.pipe(
      Effect.flatMap((billing) => billing.Prices({}, inWorkspace(workspaceId)))
    )
  )
);

/** The customer's account-days of one month (`<customer> <period>`), live. */
export const accountDaysAtom = Atom.family((key: string) => {
  const [customerId = "", month = ""] = key.split(" ");
  const period = PeriodId.make(month);

  return liveView({
    follow: Stream.unwrap(
      BillingApi.Client.pipe(
        Effect.map((billing) =>
          billing.AccountDays.watch(period, inWorkspace(customerId))
        )
      )
    ).pipe(Stream.map(({ state }) => state?.accountDays ?? 0)),
    keys: billingChanged(customerId),
    read: BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        billing.AccountDays.get(period, inWorkspace(customerId))
      ),
      Effect.map((days) => days?.accountDays ?? 0)
    ),
  });
});

/** The months before this one the history lists, newest first. */
export const historyMonths = 6;

/** The `YYYY-MM` of the `historyMonths` months before the one `now` falls in, newest first. */
export const pastMonthsOf = (now: DateTime.Utc): readonly string[] =>
  Array.from({ length: historyMonths }, (_, index) =>
    monthOf(DateTime.subtract(now, { months: index + 1 }))
  );

/** One past month as the history lists it. */
export interface PastMonth {
  readonly month: string;
  readonly accountDays: number;
  /** What its meters billed past what was included, in cents. */
  readonly charge: number;
}

/**
 * The customer's months before this one, newest first: the account-days
 * its peaks made and what its meters billed. A month never read is zero.
 */
export const historyAtom = Atom.family((customerId: string) =>
  domainRuntime
    .atom(
      BillingApi.Client.pipe(
        Effect.flatMap((billing) =>
          Effect.forEach(
            pastMonthsOf(DateTime.nowUnsafe()),
            (month) => {
              const period = periodId(
                WorkspaceId.make(customerId),
                CalendarMonth.make(month)
              );

              return Effect.all({
                days: billing.AccountDays.get(period, inWorkspace(customerId)),
                usage: billing.Usage.get(period, inWorkspace(customerId)),
              }).pipe(
                Effect.map(({ days, usage }): PastMonth => ({
                  accountDays: days?.accountDays ?? 0,
                  charge: usage?.charge ?? 0,
                  month,
                }))
              );
            },
            { concurrency: 3 }
          )
        )
      )
    )
    .pipe(Atom.withReactivity(billingChanged(customerId)))
);

/** Sets a spend cap of the paying workspace, in cents; sent once. */
export const setSpendCap = domainRuntime.fn(
  (input: {
    readonly customerId: string;
    readonly group: SpendGroup;
    readonly cents: number;
    readonly commandId?: string;
  }) =>
    BillingApi.Client.pipe(
      Effect.flatMap((billing) =>
        sendOnce(
          (commandId) =>
            billing.SetSpendCap(
              {
                cents: input.cents,
                customerId: WorkspaceId.make(input.customerId),
                group: input.group,
              },
              { ...inWorkspace(input.customerId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(billingChanged(input.customerId)))
);

const AddressSchema = Schema.Struct({ url: Schema.String });

const post = (
  path: string,
  workspaceId: string,
  body: RouteBody
): Effect.Effect<string, RouteRefused> =>
  callRoute({ body, path, workspaceId }, AddressSchema).pipe(
    Effect.map(({ url }) => url)
  );

/**
 * Places the order of per-account pricing and opens the provider's
 * checkout, with the words of the order box the member ticked: answers the
 * checkout's address. Back on `returnUrl` with `?checkout=done` once paid.
 */
export const openCheckout = (request: {
  readonly workspaceId: string;
  readonly returnUrl: string;
  readonly locale: "en" | "fr";
}) =>
  post("/api/billing/checkout", request.workspaceId, {
    cancelUrl: request.returnUrl,
    consentVersion: orderConsentVersion,
    customerId: request.workspaceId,
    locale: request.locale,
    successUrl: `${request.returnUrl}?checkout=done`,
  });

/** Opens the provider's billing portal: its overview, or the payment method. */
export const openPortal = (request: {
  readonly workspaceId: string;
  readonly flow: "overview" | "paymentMethod";
  readonly returnUrl: string;
}) =>
  post("/api/billing/portal", request.workspaceId, {
    customerId: request.workspaceId,
    flow: request.flow,
    returnUrl: request.returnUrl,
  });

/** The billing catalogue's words for a refusal of the payment routes. */
export const paymentErrorOf = (
  tag: string
): "alreadySubscribed" | "consentChanged" | "forbidden" | "generic" | "off" => {
  switch (tag) {
    case "AlreadySubscribed": {
      return "alreadySubscribed";
    }

    case "ConsentOutdated": {
      return "consentChanged";
    }

    case "MissingPermission":
    case "NotBillingWorkspace":
    case "PersonRequired":
    case "SecondStepRequired": {
      return "forbidden";
    }

    // A server that does not bill has no such route.
    case "BillingOff":
    case "NotFound": {
      return "off";
    }

    default: {
      return "generic";
    }
  }
};
