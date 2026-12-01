import { randomUUID } from "node:crypto";

import { Schema } from "effect";

import { apiMember, apiWorkspace } from "./api-member.ts";

const CreatedSchema = Schema.Struct({ id: Schema.String, url: Schema.String });

/**
 * Makes a workspace named `workspaceName` and a connect link to it for an
 * account of `platform` (Mastodon unless named), and answers the link's
 * page, as its owner makes one through the public API (`POST
 * /api/v1/connect-links`): the page under test never has a member.
 * `revoked` takes the link back first (`DELETE
 * /api/v1/connect-links/<id>`), so its page says it no longer works.
 */
export const seedLink = async (
  baseUrl: string,
  workspaceName: string,
  {
    platform = "mastodon",
    revoked = false,
  }: { readonly platform?: string; readonly revoked?: boolean } = {}
): Promise<string> => {
  const cookie = await apiMember(baseUrl, {
    email: `link-owner+${randomUUID()}@example.test`,
    name: "Link Owner",
    password: "synthetic connect link password",
  });

  const workspaceId = await apiWorkspace(baseUrl, cookie, workspaceName);

  const headers = {
    cookie,
    origin: baseUrl,
    "peal-workspace": workspaceId,
  };

  const created = await fetch(`${baseUrl}/api/v1/connect-links`, {
    body: JSON.stringify({ hours: 1, platforms: [platform] }),
    headers: { ...headers, "content-type": "application/json" },
    method: "POST",
  });

  if (!created.ok) {
    const text = await created.text();

    throw new Error(
      `Making the link answered ${String(created.status)}: ${text.slice(0, 300)}`
    );
  }

  const link = Schema.decodeUnknownSync(CreatedSchema)(await created.json(), {
    onExcessProperty: "ignore",
  });

  if (revoked) {
    const taken = await fetch(
      `${baseUrl}/api/v1/connect-links/${encodeURIComponent(link.id)}`,
      { headers, method: "DELETE" }
    );

    if (!taken.ok) {
      throw new Error(`Revoking the link answered ${String(taken.status)}`);
    }
  }

  const url = new URL(link.url);

  return `${url.pathname}${url.hash}`;
};
