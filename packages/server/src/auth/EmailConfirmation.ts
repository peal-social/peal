import type { GenericEndpointContext, Where } from "better-auth";
import { APIError } from "better-auth/api";
import { symmetricDecodeJWT, symmetricEncodeJWT, verifyJWT } from "better-auth/crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { deleteOAuthGrants } from "./OAuthGrants.ts";

/**
 * Whoever types an address into the sign-up form may not own it, so a password only counts once
 * the owner of the inbox stands behind it. A confirmation link opened in the browser that chose
 * the password proves that by itself. Anywhere else, the person has to enter the password first.
 */

/** Holds the password hash chosen in this browser, encrypted. Lasts as long as the link. */
const CHOSEN_PASSWORD_COOKIE_NAME = "signup_password";
const CHOSEN_PASSWORD_SECONDS = 60 * 60;

/**
 * Holds the same hash on the server when the account has no password of its own, because a
 * directory or a sign-in provider created it. It is not a password anyone can sign in with: it
 * only lets another browser that opens the link ask for it.
 */
export const chosenPasswordIdentifier = (userId: string) => `signup-password-${userId}`;

/** Shows that this browser opened a confirmation link and still has to enter the password. */
const OPENED_LINK_COOKIE_NAME = "confirm_email";
const OPENED_LINK_SECONDS = 15 * 60;

const ChosenPassword = Schema.Struct({ email: Schema.String, passwordHash: Schema.String });
const OpenedLink = Schema.Struct({ userId: Schema.String });
const Credentials = Schema.Struct({ email: Schema.String, password: Schema.String });
const LinkQuery = Schema.Struct({ token: Schema.String });

const LinkToken = Schema.Struct({
  email: Schema.String,
  updateTo: Schema.optional(Schema.String),
  userId: Schema.optional(Schema.String),
});

const writeCookie = async (
  context: GenericEndpointContext,
  name: string,
  payload: Readonly<Record<string, string>>,
  maxAge: number,
) => {
  const cookie = context.context.createAuthCookie(name, { maxAge });
  const value = await symmetricEncodeJWT(
    { ...payload },
    context.context.secretConfig,
    name,
    maxAge,
  );
  context.setCookie(cookie.name, value, cookie.attributes);
};

const readCookie = async <A>(
  context: GenericEndpointContext,
  name: string,
  schema: Schema.Decoder<A>,
): Promise<A | null> => {
  const value = context.getCookie(context.context.createAuthCookie(name).name);
  if (value === null || value === undefined || value.length === 0) {
    return null;
  }

  return Option.getOrNull(
    Schema.decodeUnknownOption(schema)(
      await symmetricDecodeJWT(value, context.context.secretConfig, name),
    ),
  );
};

const clearCookie = (context: GenericEndpointContext, name: string) => {
  const cookie = context.context.createAuthCookie(name, { maxAge: 0 });
  context.setCookie(cookie.name, "", cookie.attributes);
};

/** The account behind an address that nobody confirmed yet, with its password hashes if any. */
const findUnconfirmed = async (context: GenericEndpointContext, email: string) => {
  const found = await context.context.internalAdapter.findUserByEmail(email.toLowerCase(), {
    includeAccounts: true,
  });
  if (found === null || found.user.emailVerified) {
    return null;
  }

  const userId = found.user.id;
  const credential = found.accounts.find((account) => account.providerId === "credential");
  const passwordHash = credential?.password ?? null;
  const pending =
    passwordHash === null
      ? await context.context.internalAdapter.findVerificationValue(
          chosenPasswordIdentifier(userId),
        )
      : null;
  const now = await Effect.runPromise(DateTime.now);

  return {
    /** Chosen at sign-up for an account without a password, and still waiting for its link. */
    chosenPasswordHash:
      pending !== null && pending.expiresAt > DateTime.toDate(now) ? pending.value : null,
    hasCredential: credential !== undefined,
    passwordHash,
    userId,
  };
};

/** Makes `passwordHash` the only password of the account. */
const setPassword = async (
  context: GenericEndpointContext,
  account: { readonly hasCredential: boolean; readonly userId: string },
  passwordHash: string,
) => {
  // A password that was cleared leaves its row, and sign-in reads only one.
  if (!account.hasCredential) {
    await context.context.internalAdapter.linkAccount({
      accountId: account.userId,
      password: passwordHash,
      providerId: "credential",
      userId: account.userId,
    });
  } else {
    await context.context.internalAdapter.updatePassword(account.userId, passwordHash);
  }
};

/** Drops everything that was attached to an account before its address was confirmed. */
export const dropUnconfirmedAccess = async (
  context: {
    readonly adapter: {
      readonly deleteMany: (input: { model: string; where: Where[] }) => Promise<number>;
    };
    readonly internalAdapter: { readonly deleteUserSessions: (userId: string) => Promise<void> };
  },
  userId: string,
) => {
  const ownedByUser = { field: "userId", value: userId };
  await context.internalAdapter.deleteUserSessions(userId);
  await context.adapter.deleteMany({
    model: "account",
    where: [ownedByUser, { field: "providerId", operator: "ne", value: "credential" }],
  });
  await context.adapter.deleteMany({
    model: "verification",
    where: [{ field: "identifier", value: chosenPasswordIdentifier(userId) }],
  });
  await deleteOAuthGrants(context.adapter, [ownedByUser]);
};

/** After a sign-up, or a sign-in refused because the address is not confirmed yet. */
export const rememberChosenPassword = async (context: GenericEndpointContext) => {
  const maybeCredentials = Schema.decodeUnknownOption(Credentials)(context.body);
  if (Option.isNone(maybeCredentials)) {
    return;
  }

  const email = maybeCredentials.value.email.toLowerCase();
  const passwordHash = await context.context.password.hash(maybeCredentials.value.password);
  await writeCookie(
    context,
    CHOSEN_PASSWORD_COOKIE_NAME,
    { email, passwordHash },
    CHOSEN_PASSWORD_SECONDS,
  );

  const account = await findUnconfirmed(context, email);
  if (account !== null && account.passwordHash === null) {
    const now = await Effect.runPromise(DateTime.now);
    await context.context.internalAdapter.createVerificationValue({
      expiresAt: DateTime.toDate(DateTime.add(now, { seconds: CHOSEN_PASSWORD_SECONDS })),
      identifier: chosenPasswordIdentifier(account.userId),
      value: passwordHash,
    });
  }
};

/** Before a confirmation link is accepted. */
export const checkConfirmationLink = async (context: GenericEndpointContext, loginUrl: string) => {
  const maybeQuery = Schema.decodeUnknownOption(LinkQuery)(context.query);
  const link = Option.isSome(maybeQuery)
    ? Schema.decodeUnknownOption(LinkToken)(
        await verifyJWT(maybeQuery.value.token, context.context.secret),
      )
    : Option.none();
  if (Option.isNone(link) || link.value.updateTo !== undefined) {
    return;
  }

  const account = await findUnconfirmed(context, link.value.email);
  if (
    account === null ||
    (link.value.userId !== undefined && link.value.userId !== account.userId)
  ) {
    return;
  }

  const chosen = await readCookie(context, CHOSEN_PASSWORD_COOKIE_NAME, ChosenPassword);
  if (chosen !== null && chosen.email === link.value.email.toLowerCase()) {
    // The password chosen in this browser wins over one someone else set on the account.
    await setPassword(context, account, chosen.passwordHash);
    clearCookie(context, CHOSEN_PASSWORD_COOKIE_NAME);

    return;
  }

  if (account.passwordHash !== null || account.chosenPasswordHash !== null) {
    await writeCookie(
      context,
      OPENED_LINK_COOKIE_NAME,
      { userId: account.userId },
      OPENED_LINK_SECONDS,
    );
    throw context.redirect(loginUrl);
  }
};

/** Before a password sign-in: confirms the address if this browser opened the link for it. */
export const confirmWithPassword = async (context: GenericEndpointContext) => {
  const opened = await readCookie(context, OPENED_LINK_COOKIE_NAME, OpenedLink);
  const maybeCredentials = Schema.decodeUnknownOption(Credentials)(context.body);
  if (opened === null || Option.isNone(maybeCredentials)) {
    return;
  }

  const account = await findUnconfirmed(context, maybeCredentials.value.email);
  const hash = account?.passwordHash ?? account?.chosenPasswordHash ?? null;
  if (
    account === null ||
    hash === null ||
    account.userId !== opened.userId ||
    !(await context.context.password.verify({ hash, password: maybeCredentials.value.password }))
  ) {
    return;
  }

  await setPassword(context, account, hash);
  await dropUnconfirmedAccess(context.context, account.userId);
  await context.context.internalAdapter.updateUser(account.userId, { emailVerified: true });
  clearCookie(context, OPENED_LINK_COOKIE_NAME);
};

/**
 * Tells someone whose sign-in was refused where their link is. It may be an earlier one, because an
 * address only gets so much mail (see `takeVerificationMail`).
 */
export const confirmationLinkSent = () =>
  new APIError("FORBIDDEN", {
    code: "EMAIL_NOT_VERIFIED",
    message:
      "Confirm your email address first, with the newest link we mailed you. After an hour, sign in again for a new one.",
  });
