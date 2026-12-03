import * as Schema from "effect/Schema";
import type { UserId } from "peal-domain-shared/User.id";

/** One email of notices to one person: `<userId>#<n>`, the person's n-th. The `SendEmail` saga's key. */
export const EmailId = Schema.String.check(Schema.isMinLength(3)).pipe(Schema.brand("EmailId"));
export type EmailId = typeof EmailId.Type;

export const emailIdOf = (userId: UserId, number: number): EmailId =>
  EmailId.make(`${userId}#${number}`);
