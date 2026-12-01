import { randomUUID } from "node:crypto";

import type { Browser } from "@e2e-dev/web";
import { Schema } from "effect";

import { cookieOf, testRoute } from "./session.ts";

const ConnectedSchema = Schema.Struct({ socialAccountId: Schema.String });

/**
 * Connects a synthetic account to the workspace, on Mastodon unless
 * `platform` names another, as the member the browser is signed in as:
 * the run's server answers the platform's sign-in with its fake platform
 * (`POST /test/connect`), and connects the account as its sign-in routes
 * do. Nothing it sends reaches a platform. Answers the account's id.
 */
export const seedChannel = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  handle: string,
  platform = "mastodon"
): Promise<string> => {
  const answer = await testRoute(
    "/test/connect",
    { handle, platform, platformAccountId: randomUUID(), workspaceId },
    { cookie: await cookieOf(browser), origin: baseUrl, workspaceId }
  );

  if (!answer.ok) {
    const text = await answer.text();

    throw new Error(
      `Connecting ${handle} answered ${String(answer.status)}: ${text.slice(0, 300)}`
    );
  }

  const connected = Schema.decodeUnknownSync(ConnectedSchema)(
    await answer.json()
  );

  return connected.socialAccountId;
};

/**
 * Connects several synthetic accounts, one after the other, as
 * `seedChannel` does each: answers their ids, in order.
 */
export const seedChannels = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  handles: readonly string[]
): Promise<readonly string[]> => {
  const [first, ...rest] = handles;

  if (first === undefined) {
    return [];
  }

  const id = await seedChannel(browser, baseUrl, workspaceId, first);

  return [id, ...(await seedChannels(browser, baseUrl, workspaceId, rest))];
};
