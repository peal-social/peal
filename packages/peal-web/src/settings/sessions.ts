import { Schema } from "effect";
import { Atom } from "effect/reactivity";

import { authClient } from "#auth/client.ts";

import { authCall } from "./auth-call.ts";

// The Security page's sessions, as Better Auth's routes answer them with
// the visitor's cookie, each answer decoded.

const SessionSchema = Schema.Struct({
  createdAt: Schema.Date,
  id: Schema.String,
  ipAddress: Schema.optional(Schema.NullOr(Schema.String)),
  // Better Auth revokes a session by its token, which it lists to the
  // signed-in user only.
  token: Schema.String,
  updatedAt: Schema.Date,
  userAgent: Schema.optional(Schema.NullOr(Schema.String)),
});

export type AccountSession = typeof SessionSchema.Type;

/** The signed-in user's sessions, on every device. */
export const accountSessions = Atom.make(
  authCall(
    Schema.Array(SessionSchema),
    async () => await authClient.listSessions()
  )
);

const CurrentSessionSchema = Schema.Struct({
  session: Schema.Struct({ token: Schema.String }),
});

/** The session this page runs in, to tell it apart in the list. */
export const currentSession = Atom.make(
  authCall(CurrentSessionSchema, async () => await authClient.getSession())
);
