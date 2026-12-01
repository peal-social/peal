import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import type { Choice } from "peal-domain-notifications/Preferences/ChoosePreferences.command";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import type { EmailChange } from "peal-domain-notifications/Preferences/Email";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import {
  AccessApi,
  inWorkspace,
  NotificationsApi,
  SocialAccountsApi,
} from "#api/domain.ts";

// The notifications model as the account menu, the notices page and the
// preferences read and change it: a person's own notices, across their
// workspaces, never a workspace's. Every call is the person's (no
// workspace header): the model answers it to them alone. A change passes
// `noticesKeys` or `preferencesKeys`, which reads the count, every page
// and the choices again.

export const noticesKeys: readonly string[] = ["notices"];

export const preferencesKeys: readonly string[] = ["notification-preferences"];

/** How many of the person's notices are unread. */
export const unreadAtom = Atom.family((userId: string) =>
  domainRuntime
    .atom(
      NotificationsApi.Client.pipe(
        Effect.flatMap((notices) =>
          notices.Unread({ userId: UserId.make(userId) })
        ),
        Effect.map(({ count }) => count)
      )
    )
    .pipe(Atom.withReactivity(noticesKeys))
);

/** The key of a page of a person's notices: theirs, and the previous page's cursor ("" for the first). */
export const noticePageKey = (userId: string, after: string | null) =>
  `${userId} ${after ?? ""}`;

/** A page of the person's notices, newest first. */
export const noticePageAtom = Atom.family((key: string) => {
  const [userId = "", after = ""] = key.split(" ");

  return domainRuntime
    .atom(
      NotificationsApi.Client.pipe(
        Effect.flatMap((notices) =>
          notices.List(
            { userId: UserId.make(userId) },
            after === "" ? { take: 30 } : { after, take: 30 }
          )
        )
      )
    )
    .pipe(Atom.withReactivity(noticesKeys));
});

/** Marks one notice read, sent once. */
export const markRead = domainRuntime.fn(
  (input: { readonly userId: string; readonly noticeId: string }) =>
    NotificationsApi.Client.pipe(
      Effect.flatMap((notices) =>
        sendOnce((commandId) =>
          notices.MarkRead(
            {
              noticeId: NoticeId.make(input.noticeId),
              userId: UserId.make(input.userId),
            },
            { commandId, consistency: "strong" }
          )
        )
      )
    ).pipe(Reactivity.mutation(noticesKeys))
);

/** Marks every notice read, up to now, sent once. */
export const markAllRead = domainRuntime.fn((userId: string) =>
  NotificationsApi.Client.pipe(
    Effect.flatMap((notices) =>
      sendOnce((commandId) =>
        notices.MarkAllRead(
          { userId: UserId.make(userId) },
          { commandId, consistency: "strong" }
        )
      )
    )
  ).pipe(Reactivity.mutation(noticesKeys))
);

// What a person who never chose gets, as the model applies it.
const defaultChoice: Choice = { email: defaultEmail, everyPost: false };

/** The person's choices, live: the model's defaults until they first choose. */
export const choicesAtom = Atom.family((userId: string) => {
  const key = UserId.make(userId);

  return liveView({
    follow: Stream.unwrap(
      NotificationsApi.Client.pipe(
        Effect.map((notices) => notices.Choices.watch(key))
      )
    ).pipe(Stream.map(({ state }) => state ?? defaultChoice)),
    keys: preferencesKeys,
    read: NotificationsApi.Client.pipe(
      Effect.flatMap((notices) => notices.Choices.get(key)),
      Effect.map((state): Choice => state ?? defaultChoice)
    ),
  });
});

/** One change of the choices: some email categories, or every post. */
export type PreferencesChange =
  | { readonly email: EmailChange }
  | { readonly everyPost: boolean };

/** Changes some of the person's choices: only what it names moves. */
export const choosePreferences = domainRuntime.fn(
  (input: { readonly userId: string; readonly change: PreferencesChange }) =>
    NotificationsApi.Client.pipe(
      Effect.flatMap((notices) =>
        sendOnce((commandId) =>
          notices.ChoosePreferences(
            { ...input.change, userId: UserId.make(input.userId) },
            { commandId, consistency: "strong" }
          )
        )
      )
    ).pipe(Reactivity.mutation(preferencesKeys))
);

/** A social account as a notice names it. */
export interface NamedAccount {
  readonly platform: string;
  readonly handle: string;
}

/** What a notice names: the person's workspaces, and each one's social accounts. */
export interface NoticeNames {
  readonly workspaces: ReadonlyMap<string, string>;
  readonly accounts: ReadonlyMap<string, NamedAccount>;
}

/**
 * The names a person's notices need, read once a page: their workspaces
 * (the access model's `Workspaces`), and the social accounts of each that
 * they may read. A workspace whose accounts are refused names none: its
 * notices say "a disconnected channel".
 */
export const noticeNamesAtom = Atom.family((_userId: string) =>
  domainRuntime.atom(
    Effect.gen(function* noticeNames() {
      const access = yield* AccessApi.Client;
      const socialAccounts = yield* SocialAccountsApi.Client;

      const { workspaces } = yield* access
        .Workspaces({})
        .pipe(Effect.orElseSucceed(() => ({ workspaces: [] })));

      const rosters = yield* Effect.forEach(
        workspaces,
        ({ workspaceId }) =>
          socialAccounts.Roster.get(
            WorkspaceId.make(workspaceId),
            inWorkspace(workspaceId)
          ).pipe(
            Effect.map((roster) =>
              Object.entries(roster?.accounts ?? {}).map(
                ([id, entry]) =>
                  [
                    id,
                    { handle: entry.handle, platform: entry.platform },
                  ] as const
              )
            ),
            Effect.orElseSucceed(() => [])
          ),
        { concurrency: 4 }
      );

      return {
        accounts: new Map(rosters.flat()),
        workspaces: new Map(
          workspaces.map(({ name, workspaceId }) => [workspaceId, name])
        ),
      } satisfies NoticeNames;
    })
  )
);
