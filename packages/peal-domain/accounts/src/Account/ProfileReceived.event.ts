import * as Domain from "@alchemy.run/domain";
import { Profile } from "./Profile.ts";

/**
 * What the platform showed of the account at a sign-in. Personal data: no
 * other model listens to it, and it goes with the account.
 */
export class ProfileReceived extends Domain.Event("ProfileReceived", Profile) {}
