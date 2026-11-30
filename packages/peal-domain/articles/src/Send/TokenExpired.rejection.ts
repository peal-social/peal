import * as Domain from "@alchemy.run/domain";

/** The site refused the social account's credential: nothing was taken, and the website needs reconnecting. */
export class TokenExpired extends Domain.Rejection("TokenExpired", {}) {}
