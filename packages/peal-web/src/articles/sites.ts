import { Effect, Stream } from "effect";
import { Atom } from "effect/reactivity";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry } from "peal-domain-social-accounts/Account/Roster.view";
import { SitePlatform } from "peal-domain-social-accounts/Platform";

import { liveView } from "#api/atoms.ts";
import { inWorkspace, SocialAccountsApi } from "#api/domain.ts";

// The workspace's social accounts as the blogs' and the webhooks' screens
// read them: the social accounts model's `Roster`, live. The websites are
// the accounts on a site platform, which articles go to.

/** A social account of the workspace, by its id. */
export interface SocialAccount {
  readonly id: string;
  readonly platform: Entry["platform"];
  readonly handle: string;
  readonly displayName: string | null;
  readonly label: string | null;
  readonly status: Entry["status"];
}

/** A website: a social account on a site platform. */
export type Site = SocialAccount & { readonly platform: SitePlatform };

/** What reads the roster again once a change lands. */
export const rosterChanged = (workspaceId: string): readonly string[] => [
  `social-accounts:${workspaceId}`,
];

/** The roster's accounts, as a list in the order of their names. */
export const accountsOf = (
  roster: { readonly accounts: Readonly<Record<string, Entry>> } | null
): readonly SocialAccount[] =>
  Object.entries(roster?.accounts ?? {})
    .map(([id, entry]) => ({
      displayName: entry.displayName,
      handle: entry.handle,
      id,
      label: entry.label,
      platform: entry.platform,
      status: entry.status,
    }))
    .toSorted((a, b) => accountTitle(a).localeCompare(accountTitle(b)));

const isSitePlatform = (platform: string): platform is SitePlatform =>
  SitePlatform.literals.some((site) => site === platform);

/** The websites among the accounts. */
export const sitesOf = (accounts: readonly SocialAccount[]): readonly Site[] =>
  accounts.flatMap((account) =>
    isSitePlatform(account.platform)
      ? [{ ...account, platform: account.platform }]
      : []
  );

/**
 * An account's main name where its handle is written beside it anyway:
 * the workspace's name for it, else the platform's, else the handle.
 */
export const accountTitle = ({
  displayName,
  handle,
  label,
}: Pick<SocialAccount, "displayName" | "handle" | "label">): string =>
  label ?? displayName ?? handle;

/**
 * The words that name an account on one line: the workspace's name for it
 * with the handle beside it, or the handle alone.
 */
export const accountName = ({
  handle,
  label,
}: Pick<SocialAccount, "handle" | "label">): string =>
  label === null ? handle : `${label} (${handle})`;

/** The workspace's social accounts, live. */
export const rosterAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      SocialAccountsApi.Client.pipe(
        Effect.map((accounts) =>
          accounts.Roster.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => accountsOf(state))),
    keys: rosterChanged(workspaceId),
    read: SocialAccountsApi.Client.pipe(
      Effect.flatMap((accounts) =>
        accounts.Roster.get(key, inWorkspace(workspaceId))
      ),
      Effect.map(accountsOf)
    ),
  });
});

/** The workspace's websites, live. */
export const sitesAtom = Atom.family((workspaceId: string) =>
  Atom.mapResult(rosterAtom(workspaceId), sitesOf)
);
