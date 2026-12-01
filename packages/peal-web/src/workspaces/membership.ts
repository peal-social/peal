import { Effect, Option } from "effect";
import type { Locale } from "next-intl";
import { notFound } from "next/navigation";
import type { Role } from "peal-domain-shared/Role";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cache } from "react";

import { AccessApi, inWorkspace } from "#api/domain.ts";
import { serverClients } from "#api/server-clients.ts";
import { currentUser, requestCookie } from "#auth/session.ts";
import type { Me } from "#auth/session.ts";
import { redirect } from "#i18n/navigation.ts";
import { homeOfEffect } from "#workspaces/home.ts";
import { permissionsFor } from "#workspaces/permissions.ts";

/** A workspace as its pages need it, for the person signed in. */
export interface Membership {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: Role;
  readonly permissions: readonly string[];
  readonly twoStepRequired: boolean;
  /** Its members' user ids, with their role. */
  readonly members: Readonly<Record<string, Role>>;
}

/**
 * The workspace an address names, for `userId`, as the access model's
 * `Members` view answers the request's cookie: none for a workspace that
 * does not exist or that they are not in (the model answers both alike),
 * and none when the server cannot be read, so the page still renders.
 */
export const membershipEffect = (
  cookie: string,
  workspaceId: string,
  userId: string,
  /** Whether staff act as the person: the server withholds some permissions then. */
  impersonated = false
) =>
  Effect.gen(function* membership() {
    const access = yield* AccessApi.Client;

    const roster = yield* access.Members.get(
      WorkspaceId.make(workspaceId),
      inWorkspace(workspaceId)
    );

    return Option.flatMap(Option.fromNullOr(roster), (found) =>
      Option.map(
        Option.fromNullishOr(found.members[userId]),
        (role): Membership => ({
          id: workspaceId,
          members: found.members,
          name: found.name,
          permissions: permissionsFor(role, impersonated),
          role,
          slug: found.slug,
          twoStepRequired: found.twoStepRequired,
        })
      )
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(serverClients(cookie)),
    Effect.timeout("5 seconds"),
    Effect.catchCause((cause) =>
      Effect.logWarning("A workspace could not be read", cause).pipe(
        Effect.as(Option.none<Membership>())
      )
    )
  );

/** {@link homeOfEffect} with the request's cookie. */
export const homeOf = async (
  active: string | null
): Promise<Option.Option<string>> => {
  const cookie = await requestCookie();

  return cookie === null
    ? Option.none()
    : await Effect.runPromise(
        homeOfEffect(active).pipe(
          Effect.scoped,
          Effect.provide(serverClients(cookie)),
          Effect.catchCause(() => Effect.succeed(Option.none<string>()))
        )
      );
};

/** Who opens a workspace's page, and their membership in it. */
export interface Viewer {
  readonly membership: Membership;
  readonly me: Me;
}

/**
 * For a workspace's pages: the person signed in and their membership in
 * the workspace the address names. Someone signed out is sent to sign in;
 * anyone else who is not a member gets the not-found page.
 */
export const viewerOf = async (
  locale: Locale,
  workspaceId: string
): Promise<Viewer> => {
  const me = await currentUser();

  if (Option.isNone(me)) {
    return redirect({ href: "/login", locale });
  }

  const membership = await membershipOf(workspaceId, me.value.user.id);

  if (Option.isNone(membership)) {
    notFound();
  }

  return { me: me.value, membership: membership.value };
};

/** The same, read once per request for each workspace. */
export const membershipOf = cache(
  async (
    workspaceId: string,
    userId: string
  ): Promise<Option.Option<Membership>> => {
    const cookie = await requestCookie();

    if (cookie === null) {
      return Option.none();
    }

    // Staff acting as the person: the pages offer what the server lets
    // them do, which is less than the person's role.
    const impersonated = Option.match(await currentUser(), {
      onNone: () => false,
      onSome: ({ impersonatedBy }) => impersonatedBy !== null,
    });

    return await Effect.runPromise(
      membershipEffect(cookie, workspaceId, userId, impersonated)
    );
  }
);
