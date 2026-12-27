import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";

export type Verdict = "fail" | "ok" | "skip";

export interface ConnectorLine {
  readonly detail: string;
  readonly platform: SocialPlatform;
  readonly verdict: Verdict;
}

export interface LiveConnection {
  readonly handle: string;
  readonly paused?: boolean;
  readonly platform: SocialPlatform;
  readonly status:
    | "active"
    | "disconnected"
    | "expiringSoon"
    | "needsReconnect";
}

const connectionLine = ({
  handle,
  paused,
  platform,
  status,
}: LiveConnection): ConnectorLine => {
  if (status === "needsReconnect") {
    return {
      detail: `${handle} lost its login: reconnect it`,
      platform,
      verdict: "fail",
    };
  }

  if (paused === true) {
    return {
      detail: `${handle} is paused by the plan's account limit`,
      platform,
      verdict: "fail",
    };
  }

  return {
    detail:
      status === "expiringSoon"
        ? `${handle} is connected, but its login expires soon`
        : `${handle} is connected`,
    platform,
    verdict: "ok",
  };
};

/**
 * One line per connected account, and one for each platform that has none. A platform the server
 * has no credentials for fails; one that nobody connected is skipped, and says so, because the
 * check then proves nothing about it.
 */
export const reportConnections = (
  configured: ReadonlySet<string>,
  connections: readonly LiveConnection[]
): readonly ConnectorLine[] =>
  allSocialPlatforms.flatMap((platform): readonly ConnectorLine[] => {
    if (!configured.has(platform)) {
      return [
        {
          detail: "the server has no credentials for it",
          platform,
          verdict: "fail",
        },
      ];
    }

    const connected = connections.filter(
      (item) => item.platform === platform && item.status !== "disconnected"
    );

    return connected.length === 0
      ? [{ detail: "no account connected", platform, verdict: "skip" }]
      : connected.map(connectionLine);
  });
