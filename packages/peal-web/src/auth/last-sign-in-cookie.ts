import { cookies } from "next/headers";

import { lastSignInOf } from "#auth/last-sign-in.ts";
import { lastSignInCookie } from "#auth/sign-in-settings.ts";
import type { LastSignIn } from "#auth/sign-in-settings.ts";

/** How this browser last signed in, read from the request's cookies. */
export const lastSignIn = async (): Promise<LastSignIn | null> => {
  const jar = await cookies();

  return lastSignInOf(jar.get(lastSignInCookie)?.value);
};
