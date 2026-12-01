import { emailedLink } from "./mailpit.ts";
import { testRoute } from "./session.ts";
import type { RouteBody } from "./session.ts";

/**
 * Signs up an account through the server's API and confirms its address
 * from the emailed link, as a person would, without the pages: for the
 * accounts a test acts on rather than as.
 */
export const confirmedAccount = async (
  baseUrl: string,
  account: {
    readonly email: string;
    readonly name: string;
    readonly password: string;
  }
): Promise<void> => {
  const created = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    body: JSON.stringify(account),
    headers: { "content-type": "application/json", origin: baseUrl },
    method: "POST",
  });

  if (!created.ok) {
    throw new Error(`Signing up answered ${String(created.status)}`);
  }

  // The link keeps the password only in the browser that signed up: its
  // cookies go with it.
  const cookie = created.headers
    .getSetCookie()
    .map((header) => header.split(";")[0] ?? "")
    .filter((pair) => !pair.endsWith("="))
    .join("; ");

  // The link opens the confirmation page, which posts its token: opening
  // it alone confirms nothing.
  const link = new URL(
    await emailedLink(account.email, "Confirm your email for Peal")
  );

  const confirmed = await fetch(`${baseUrl}/api/auth/confirm-email`, {
    body: JSON.stringify({ token: link.searchParams.get("token") ?? "" }),
    headers: { "content-type": "application/json", cookie, origin: baseUrl },
    method: "POST",
  });

  if (!confirmed.ok) {
    throw new Error(`Confirming answered ${String(confirmed.status)}`);
  }
};

const answered = async (path: string, body: RouteBody): Promise<void> => {
  const answer = await testRoute(path, body);

  if (!answer.ok) {
    throw new Error(`${path} answered ${String(answer.status)}`);
  }
};

/**
 * Makes an account staff (Better Auth's admin role) through the run's
 * test route, as self-hosters do in the database: no page grants it. The
 * account signs in again afterwards, as a session keeps the role it
 * started with. `legal` gives it the legal role too, which answers legal
 * requests.
 */
export const makeStaff = async (
  email: string,
  { legal = false }: { readonly legal?: boolean } = {}
): Promise<void> => {
  await answered("/test/staff", {
    email,
    role: legal ? "admin,legal" : "admin",
  });
};

/**
 * Sets the language an account keeps, as the Preferences page saves it
 * (Better Auth's `update-user`), for the browser's session: the app's
 * pages follow it on the next one opened.
 */
export const setAccountLanguage = async (
  baseUrl: string,
  cookie: string,
  locale: "en" | "fr"
): Promise<void> => {
  const answer = await fetch(`${baseUrl}/api/auth/update-user`, {
    body: JSON.stringify({ locale }),
    headers: { "content-type": "application/json", cookie, origin: baseUrl },
    method: "POST",
  });

  if (!answer.ok) {
    throw new Error(`Saving the language answered ${String(answer.status)}`);
  }
};

/**
 * Moves back the sign-in time of every session of an account through the
 * run's test route, so Better Auth reads them as signed in that long ago:
 * past its freshness (a day), a session may no longer list the account's
 * sessions. The browser keeps the session in a five-minute cookie cache
 * (`peal.session_data`): clear that cookie too, so the server reads the
 * moved time.
 */
export const ageSessions = async (
  email: string,
  hours: number
): Promise<void> => {
  await answered("/test/sessions/age", { email, hours });
};

/**
 * Signs an account in through the server's API, as another device would,
 * and answers that device's session cookie alone: never the five-minute
 * cookie cache of the session (`peal.session_data`), which would answer
 * for the session after it ended.
 */
export const signedInElsewhere = async (
  baseUrl: string,
  account: { readonly email: string; readonly password: string }
): Promise<string> => {
  const signedIn = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    body: JSON.stringify(account),
    headers: { "content-type": "application/json", origin: baseUrl },
    method: "POST",
  });

  if (!signedIn.ok) {
    throw new Error(`Signing in answered ${String(signedIn.status)}`);
  }

  const token = signedIn.headers
    .getSetCookie()
    .map((header) => header.split(";")[0] ?? "")
    .find((pair) => pair.startsWith("peal.session_token="));

  if (token === undefined) {
    throw new Error("Signing in set no session cookie");
  }

  return token;
};

/** Whether the session a cookie names is still signed in. */
export const sessionLives = async (
  baseUrl: string,
  cookie: string
): Promise<boolean> => {
  const answer = await fetch(`${baseUrl}/api/auth/get-session`, {
    headers: { cookie, origin: baseUrl },
  });

  if (!answer.ok) {
    throw new Error(`Reading the session answered ${String(answer.status)}`);
  }

  return (await answer.json()) !== null;
};
