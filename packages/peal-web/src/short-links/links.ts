import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, ShortLinksApi } from "#api/domain.ts";

// The short links model as the screens read and change it: the
// workspace's default for new posts, its links with their clicks, and one
// link's clicks by day, each view live.

/** A page's call options: its workspace, and where the previous page ended. */
const pageOptions = (workspaceId: string, after: string, take: number) =>
  after === ""
    ? { ...inWorkspace(workspaceId), take }
    : { ...inWorkspace(workspaceId), after, take };

/** What reads a workspace's short links again once a change lands. */
export const shortLinksChanged = (workspaceId: string): readonly string[] => [
  `short-links:${workspaceId}`,
];

/** Whether new posts shorten their links, by default. */
export const defaultAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      ShortLinksApi.Client.pipe(
        Effect.map((links) =>
          links.Default.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: shortLinksChanged(workspaceId),
    read: ShortLinksApi.Client.pipe(
      Effect.flatMap((links) =>
        links.Default.get(key, inWorkspace(workspaceId))
      )
    ),
  });
});

/** Sets whether new posts shorten their links, sent once. */
export const chooseDefault = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly byDefault: boolean;
    readonly commandId?: string;
  }) =>
    ShortLinksApi.Client.pipe(
      Effect.flatMap((links) =>
        sendOnce(
          (commandId) =>
            links.ChooseDefault(
              {
                byDefault: input.byDefault,
                workspaceId: WorkspaceId.make(input.workspaceId),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(shortLinksChanged(input.workspaceId)))
);

/**
 * A page of the workspace's links, newest first, each with its clicks over
 * the 30 days that end today, the model's default range; `after` is the
 * previous page's cursor ("" for the first).
 */
export const linksPageAtom = Atom.family((key: string) => {
  const [workspaceId = "", after = ""] = key.split(" ");

  return domainRuntime
    .atom(
      ShortLinksApi.Client.pipe(
        Effect.flatMap((links) =>
          links.List({}, pageOptions(workspaceId, after, 25))
        )
      )
    )
    .pipe(Atom.withReactivity(shortLinksChanged(workspaceId)));
});

/** The key of a page of a workspace's links. */
export const linksPageKey = (workspaceId: string, after: string | null) =>
  `${workspaceId} ${after ?? ""}`;

/** One link's clicks by UTC day, live. */
export const clicksAtom = Atom.family((key: string) => {
  const [workspaceId = "", code = ""] = key.split(" ");
  const link = ShortCode.make(code);

  return liveView({
    follow: Stream.unwrap(
      ShortLinksApi.Client.pipe(
        Effect.map((links) =>
          links.Clicks.watch(link, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: shortLinksChanged(workspaceId),
    read: ShortLinksApi.Client.pipe(
      Effect.flatMap((links) =>
        links.Clicks.get(link, inWorkspace(workspaceId))
      )
    ),
  });
});
