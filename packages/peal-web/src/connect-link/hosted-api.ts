import { Cause, Effect, Exit, Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { Login, SocialPlatform } from "peal-domain-social-accounts/Platform";
import type { Login as LoginType } from "peal-domain-social-accounts/Platform";

import { callRoute, RouteRefused } from "#api/server-route.ts";
import { EndedSchema } from "#channels/connect-api.ts";
import { returnAddressOf } from "#connect-link/return-address.ts";

// A connect link's page, read and acted on with the link's token alone
// (peal-server's `LinkRoutes`): the token travels in a header, never in an
// address, and the server binds a page sign-in to this browser with a
// cookie of its own. No session, no workspace header.

/** The header the link's token travels in. */
export const connectLinkTokenHeader = "x-connect-link-token";

/** The link's token as every hosted call carries it. */
export const tokenHeaders = (token: string) => ({
  [connectLinkTokenHeader]: token,
});

/** What a platform's sign-in needs typed first on the link's page. */
export type HostedInput = "instance" | "none" | "secret";

/** One platform the link connects. */
export interface HostedPlatform {
  readonly platform: SocialPlatform;
  readonly connected: boolean;
  readonly input: HostedInput;
  /** The ways in, where the platform has several; the first is offered. */
  readonly logins: readonly LoginType[];
}

/** A connect link as its page shows it. */
export interface HostedLink {
  /** Who asks: the workspace that made the link. */
  readonly host: {
    readonly name: string;
    readonly logoUrl: string | null;
    readonly accentColor: string | null;
  };
  /** The first platform still waiting, the one the page starts on. */
  readonly platform: SocialPlatform;
  readonly platforms: readonly HostedPlatform[];
  readonly input: HostedInput;
  /** The account the link connects again, by its handle; null for a new one. */
  readonly reconnecting: string | null;
  readonly status: "completed" | "expired" | "pending" | "revoked";
  readonly returnTo: string | null;
}

const ListedSchema = Schema.Struct({
  platform: Schema.String,
  signIn: Schema.Literals(["page", "secret"]),
  server: Schema.Boolean,
  logins: Schema.Array(Login),
});

const OpenSchema = Schema.Struct({
  status: Schema.Literal("open"),
  workspaceName: Schema.String,
  platforms: Schema.Array(SocialPlatform),
  waiting: Schema.Array(SocialPlatform),
  reconnecting: Schema.Boolean,
  returnUrl: Schema.NullOr(Schema.String),
  connect: Schema.Array(ListedSchema),
});

const ClosedSchema = Schema.Struct({
  status: Schema.Literals(["completed", "revoked", "expired"]),
  returnUrl: Schema.NullOr(Schema.String),
});

const HostedSchema = Schema.Union([OpenSchema, ClosedSchema]);

type Hosted = typeof HostedSchema.Type;

/** What a platform's sign-in needs typed first, as the server signs in there. */
const inputOf = (
  listed:
    | { readonly signIn: "page" | "secret"; readonly server: boolean }
    | undefined
): HostedInput => {
  if (listed?.signIn === "secret") {
    return "secret";
  }

  return listed?.server === true ? "instance" : "none";
};

/** The server's answer as the page's views take it. */
export const hostedLinkFrom = (hosted: Hosted): HostedLink | null => {
  if (hosted.status !== "open") {
    return {
      host: { accentColor: null, logoUrl: null, name: "" },
      input: "none",
      platform: "bluesky",
      platforms: [],
      reconnecting: null,
      returnTo: returnAddressOf(hosted.returnUrl),
      status: hosted.status,
    };
  }

  const platforms = hosted.platforms.flatMap((platform): HostedPlatform[] => {
    const listed = hosted.connect.find((each) => each.platform === platform);
    const connected = !hosted.waiting.includes(platform);

    // A platform this server no longer signs in to is left out.
    if (listed === undefined && !connected) {
      return [];
    }

    const input = inputOf(listed);

    return [{ connected, input, logins: listed?.logins ?? [], platform }];
  });

  const first = platforms.find((each) => !each.connected);

  if (first === undefined) {
    return null;
  }

  return {
    host: { accentColor: null, logoUrl: null, name: hosted.workspaceName },
    input: first.input,
    platform: first.platform,
    platforms,
    // The server does not name the account a link connects again: the page asks as for a new one.
    reconnecting: null,
    returnTo: returnAddressOf(hosted.returnUrl),
    status: "pending",
  };
};

/** A link's page, read with its token; a link with nothing left to connect reads as completed. */
export const readHostedLink = (token: string) =>
  callRoute(
    { headers: tokenHeaders(token), path: "/api/connect-links/hosted" },
    HostedSchema
  ).pipe(
    Effect.map(
      (hosted): HostedLink =>
        hostedLinkFrom(hosted) ?? {
          host: { accentColor: null, logoUrl: null, name: "" },
          input: "none",
          platform: "bluesky",
          platforms: [],
          reconnecting: null,
          returnTo: returnAddressOf(hosted.returnUrl),
          status: "completed",
        }
    )
  );

/** A link's page, read once a token. */
export const hostedLinkOf = Atom.family((token: string) =>
  Atom.make(readHostedLink(token))
);

const StartedSchema = Schema.Struct({ url: Schema.String });

/** Starts the platform's sign-in for the link: answers the page to send the browser to. */
export const startHostedLink = (
  token: string,
  request: {
    readonly platform: SocialPlatform;
    readonly server?: string | undefined;
    readonly login?: LoginType | undefined;
  }
) =>
  callRoute(
    {
      body: {
        login: request.login,
        platform: request.platform,
        server: request.server,
      },
      headers: tokenHeaders(token),
      path: "/api/connect-links/start",
    },
    StartedSchema
  ).pipe(Effect.map(({ url }) => url));

/** What the platform sent the browser back with, for the link's sign-in. */
export const completeHostedLink = (
  token: string,
  request: {
    readonly platform: SocialPlatform;
    readonly state: string;
    readonly code: string | null;
    readonly error: string | null;
    /** The `iss` the platform sent back, where it names itself (Bluesky's). */
    readonly iss?: string | null;
  }
) =>
  callRoute(
    {
      body: {
        code: request.code ?? undefined,
        error: request.error ?? undefined,
        iss: request.iss ?? undefined,
        platform: request.platform,
        state: request.state,
      },
      headers: tokenHeaders(token),
      path: "/api/connect-links/complete",
    },
    EndedSchema
  );

/** The accounts the holder picked among those the sign-in reached. */
export const chooseHostedAccounts = (
  token: string,
  request: {
    readonly platform: SocialPlatform;
    readonly selection: string;
    readonly picked: readonly string[];
  }
) =>
  callRoute(
    {
      body: {
        picked: request.picked,
        platform: request.platform,
        selection: request.selection,
      },
      headers: tokenHeaders(token),
      path: "/api/connect-links/accounts",
    },
    EndedSchema
  );

/** A sign-in with a secret the holder gives on the page (Bluesky's handle and app password). */
export const connectHostedSecret = (
  token: string,
  request: {
    readonly platform: SocialPlatform;
    readonly identifier: string;
    readonly secret: string;
  }
) =>
  callRoute(
    {
      body: {
        identifier: request.identifier === "" ? undefined : request.identifier,
        platform: request.platform,
        secret: request.secret,
      },
      headers: tokenHeaders(token),
      path: "/api/connect-links/secret",
    },
    EndedSchema
  );

/**
 * Why a hosted step failed, as the page words it (`ConnectLink.errors`):
 * `notFound` for a link that opens nothing or a platform it no longer
 * waits on, the platform's refusal by its reason, or `unknown`.
 */
export type HostedErrorKey =
  | "accountMismatch"
  | "authorizationFailed"
  | "connectLimited"
  | "denied"
  | "invalidHandle"
  | "invalidInstance"
  | "invalidState"
  | "instanceNotAllowed"
  | "linkCompleted"
  | "linkExpired"
  | "linkRevoked"
  | "noAccounts"
  | "notConfigured"
  | "notFound"
  | "planLimit"
  | "platformNotOffered"
  | "platformNotSupported"
  | "platformUnreachable"
  | "tooMany"
  | "tooManyAttempts"
  | "unknown";

/** A failed step: why, and where the page may send the browser back. */
export interface HostedFailure {
  readonly error: HostedErrorKey;
  readonly returnTo: string | null;
}

const reasons = new Map<string, HostedErrorKey>([
  ["credentialsRefused", "invalidHandle"],
  ["denied", "denied"],
  ["failed", "authorizationFailed"],
  ["invalidServer", "invalidInstance"],
  ["serverNotAllowed", "instanceNotAllowed"],
]);

/** A refusal of the link's routes, in the page's words. */
export const hostedErrorOf = (refused: RouteRefused): HostedErrorKey => {
  switch (refused.kind) {
    case "LinkNotFound":
    case "NotFound": {
      return "notFound";
    }

    case "LinkUnusable": {
      return "linkCompleted";
    }

    case "NotConnectable": {
      return "platformNotSupported";
    }

    case "ConnectLimited": {
      return "connectLimited";
    }

    case "InvalidConnectState": {
      return "invalidState";
    }

    case "ReconnectMismatch": {
      return "accountMismatch";
    }

    case "LimitReached":
    case "PaymentRequired": {
      return "planLimit";
    }

    case "Unavailable": {
      return "platformUnreachable";
    }

    case "SignInRefused": {
      return reasons.get(refused.reason ?? "") ?? "authorizationFailed";
    }

    default: {
      return "unknown";
    }
  }
};

const failed = (error: HostedErrorKey): HostedFailure => ({
  error,
  returnTo: null,
});

/** What a hosted step ended with, or none if it worked. */
export const hostedFailureOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<HostedFailure> =>
  Exit.isFailure(exit)
    ? Option.some(
        Cause.findErrorOption(exit.cause).pipe(
          Option.filter(
            (error): error is E & RouteRefused => error instanceof RouteRefused
          ),
          Option.match({
            onNone: () => failed("unknown"),
            onSome: (refused) => failed(hostedErrorOf(refused)),
          })
        )
      )
    : Option.none();

/**
 * Whether a link that failed this way can be tried again from its page:
 * not once it is over, nor when it opens nothing.
 */
export const canRetry = (error: HostedErrorKey): boolean =>
  ![
    "linkCompleted",
    "linkExpired",
    "linkRevoked",
    "notFound",
    "tooManyAttempts",
  ].includes(error);
