import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { StaffBook } from "./StaffBook.id.ts";

/** A ban until lifted that the book kept was lifted: the book no longer waits for it. */
export class HeldBanReleased extends Domain.Event("HeldBanReleased", { userId: Schema.NonEmptyString }) {}

/** Release a lifted ban from a book that kept it. Sent by `BanRelease`; records nothing for a ban the book does not hold. */
export class ReleaseHeldBan extends Domain.Command(
  "ReleaseHeldBan",
  { input: { book: StaffBook, userId: Schema.NonEmptyString }, events: [HeldBanReleased] },
  { description: "Releases a lifted ban from a book of the staff's audit log that kept it. Never refused." },
) {}
