import * as Domain from "@alchemy.run/domain";

/** The mail transport refused the email for now: a later try may pass (a connection refused, a rate limit). */
export class Deferred extends Domain.Rejection("Deferred", {}) {}
