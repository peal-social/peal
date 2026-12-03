import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { Locale } from "../Locale.ts";

/**
 * A person as the account system knows them now: the language they read,
 * and whether they confirmed their address; or gone, for an account closed
 * or banned. Never the address nor the name: the mailer reads those itself
 * when it sends, so no event, saga step or log of this model holds them.
 */
export const Standing = Schema.Union([
  Schema.TaggedStruct("Found", { locale: Locale, confirmed: Schema.Boolean }),
  Schema.TaggedStruct("Gone", {}),
]);
export type Standing = typeof Standing.Type;

/** The people Peal writes to, as the account system knows them at the moment of writing. */
export class Readers extends Domain.ExternalSystem(
  "Readers",
  {
    find: { args: { userId: UserId }, success: Standing },
  },
  { description: "Whether a person can be written to now, and in which language." },
) {}
