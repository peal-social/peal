import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { PostStatus } from "./Post.command.ts";

/**
 * `WorkspacePosts` keeps all posts of a workspace in one stored value, which every read loads and
 * every event writes again. These limits keep it at a size the server can read, in characters of
 * JSON. Open posts have the lower one, so a workspace that reached it still lists what it finished.
 */
export const maxWorkspacePostsLength = 8 * 1024 * 1024;
export const maxOpenPostsLength = 6 * 1024 * 1024;

interface ListedPost {
  readonly status: PostStatus;
}

const encodeEntry = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown));

// A batch of events measures the same entries again and again.
const measured = new WeakMap<WeakKey, number>();

/** How long an entry of a list is, in characters of JSON. */
export const lengthOf = <Entry extends WeakKey>(entry: Entry): number => {
  const known = measured.get(entry);
  if (known !== undefined) {
    return known;
  }

  const length = Option.getOrElse(encodeEntry(entry), () => "").length;
  measured.set(entry, length);

  return length;
};

const lengthOfAll = (posts: Readonly<Record<string, ListedPost>>): number =>
  Object.values(posts).reduce((length, post) => length + lengthOf(post), 0);

/** Nothing happens to these any more. A failed post can still be sent again. */
const isFinished = (post: ListedPost): boolean =>
  post.status === "published" || post.status === "cancelled";

/** How long the posts of `posts` that are not finished are together, `exceptPostId` left out. */
export const openPostsLength = (
  posts: Readonly<Record<string, ListedPost>>,
  exceptPostId: string,
): number =>
  lengthOfAll(Record.filter(posts, (post, id) => id !== exceptPostId && !isFinished(post)));

/**
 * Makes room in a list of posts that is longer than `maxWorkspacePostsLength`, once `changedPostId`
 * was added or edited. The oldest finished posts are shortened first, then left out. Commands are
 * refused before open posts alone fill the list, so only changes sent faster than the list follows
 * get further: a new post is then left out, and an edited one is shortened with `withoutContent`.
 */
export const fitWorkspacePosts = <Post extends ListedPost>(options: {
  readonly changedPostId: string;
  readonly isNew: boolean;
  readonly posts: Readonly<Record<string, Post>>;
  readonly shorten: (post: Post) => Post;
  readonly withoutContent: (post: Post) => Post;
}): Readonly<Record<string, Post>> => {
  const { changedPostId, isNew, posts, shorten, withoutContent } = options;
  let length = lengthOfAll(posts);
  if (length <= maxWorkspacePostsLength) {
    return posts;
  }

  const kept = new Map(Object.entries(posts));
  const replace = (id: string, change: (post: Post) => Post | undefined): void => {
    const post = kept.get(id);
    if (post === undefined || length <= maxWorkspacePostsLength) {
      return;
    }

    const next = change(post);
    length += (next === undefined ? 0 : lengthOf(next)) - lengthOf(post);
    if (next === undefined) {
      kept.delete(id);
    } else {
      kept.set(id, next);
    }
  };

  const finished = Object.keys(posts).filter((id) => {
    const post = posts[id];

    return id !== changedPostId && post !== undefined && isFinished(post);
  });
  for (const id of finished) {
    replace(id, shorten);
  }
  for (const id of finished) {
    replace(id, () => undefined);
  }
  replace(changedPostId, isNew ? () => undefined : withoutContent);

  return Object.fromEntries(kept);
};
