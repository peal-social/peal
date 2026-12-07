import type {
  IDataObject,
  IExecuteSingleFunctions,
  IHookFunctions,
  IHttpRequestOptions,
  ILoadOptionsFunctions,
  INodePropertyOptions,
} from "n8n-workflow";

import type { Reader, SocialAccount } from "./parse";
import {
  readEventTypes,
  readQueues,
  readSocialAccountPage,
  textIn,
} from "./parse";
import type { Call } from "./routes";
import { calls, pathOf } from "./routes";

export const credentialName = "pealApi";

/** Peal Cloud's address, which a self-hosted server replaces in the credential. */
const defaultServer = "https://app.peal.social";

type ApiFunctions =
  | IExecuteSingleFunctions
  | IHookFunctions
  | ILoadOptionsFunctions;

/** The API's root for a server address, with any trailing slash removed. */
export const apiRoot = (server: string): string => {
  const address = server.trim().length > 0 ? server.trim() : defaultServer;

  return `${address.replace(/\/+$/u, "")}/api/v1`;
};

/** One request to Peal's API: a route, its parameters, a query and a body. */
export interface PealCall {
  readonly body?: IDataObject;
  readonly call: Call;
  readonly parameters?: Readonly<Record<string, string>>;
  readonly qs?: IDataObject;
}

/** Sends a request with the node's credential, and reads its answer with `read`. */
export const pealRequest = async <Answer>(
  functions: ApiFunctions,
  request: PealCall,
  read: Reader<Answer>
): Promise<Answer> => {
  const credentials = await functions.getCredentials(credentialName);

  const options: IHttpRequestOptions = {
    headers: { Accept: "application/json" },
    json: true,
    method: request.call.method,
    url: `${apiRoot(textIn(credentials, "server") ?? defaultServer)}${pathOf(request.call, request.parameters)}`,
  };

  if (request.body !== undefined) {
    options.body = request.body;
  }

  if (request.qs !== undefined) {
    options.qs = request.qs;
  }

  const answer: unknown =
    await functions.helpers.httpRequestWithAuthentication.call(
      functions,
      credentialName,
      options
    );

  return read(answer);
};

const platformNames = {
  bluesky: "Bluesky",
  devto: "DEV",
  discord: "Discord",
  facebook: "Facebook",
  googleBusiness: "Google Business Profile",
  hashnode: "Hashnode",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  mastodon: "Mastodon",
  pinterest: "Pinterest",
  slack: "Slack",
  snapchat: "Snapchat",
  telegram: "Telegram",
  threads: "Threads",
  tiktok: "TikTok",
  wordpress: "WordPress",
  wordpressCom: "WordPress.com",
  x: "X",
  youtube: "YouTube",
} as const satisfies Readonly<Record<string, string>>;

const isKnownPlatform = (
  platform: string
): platform is keyof typeof platformNames =>
  Object.hasOwn(platformNames, platform);

/** How a platform is called on screen. */
const platformName = (platform: string): string =>
  isKnownPlatform(platform) ? platformNames[platform] : platform;

const statusNames: Readonly<Record<SocialAccount["status"], string>> = {
  active: "Connected",
  disabled: "Disabled",
  pending: "Connecting",
  reconnectNeeded: "Needs reconnecting",
};

/** Social accounts as the options of a picker: name, platform and status. */
const socialAccountOptions = (
  accounts: readonly SocialAccount[]
): INodePropertyOptions[] =>
  accounts
    .map((account) => {
      const platform = platformName(account.platform);

      // Some platforms' handles already start with "@".
      const handle = account.handle.startsWith("@")
        ? account.handle
        : `@${account.handle}`;

      return {
        description: `${platform}, ${handle}. ${statusNames[account.status]}.`,
        name: `${account.name} (${platform})`,
        value: account.id,
      };
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));

/** Every page of the workspace's social accounts, from the cursor given. */
const allSocialAccounts = async (
  functions: ILoadOptionsFunctions,
  cursor: string | undefined
): Promise<SocialAccount[]> => {
  const qs: IDataObject = { limit: "100" };

  if (cursor !== undefined) {
    qs.cursor = cursor;
  }

  const page = await pealRequest(
    functions,
    { call: calls.listSocialAccounts, qs },
    readSocialAccountPage
  );

  // Each page needs the cursor of the one before it.
  return page.nextCursor === undefined
    ? [...page.items]
    : [...page.items, ...(await allSocialAccounts(functions, page.nextCursor))];
};

/** Loads the workspace's social accounts for a picker. */
export const getSocialAccounts = async function getSocialAccounts(
  this: ILoadOptionsFunctions
): Promise<INodePropertyOptions[]> {
  return socialAccountOptions(await allSocialAccounts(this, undefined));
};

/** Loads the events a webhook endpoint may hear, as Peal lists them, for a picker. */
export const getEventTypes = async function getEventTypes(
  this: ILoadOptionsFunctions
): Promise<INodePropertyOptions[]> {
  return await pealRequest(
    this,
    { call: calls.listEventTypes },
    readEventTypes
  );
};

/** Loads the workspace's queues for a picker. */
export const getQueues = async function getQueues(
  this: ILoadOptionsFunctions
): Promise<INodePropertyOptions[]> {
  return await pealRequest(this, { call: calls.listQueues }, readQueues);
};
