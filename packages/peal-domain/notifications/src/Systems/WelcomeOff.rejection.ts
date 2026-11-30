import * as Domain from "@alchemy.run/domain";

/** The server sends no welcome: nobody is set to sign it. */
export class WelcomeOff extends Domain.Rejection("WelcomeOff", {}) {}
