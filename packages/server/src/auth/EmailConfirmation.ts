import type { GenericEndpointContext, Where } from "better-auth";
import { APIError } from "better-auth/api";
import { symmetricDecodeJWT, symmetricEncodeJWT, verifyJWT } from "better-auth/crypto";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Whoever types an address into the sign-up form may not own it, so a password only counts once
 * the owner of the inbox stands behind it. A confirmation link opened in the browser that chose
 * the password proves that by itself. Anywhere else, the person has to enter the password first.
 */

/** Holds the password hash chosen in this browser, encrypted. Lasts as long as the link. */
const CHOSEN_PASSWORD_COOKIE_NAME = "signup_password";
const CHOSEN_PASSWORD_SECONDS = 60 * 60;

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
  ctx: GenericEndpointContext,
  name: string,
  payload: Readonly<Record<string, string>>,
  maxAge: number,
) => {
  const cookie = ctx.context.createAuthCookie(name, { maxAge });
  const value = await symmetricEncodeJWT({ ...payload }, ctx.context.secretConfig, name, maxAge);
  ctx.setCookie(cookie.name, value, cookie.attributes);
};

const readCookie = async <A>(
  ctx: GenericEndpointContext,
  name: string,
  schema: Schema.Decoder<A>,
): Promise<A | null> => {
  const value = ctx.getCookie(ctx.context.createAuthCookie(name).name);
  if (value === null || value === undefined || value.length === 0) {
    return null;
  }

  return Option.getOrNull(
    Schema.decodeUnknownOption(schema)(
      await symmetricDecodeJWT(value, ctx.context.secretConfig, name),
    ),
  );
};

const clearCookie = (ctx: GenericEndpointContext, name: string) => {
  const cookie = ctx.context.createAuthCookie(name, { maxAge: 0 });
  ctx.setCookie(cookie.name, "", cookie.attributes);
};

/** The account behind an address that nobody confirmed yet, with its password hash if it has one. */
const findUnconfirmed = async (ctx: GenericEndpointContext, email: string) => {
  const found = await ctx.context.internalAdapter.findUserByEmail(email.toLowerCase(), {
    includeAccounts: true,
  });
  if (found === null || found.user.emailVerified) {
    return null;
  }

  const credential = found.accounts.find((account) => account.providerId === "credential");

  return { passwordHash: credential?.password ?? null, userId: found.user.id };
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
  for (const model of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
    await context.adapter.deleteMany({ model, where: [ownedByUser] });
  }
};

/** After a sign-up, or a sign-in refused because the address is not confirmed yet. */
export const rememberChosenPassword = async (ctx: GenericEndpointContext) => {
  const body = Schema.decodeUnknownOption(Credentials)(ctx.body);
  if (Option.isSome(body)) {
    await writeCookie(
      ctx,
      CHOSEN_PASSWORD_COOKIE_NAME,
      {
        email: body.value.email.toLowerCase(),
        passwordHash: await ctx.context.password.hash(body.value.password),
      },
      CHOSEN_PASSWORD_SECONDS,
    );
  }
};

/** Before a confirmation link is accepted. */
export const checkConfirmationLink = async (ctx: GenericEndpointContext, loginUrl: string) => {
  const query = Schema.decodeUnknownOption(LinkQuery)(ctx.query);
  const link = Option.isSome(query)
    ? Schema.decodeUnknownOption(LinkToken)(await verifyJWT(query.value.token, ctx.context.secret))
    : Option.none();
  if (Option.isNone(link) || link.value.updateTo !== undefined) {
    return;
  }

  const account = await findUnconfirmed(ctx, link.value.email);
  if (
    account === null ||
    (link.value.userId !== undefined && link.value.userId !== account.userId)
  ) {
    return;
  }

  const chosen = await readCookie(ctx, CHOSEN_PASSWORD_COOKIE_NAME, ChosenPassword);
  if (chosen !== null && chosen.email === link.value.email.toLowerCase()) {
    // The password chosen in this browser wins over one someone else set on the account.
    if (account.passwordHash === null) {
      await ctx.context.internalAdapter.linkAccount({
        accountId: account.userId,
        password: chosen.passwordHash,
        providerId: "credential",
        userId: account.userId,
      });
    } else {
      await ctx.context.internalAdapter.updatePassword(account.userId, chosen.passwordHash);
    }
    clearCookie(ctx, CHOSEN_PASSWORD_COOKIE_NAME);

    return;
  }

  if (account.passwordHash !== null) {
    await writeCookie(
      ctx,
      OPENED_LINK_COOKIE_NAME,
      { userId: account.userId },
      OPENED_LINK_SECONDS,
    );
    throw ctx.redirect(loginUrl);
  }
};

/** Before a password sign-in: confirms the address if this browser opened the link for it. */
export const confirmWithPassword = async (ctx: GenericEndpointContext) => {
  const opened = await readCookie(ctx, OPENED_LINK_COOKIE_NAME, OpenedLink);
  const body = Schema.decodeUnknownOption(Credentials)(ctx.body);
  if (opened === null || Option.isNone(body)) {
    return;
  }

  const account = await findUnconfirmed(ctx, body.value.email);
  if (
    account === null ||
    account.passwordHash === null ||
    account.userId !== opened.userId ||
    !(await ctx.context.password.verify({
      hash: account.passwordHash,
      password: body.value.password,
    }))
  ) {
    return;
  }

  await dropUnconfirmedAccess(ctx.context, account.userId);
  await ctx.context.internalAdapter.updateUser(account.userId, { emailVerified: true });
  clearCookie(ctx, OPENED_LINK_COOKIE_NAME);
};

/** Tells someone whose sign-in was refused that a new link is on its way. */
export const confirmationLinkSent = () =>
  new APIError("FORBIDDEN", {
    code: "EMAIL_NOT_VERIFIED",
    message: "Confirm your email address first. We've sent you a new link.",
  });
