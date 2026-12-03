import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, SocialPlatform } from "../Platform.ts";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { Locale } from "./CreateLink.command.ts";

const Open = Schema.TaggedStruct("Open", {
  workspaceId: WorkspaceId,
  platforms: Schema.Array(SocialPlatform),
  waiting: Schema.Array(SocialPlatform),
  accountId: Schema.NullOr(SocialAccountId),
  login: Schema.NullOr(Login),
  locale: Schema.NullOr(Locale),
  returnUrl: Schema.NullOr(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  /** The digest of the browser that started the last sign-in, and its platform: the server checks them before the platform sees a code. Never shown. */
  browser: Schema.NullOr(Schema.String),
  startedPlatform: Schema.NullOr(SocialPlatform),
});

export const HostedState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Open,
  Schema.TaggedStruct("Closed", {
    status: Schema.Literals(["completed", "revoked", "expired"]),
    returnUrl: Schema.NullOr(Schema.String),
  }),
]);
export type HostedState = typeof HostedState.Type;

const close = (v: HostedState, status: "completed" | "revoked" | "expired"): HostedState =>
  v._tag === "Open" ? { _tag: "Closed" as const, status, returnUrl: v.returnUrl } : v;

/**
 * What the hosted page shows the holder of a link's token, and what the
 * server needs to act for them (the workspace, the account to connect
 * again, the way in): the platforms still waiting, its language and where
 * it returns. Internal: no middleware, so only the in-process InternalApi
 * serves it, after the server matched the token.
 */
export class Hosted extends Domain.View(
  "Hosted",
  {
    from: [ConnectLink],
    key: ConnectLink,
    state: HostedState,
    initial: { _tag: "Unknown" },
    evolve: {
      LinkCreated: (_, e) => ({
        _tag: "Open" as const,
        workspaceId: e.workspaceId,
        platforms: e.platforms,
        waiting: e.platforms,
        accountId: e.accountId,
        login: e.login,
        locale: e.locale,
        returnUrl: e.returnUrl,
        expiresAt: e.expiresAt,
        browser: null,
        startedPlatform: null,
      }),
      LinkStarted: (v, e) =>
        v._tag === "Open" ? { ...v, browser: e.browser, startedPlatform: e.platform } : v,
      LinkProgressed: (v, e) =>
        v._tag === "Open"
          ? { ...v, waiting: v.waiting.filter((platform) => platform !== e.platform) }
          : v,
      LinkCompleted: (v) => close(v, "completed"),
      LinkRevoked: (v) => close(v, "revoked"),
      LinkExpired: (v) => close(v, "expired"),
    },
  },
  {
    description:
      "A connect link as its hosted page shows it to whoever holds its token: the platforms waiting, its language and where it returns.",
  },
) {}
