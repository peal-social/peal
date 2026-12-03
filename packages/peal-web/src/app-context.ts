import { Effect, Layer, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { Command, Query } from "effect/ui";
import { Toaster } from "effect/ui/kit";
import { serverUrl } from "#api/server-url.ts";
import { authClient } from "#auth/client.ts";
import { tellOtherTabs } from "#auth/session-news.ts";
import { keepSignedOutNotice, SignedOutNoticeSchema, tabStorage } from "#auth/signed-out-notice.ts";
import { markLeaving } from "#auth/tab-person.ts";
import type { Locale } from "#routes.ts";

export const SessionUserSchema = Schema.Struct({
  activeWorkspaceId: Schema.NullOr(Schema.String),
  email: Schema.String,
  emailVerified: Schema.Boolean,
  id: Schema.String,
  impersonatedBy: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  name: Schema.String,
  role: Schema.NullOr(Schema.String),
  twoFactorEnabled: Schema.Boolean,
});

export type SessionUser = typeof SessionUserSchema.Type;

export const SessionStateSchema = Schema.Struct({
  hasPassword: Schema.Boolean,
  user: Schema.NullOr(SessionUserSchema),
});

export type SessionState = typeof SessionStateSchema.Type;

const emptySession: SessionState = { hasPassword: false, user: null };

const fetchSessionUser = async (
  base: string,
  headers: Record<string, string>,
): Promise<SessionUser | null> => {
  const res = await fetch(`${base}/api/auth/get-session?disableCookieCache=true`, {
    credentials: "include",
    headers,
  });

  if (!res.ok) {
    return null;
  }

  return parseSessionUser(await res.json());
};

const fetchHasPassword = async (
  base: string,
  headers: Record<string, string>,
): Promise<boolean> => {
  const res = await fetch(`${base}/api/me`, {
    credentials: "include",
    headers,
  });

  if (!res.ok) {
    return true;
  }

  const body = (await res.json()) as Record<string, unknown>;

  return typeof body["hasPassword"] === "boolean" ? body["hasPassword"] : true;
};

const parseSessionUser = (raw: unknown): SessionUser | null => {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const record = raw as Record<string, unknown>;

  const userObj = (
    typeof record["user"] === "object" && record["user"] !== null ? record["user"] : null
  ) as Record<string, unknown> | null;

  const sessionObj = (
    typeof record["session"] === "object" && record["session"] !== null ? record["session"] : null
  ) as Record<string, unknown> | null;

  if (userObj === null || typeof userObj["id"] !== "string") {
    return null;
  }

  return {
    activeWorkspaceId:
      typeof sessionObj?.["activeWorkspaceId"] === "string"
        ? sessionObj["activeWorkspaceId"]
        : null,
    email: typeof userObj["email"] === "string" ? userObj["email"] : "",
    emailVerified: Boolean(userObj["emailVerified"]),
    id: userObj["id"],
    impersonatedBy:
      typeof sessionObj?.["impersonatedBy"] === "string" ? sessionObj["impersonatedBy"] : null,
    language:
      typeof userObj["locale"] === "string"
        ? userObj["locale"]
        : typeof userObj["language"] === "string"
          ? userObj["language"]
          : null,
    name: typeof userObj["name"] === "string" ? userObj["name"] : "",
    role: typeof userObj["role"] === "string" ? userObj["role"] : null,
    twoFactorEnabled: Boolean(userObj["twoFactorEnabled"]),
  };
};

/**
 * Effect UI Query service that loads the current Better Auth session + `/api/me`
 * facts on both server (forwarding the request cookie) and browser.
 */
export class CurrentSessionQuery extends Query.Service<CurrentSessionQuery>()(
  "peal/CurrentSession",
  {
    args: Schema.Struct({}),
    error: Schema.Never,
    staleTime: "10 seconds",
    success: SessionStateSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(() =>
      Effect.gen(function* layer() {
        const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);

        const isServer = Option.isSome(request);

        const cookie = Option.match(request, {
          onNone: () => {},
          onSome: (req) => req.headers["cookie"],
        });

        const base = isServer
          ? (yield* serverUrl.pipe(Effect.orDie)).replace(/\/+$/u, "")
          : globalThis.location.origin;

        const headers: Record<string, string> = {};

        if (cookie !== undefined) {
          headers["cookie"] = cookie;
        }

        const session = yield* Effect.tryPromise({
          catch: () => null,
          try: () => fetchSessionUser(base, headers),
        }).pipe(Effect.orElseSucceed(() => null));

        if (session === null) {
          return emptySession;
        }

        const hasPassword = yield* Effect.tryPromise({
          catch: () => true,
          try: () => fetchHasPassword(base, headers),
        }).pipe(Effect.orElseSucceed(() => true));

        return { hasPassword, user: session };
      }),
    ),
  );
}

/**
 * Single sanctioned sign-out command (AGENTS.md): signs out with Better Auth,
 * tells other tabs, optionally stores a signed-out notice, and loads anew.
 */
export class SignOutCommand extends Command.Service<SignOutCommand>()("peal/SignOut", {
  args: Schema.Struct({
    notice: Schema.optionalKey(SignedOutNoticeSchema),
    redirectTo: Schema.String,
  }),
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ notice, redirectTo }) =>
      Effect.promise(async () => {
        markLeaving();

        await authClient.signOut().catch(() => {});

        tellOtherTabs({ kind: "signedOut" });

        if (notice !== undefined) {
          const storage = tabStorage();

          if (Option.isSome(storage)) {
            keepSignedOutNotice(storage.value, notice);
          }
        }

        if (globalThis.window !== undefined) {
          globalThis.window.location.assign(redirectTo);
        }
      }),
    ),
  );
}

/** Shows a toast notification via the root `Toaster` service. */
export class ShowToastCommand extends Command.Service<ShowToastCommand>()("peal/ShowToast", {
  args: Schema.Struct({
    description: Schema.optional(Schema.String),
    id: Schema.String,
    title: Schema.String,
    type: Schema.optional(Schema.String),
  }),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const toaster = yield* Toaster;

      return (args) => toaster.add(args);
    }),
  );
}

/** Full-page reload navigation (used when the signed-in person changes). */
export const loadAnew = (href: string): void => {
  markLeaving();

  if (globalThis.window !== undefined) {
    globalThis.window.location.assign(href);
  }
};

export const AppRuntimeServicesLayer = Layer.mergeAll(
  CurrentSessionQuery.layer,
  SignOutCommand.layer,
);

export const effectiveLocale = (urlLocale: Locale, user: SessionUser | null): Locale => {
  if (user?.language === "fr") {
    return "fr";
  }

  if (user?.language === "en") {
    return "en";
  }

  return urlLocale;
};
