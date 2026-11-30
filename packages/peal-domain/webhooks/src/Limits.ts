import * as Duration from "effect/Duration";

// What the docs promise receivers and members. Change the docs' Webhooks
// page with them.

/** How many endpoints a workspace may have, whatever its plan. */
export const maxEndpoints = 10;

/** How many social accounts an endpoint may listen to: none listed means every one. */
export const maxSocialAccountFilter = 50;

/** How long a member's description of an endpoint may be. */
export const maxDescriptionLength = 200;

/** How many headers of its own an endpoint's deliveries may carry: an owner's decision. */
export const maxHeaders = 5;

/** How long a receiver has to answer one attempt, the whole exchange included. The adapter applies it. */
export const requestTimeout = Duration.seconds(15);

/**
 * How long to wait before each new attempt of a run that failed: 8 attempts
 * over about a day, after which the delivery has failed for good.
 */
export const retryDelays: ReadonlyArray<Duration.Duration> = [
  Duration.seconds(5),
  Duration.minutes(5),
  Duration.minutes(30),
  Duration.hours(2),
  Duration.hours(5),
  Duration.hours(8),
  Duration.hours(8),
];

/** The first attempt of a run, and one after each delay. */
export const maxAttempts = retryDelays.length + 1;

/** How long an endpoint may fail every attempt before it is disabled and its workspace told. */
export const disableAfterFailingFor = Duration.days(5);

/** How long a rotated secret still signs beside the new one. */
export const secretOverlap = Duration.hours(24);

/** How long a delivery stays in the log after its last run started, and its event with it. */
export const retention = Duration.days(30);

/** How many deliveries one call resends at most. */
export const maxResend = 100;

/**
 * How far apart the runs one call resends start, so a receiver that just
 * came back is not sent them all at once.
 */
export const resendSpacing = Duration.millis(250);

/**
 * How many test events and single resends a workspace's members may start
 * in an hour, and how many deliveries they may resend by the many. Counted
 * by the `SendBudget` middleware, not by the model.
 */
export const manualSendsPerHour = 30;
export const bulkResendsPerHour = 1000;
