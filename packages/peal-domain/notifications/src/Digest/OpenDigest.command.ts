import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import { Week } from "./Week.ts";

/** It is time for the person's digest of `week`: it goes once, whatever happens to it. */
export class DigestOpened extends Domain.Event("DigestOpened", { week: Week }) {}

/**
 * The person's digest is due. Scheduled each week by `DigestSchedule` for
 * Monday, at a minute of the person's own; never refused, and records
 * nothing when the digest was turned off or the week already went.
 */
export class OpenDigest extends Domain.Command(
  "OpenDigest",
  { input: { userId: UserId }, events: [DigestOpened] },
  { description: "Opens a person's weekly digest, once a week, while they want it." },
) {}
