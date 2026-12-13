import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CurrentOfficer } from "peal-domain-legal/CurrentOfficer.context";
import { Officer } from "peal-domain-legal/Officer.middleware";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Auth } from "../Auth/Auth.ts";

/** The role that makes an account staff: Better Auth's admin role. */
export const staffRole = "admin";

/**
 * The role that, beside staff's own, lets an account answer authorities'
 * requests: a few named people, apart from the staff who help users, since
 * an answer hands closed accounts' identities to an authority.
 */
export const legalRole = "legal";

/** Whether an account's roles, as Better Auth stores them (comma-separated), make it staff holding the legal role. */
export const holdsLegalRole = (roles: string | null | undefined): boolean => {
  const names = new Set((roles ?? "").split(",").map((name) => name.trim()));
  return names.has(staffRole) && names.has(legalRole);
};

const Account = Schema.Struct({ role: Schema.String.pipe(Schema.NullOr, Schema.optional) });
const decodeAccount = Schema.decodeUnknownOption(Account);

/**
 * The legal model's `Officer` middleware: whether the staff member asking
 * holds the legal role, read from Better Auth's account row on every
 * request, never from a session or a cache. Only staff in their own session
 * can be an officer: the session makes staff acting as someone that person,
 * and a key or an application never staff. It never refuses.
 */
export const OfficerLive = Layer.effect(
  Officer,
  Effect.gen(function* () {
    const auth = yield* Auth;

    const rolesOf = (userId: string) =>
      Effect.gen(function* () {
        const instance = yield* auth.auth;
        const context = yield* Effect.promise(() => instance.$context);
        const user = yield* Effect.promise(() => context.internalAdapter.findUserById(userId));

        return Option.getOrNull(
          Option.flatMap(decodeAccount(user), (account) => Option.fromNullishOr(account.role)),
        );
      }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);
    return (effect) =>
      Effect.gen(function* () {
        const actor = yield* CurrentActor;
        let officer = false;
        if (actor._tag === "Staff") {
          const roles = yield* rolesOf(actor.staffId);
          officer = holdsLegalRole(roles);
        }
        return yield* Effect.provideService(effect, CurrentOfficer, { officer });
      });
  }),
);
