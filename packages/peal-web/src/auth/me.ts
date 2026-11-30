import { Option, Schema } from "effect";

/**
 * The signed-in person, as Better Auth's session says: their account, the
 * workspace the session keeps active (set when one is chosen, `POST
 * /api/oauth/workspace`), and staff acting as them, if any. Which
 * workspaces they belong to is the access model's, read per workspace.
 */
export const MeSchema = Schema.Struct({
  activeWorkspaceId: Schema.NullOr(Schema.String),
  impersonatedBy: Schema.NullOr(Schema.String),
  user: Schema.Struct({
    email: Schema.String,
    emailVerified: Schema.Boolean,
    id: Schema.String,
    image: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    name: Schema.String,
    // Staff hold Better Auth's `admin` role.
    role: Schema.NullOr(Schema.String),
    twoStepEnabled: Schema.Boolean,
  }),
});

export type Me = typeof MeSchema.Type;

// What `GET /api/auth/get-session` answers: the session and its user, or
// null for nobody. Fields Peal does not read are left.
export const SessionAnswer = Schema.NullOr(
  Schema.Struct({
    session: Schema.Struct({
      activeWorkspaceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
      impersonatedBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
    user: Schema.Struct({
      email: Schema.String,
      emailVerified: Schema.Boolean,
      id: Schema.String,
      image: Schema.optionalKey(Schema.NullOr(Schema.String)),
      locale: Schema.optionalKey(Schema.NullOr(Schema.String)),
      name: Schema.String,
      role: Schema.optionalKey(Schema.NullOr(Schema.String)),
      twoFactorEnabled: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    }),
  })
);

/** The person a session answer names, if any. */
export const meOf = (answer: typeof SessionAnswer.Type): Option.Option<Me> =>
  Option.map(Option.fromNullOr(answer), ({ session, user }) => ({
    activeWorkspaceId: session.activeWorkspaceId ?? null,
    impersonatedBy: session.impersonatedBy ?? null,
    user: {
      email: user.email,
      emailVerified: user.emailVerified,
      id: user.id,
      image: user.image ?? null,
      locale: user.locale === "fr" ? "fr" : "en",
      name: user.name,
      role: user.role ?? null,
      twoStepEnabled: user.twoFactorEnabled === true,
    },
  }));
