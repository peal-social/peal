import { RuntimeContext } from "alchemy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { UserId } from "peal-domain-shared/User.id";
import { AuthHandle } from "../Auth/AuthHandle.ts";

/**
 * A person as the account system holds them now. Personal data: read when
 * an email is written, never kept, never returned to the model.
 */
export interface Person {
  readonly email: string;
  readonly name: string;
  readonly locale: "en" | "fr";
  /** Whether they confirmed their address. */
  readonly confirmed: boolean;
  /** Banned by staff: told nothing, written to never. */
  readonly banned: boolean;
  /** Whether they sign in with a second step, which a workspace may require. */
  readonly twoFactor: boolean;
}

/** The people Peal writes to, read by user id at the moment of writing. */
export class People extends Context.Service<
  People,
  { readonly find: (userId: UserId) => Effect.Effect<Option.Option<Person>> }
>()("Peal/Notifications/People") {}

// Better Auth's user row, as its admin and two-factor plugins and Peal's
// `locale` field extend it.
const UserRow = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
  emailVerified: Schema.Boolean,
  banned: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
  twoFactorEnabled: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
  locale: Schema.String.pipe(Schema.NullOr, Schema.optional),
});
const decodeUser = Schema.decodeUnknownOption(UserRow);

export interface BetterAuthUserRow {
  readonly email?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly emailVerified?: boolean | null | undefined;
  readonly banned?: boolean | null | undefined;
  readonly twoFactorEnabled?: boolean | null | undefined;
  readonly locale?: string | null | undefined;
}

/** A person from Better Auth's user row; none for anything that is not one. */
export const personOf = (row: BetterAuthUserRow): Option.Option<Person> =>
  Option.map(decodeUser(row), (user) => ({
    email: user.email,
    name: user.name,
    locale: user.locale === "fr" ? "fr" : "en",
    confirmed: user.emailVerified,
    banned: user.banned === true,
    twoFactor: user.twoFactorEnabled === true,
  }));

/**
 * {@link People} over Better Auth's accounts, read through its internal
 * adapter by id each time: a closed account is none.
 */
export const PeopleLive = Layer.effect(
  People,
  Effect.gen(function* () {
    const handle = yield* AuthHandle;

    return People.of({
      find: Effect.fn("People.find")(
        function* (userId) {
          const auth = yield* handle.auth;
          const instance = yield* auth.auth;
          const context = yield* Effect.promise(() => instance.$context);
          const user = yield* Effect.promise(() => context.internalAdapter.findUserById(userId));

          return user === null ? Option.none() : personOf(user);
        },
        Effect.provide(RuntimeContext.phantom),
        (_) => Effect.scoped(_),
      ),
    });
  }),
);

/** {@link People} from a fixed list, for tests and the in-memory entry. */
export const memoryPeople = (people: Readonly<Record<string, Person>>) =>
  Layer.succeed(
    People,
    People.of({ find: (userId) => Effect.succeed(Option.fromUndefinedOr(people[userId])) }),
  );
