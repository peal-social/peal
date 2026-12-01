import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { ShortLinkStatusSchema } from "peal-contract/ShortLinksGroup";
import { PostId } from "peal-domain-shared/Post.id";

import { domainRuntime } from "#api/atoms.ts";
import { inWorkspace, ShortLinksApi } from "#api/domain.ts";
import { callRoute } from "#api/server-route.ts";

// What the composer and a post's page read of short links: whether this
// server shortens links, what its addresses look like and the workspace's
// default (the public API's status, which the server answers from its
// own setting and the short links model), and the links a post went out
// with (the short links model's `List`).

/** Whether the server shortens links, its addresses, and the workspace's default. */
export type ShortLinkStatus = typeof ShortLinkStatusSchema.Type;

/** The status, read once per workspace. */
export const shortLinkStatus = Atom.family((workspaceId: string) =>
  Atom.make(
    callRoute(
      { path: "/api/v1/links/status", workspaceId },
      ShortLinkStatusSchema
    )
  )
);

/** One short link a post went out with: where it leads, its address, and its clicks. */
export interface PostShortLink {
  readonly code: string;
  readonly destination: string;
  readonly shortUrl: string;
  readonly socialAccountId: string;
  readonly part: number;
  readonly disabled: boolean;
  readonly clicks: number;
}

const keyOf = (workspaceId: string, postId: string) =>
  `${workspaceId} ${postId}`;

/**
 * The links a post went out with, oldest page first (a hundred at most,
 * more than any post has), with their clicks over the model's default
 * days, under the server's base. Needs analytics:read.
 */
export const postShortLinks = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");

  return domainRuntime.atom(
    Effect.all([
      ShortLinksApi.Client.pipe(
        Effect.flatMap((links) =>
          links.List(
            { postId: PostId.make(postId) },
            { ...inWorkspace(workspaceId), take: 100 }
          )
        )
      ),
      callRoute(
        { path: "/api/v1/links/status", workspaceId },
        ShortLinkStatusSchema
      ),
    ]).pipe(
      Effect.map(([page, status]): readonly PostShortLink[] =>
        page.entries.map((link) => ({
          clicks: link.clicks,
          code: link.code,
          destination: link.destination,
          disabled: link.disabled,
          part: link.part,
          shortUrl:
            status.base === null ? link.code : `${status.base}${link.code}`,
          socialAccountId: link.socialAccountId,
        }))
      )
    )
  );
});

/** The key of a post's links. */
export const postShortLinksKey = keyOf;
