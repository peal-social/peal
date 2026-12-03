import * as Schema from "effect/Schema";
import type { UserId } from "peal-domain-shared/User.id";
import type { Week } from "./Week.ts";

/** One person's digest of one week, `<userId>@<week>`: the `SendDigest` saga's key. */
export const DigestId = Schema.String.check(Schema.isMinLength(3)).pipe(Schema.brand("DigestId"));
export type DigestId = typeof DigestId.Type;

export const digestIdOf = (userId: UserId, week: Week): DigestId =>
  DigestId.make(`${userId}@${week}`);
