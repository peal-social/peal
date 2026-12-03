import * as DateTime from "effect/DateTime";
import { type CalendarDay, instantOf } from "peal-domain-shared/CalendarDay";

/**
 * How long Peal keeps what the law has a host keep so that whoever
 * contributed content can be identified (loi n° 2004-575 du 21 juin 2004,
 * art. 6, V, A; décret n° 2021-1362 du 20 octobre 2021). Each period is the
 * one the privacy policy publishes, from the data-processing registry
 * (`peal-contract/data-processing`, `retentionPeriods`), named here after
 * its entry:
 *
 * - `identity` (`legalIdentity`): the civil identity of a closed account,
 *   its name and email address, 5 years after the contract ends, which
 *   closing the account does (décret, art. 2);
 * - `account` (`legalAccount`): the identifiers it signed in with (never a
 *   password or what checks one: CE, 30 June 2023, n° 459724) and the
 *   references of its payments, 1 year after it closes (art. 3 and 4);
 * - `connections` (`legalConnections`): the address, protocol and sign-in of
 *   each connection that created, changed or deleted content, 1 year after
 *   each, whether or not the account is closed (art. 5);
 * - `requests` (`legalDisclosures`): the record of each answer to an
 *   authority's request, 5 years after it, the longest of what it may have
 *   handed over, so Peal can show what it gave, to whom and on what grounds.
 */
export const retention = {
  identity: { years: 5 },
  account: { years: 1 },
  connections: { years: 1 },
  requests: { years: 5 },
} as const;

/** The registry's entry each period equals. */
export const registryEntry = {
  identity: "legalIdentity",
  account: "legalAccount",
  connections: "legalConnections",
  requests: "legalDisclosures",
} as const satisfies Record<keyof typeof retention, string>;

/** When the first stage of a hold ends: its sign-in identifiers and payment references go. */
export const accountTermOf = (closedAt: DateTime.Utc): DateTime.Utc =>
  DateTime.add(closedAt, retention.account);

/** When a hold ends whole: its name and email address go with the rest. */
export const identityTermOf = (closedAt: DateTime.Utc): DateTime.Utc =>
  DateTime.add(closedAt, retention.identity);

/** When the record of an answer to a request goes. */
export const requestTermOf = (answeredAt: DateTime.Utc): DateTime.Utc =>
  DateTime.add(answeredAt, retention.requests);

/** The oldest instant a connection kept at `now` may have been made at: anything before it is past its year. */
export const oldestConnectionAt = (now: DateTime.Utc): DateTime.Utc =>
  DateTime.subtract(now, retention.connections);

/** The first instant after a journal's day: its connections were all made before it. */
export const endOfDay = (day: CalendarDay): DateTime.Utc =>
  DateTime.add(instantOf(day), { days: 1 });

/**
 * When a journal's day goes: a year after the day ends, once its last
 * connection is a year old (the connections of 2026-01-01 go at
 * 2027-01-02 00:00). Reads hide each connection from its own year's end.
 */
export const journalDayTermOf = (day: CalendarDay): DateTime.Utc =>
  DateTime.add(endOfDay(day), retention.connections);

/**
 * How long the officer who answered a request may read what it hands over:
 * long enough to deliver it, after which the records stay where they are and
 * the answer no longer opens them. Not a retention period: nothing is
 * copied.
 */
export const answerWindow = { hours: 24 } as const;

/** Until when the officer who answered at `answeredAt` may read the answer. */
export const readableUntilOf = (answeredAt: DateTime.Utc): DateTime.Utc =>
  DateTime.add(answeredAt, answerWindow);

/** The texts that oblige Peal to keep it, as a person's copy of their data says. */
export const basis =
  "Loi n° 2004-575 du 21 juin 2004 (LCEN), article 6, V, A, and décret n° 2021-1362 du 20 octobre 2021; GDPR Article 6(1)(c)";

/** Who may obtain it, and how. */
export const disclosedTo =
  "Only judicial authorities, and the authorities French law empowers, on a written request, each answer recorded";
