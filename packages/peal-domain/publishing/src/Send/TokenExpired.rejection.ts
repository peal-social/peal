import * as Domain from "@alchemy.run/domain";

/** The account's token was refused and could not be renewed: nothing was taken, and the account needs reconnecting. */
export class TokenExpired extends Domain.Rejection("TokenExpired", {}) {}
