import { randomUUID } from "node:crypto";

import { Effect } from "effect";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { confirmedAccount } from "./accounts.ts";
import { clientAt } from "./domain.ts";

/**
 * A member who never opens a page: an account signed up and confirmed
 * through the server's API, then signed in there, as another device
 * would. Answers its session's cookie, for the requests a test makes as
 * them.
 */
export const apiMember = async (
  baseUrl: string,
  account: {
    readonly email: string;
    readonly name: string;
    readonly password: string;
  }
): Promise<string> => {
  await confirmedAccount(baseUrl, account);

  const signedIn = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    body: JSON.stringify({ email: account.email, password: account.password }),
    headers: { "content-type": "application/json", origin: baseUrl },
    method: "POST",
  });

  if (!signedIn.ok) {
    throw new Error(`Signing in answered ${String(signedIn.status)}`);
  }

  return signedIn.headers
    .getSetCookie()
    .map((header) => header.split(";")[0] ?? "")
    .filter((pair) => !pair.endsWith("="))
    .join("; ");
};

/**
 * A workspace named `name`, made by the member whose session `cookie` is,
 * through the access model's Api as the setup page makes one. Answers
 * its id.
 */
export const apiWorkspace = async (
  baseUrl: string,
  cookie: string,
  name: string
): Promise<string> => {
  const tail = randomUUID().replaceAll("-", "");
  const workspaceId = WorkspaceId.make(`ws_${tail}`);

  await Effect.runPromise(
    Effect.gen(function* made() {
      const access = yield* AccessApi.Client;

      yield* access.CreateWorkspace(
        { name, slug: Slug.make(`e2e-${tail.slice(0, 20)}`), workspaceId },
        { consistency: "strong", headers: { cookie, origin: baseUrl } }
      );
    }).pipe(Effect.provide(clientAt(AccessApi.layerClient, baseUrl, "access")))
  );

  return workspaceId;
};
