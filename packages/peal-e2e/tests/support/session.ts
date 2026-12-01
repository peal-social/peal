import { readFileSync } from "node:fs";

import type { Browser } from "@e2e-dev/web";

import { serverUrlFile } from "../../scripts/run-files.ts";

/**
 * The run's server's own address (scripts/serve.ts): its test routes
 * (`/test/…`) answer there, as the web app forwards only `/api`.
 */
export const serverUrl = (): string =>
  readFileSync(serverUrlFile, "utf-8").trim();

/** What a test route takes: a flat JSON object of ids, names and counts. */
export type RouteBody = Readonly<Record<string, string | number>>;

/** The member a test route acts as: their cookie, the app's origin, the workspace. */
export interface RouteMember {
  readonly cookie: string;
  readonly origin: string;
  readonly workspaceId: string;
}

/**
 * A test route of the run's server (`PEAL_TEST_ROUTES=on`), as JSON, as
 * `member` when given.
 */
export const testRoute = async (
  path: string,
  body: RouteBody,
  member: RouteMember | null = null
): Promise<Response> => {
  const headers = new Headers({ "content-type": "application/json" });

  if (member !== null) {
    headers.set("cookie", member.cookie);
    headers.set("origin", member.origin);
    headers.set("peal-workspace", member.workspaceId);
  }

  return await fetch(`${serverUrl()}${path}`, {
    body: JSON.stringify(body),
    headers,
    method: "POST",
  });
};

/**
 * The browser's cookies for the app, as a `cookie` header: what a helper
 * sends to the server as the member the browser is signed in as.
 */
export const cookieOf = async (browser: Browser): Promise<string> => {
  const cookies = await browser.cookies();

  return cookies
    .filter(
      ({ domain }) => domain === undefined || domain.includes("127.0.0.1")
    )
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
};
