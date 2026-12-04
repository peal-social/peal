import { Effect } from "effect";
import type { ArticleRow } from "peal-domain-blogs/Article/ArticleIndex";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState, Change, Status } from "peal-domain-blogs/Article/State";
import { inWorkspace } from "#api/domain.ts";

/** An article on its workspace's list. */
export type ArticleItem = ArticleRow;

/** An article as its editor reads it. */
export interface Article {
  readonly id: string;
  /** The website it is written for. */
  readonly socialAccountId: string;
  readonly content: Content;
  readonly status: Status;
  /** The change of its post on the site under way, if one is. */
  readonly change: Change | null;
}

/** A page of a list, as the model answers it. */
interface Page<A> {
  readonly entries: readonly A[];
  readonly cursor: string | null;
}

/** Every entry of a list, newest first, read page after page. */
export const everyArticle = <A, E, R>(
  read: (cursor: string | undefined) => Effect.Effect<Page<A>, E, R>,
): Effect.Effect<{ readonly items: readonly A[] }, E, R> =>
  Effect.gen(function* everyArticlePage() {
    const items: A[] = [];
    let cursor: string | undefined;

    do {
      const page: Page<A> = yield* read(cursor);

      items.push(...page.entries);
      cursor = page.cursor ?? undefined;
    } while (cursor !== undefined);

    return { items };
  });

/** A command's receipt: the stream it wrote and its version there. */
interface AtLeast {
  readonly stream: string;
  readonly version: number;
}

/** A command's receipt, as a read waits for it: its stream and version. */
export const receiptOf = (answer: AtLeast): AtLeast => ({
  stream: answer.stream,
  version: answer.version,
});

/** How many articles a page of the list holds: the most the model gives. */
const pageSize = 100;

/**
 * How a page of the list is asked: the next one after its cursor; the
 * first one waiting for what this tab wrote last, when it wrote anything.
 */
export const listOptionsOf = (
  workspaceId: string,
  after: string | undefined,
  written: AtLeast | null,
) => {
  const options = { ...inWorkspace(workspaceId), take: pageSize };

  if (after !== undefined) {
    return { ...options, after };
  }

  return written === null ? options : { ...options, atLeast: written };
};

/** The article an article's `Details` holds, or none once deleted. */
export const articleOf = (id: string, state: ArticleState | null): Article | null =>
  state?._tag === "Created"
    ? {
        change: state.change,
        content: state.content,
        id,
        socialAccountId: state.socialAccountId,
        status: state.status,
      }
    : null;
