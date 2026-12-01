import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { ArticleRow } from "peal-domain-blogs/Article/ArticleIndex";
import type { Content } from "peal-domain-blogs/Article/Content";
import type {
  ArticleState,
  Change,
  Status,
} from "peal-domain-blogs/Article/State";
import type { When } from "peal-domain-blogs/Schedule/Schedule";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { BlogsApi, inWorkspace } from "#api/domain.ts";

// The blogs model as the articles' screens read and change it: a list of
// the workspace's articles (`List`, of one website or all, every page),
// one article's `Details`, live, and the commands. Every command names the
// article by an id this tab draws, kept for its retries. A change reads
// the lists again through `articlesKeys`; a deletion through
// `articleListChanged` alone, as the article's page, still open when the
// answer lands, would ask for it and find it gone.

/** What refreshes a workspace's articles once a change lands. */
export const articlesKeys = (workspaceId: string): readonly string[] => [
  `articles:${workspaceId}`,
];

/** What reads the list of a workspace's articles again, and no article. */
export const articleListChanged = (workspaceId: string): readonly string[] => [
  `article-list:${workspaceId}`,
];

/** What the list of a workspace's articles is read again for. */
export const articleListKeys = (workspaceId: string): readonly string[] => [
  ...articlesKeys(workspaceId),
  ...articleListChanged(workspaceId),
];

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
  read: (cursor: string | undefined) => Effect.Effect<Page<A>, E, R>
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

/**
 * The last article command this tab sent in each workspace, by its receipt:
 * the list's first page waits until the list holds what it wrote, as the
 * list is a projection the model writes a moment after the command (a
 * second at most), so an article saved and its blog opened at once shows.
 */
export const lastWritten = Atom.family((_workspaceId: string) =>
  // Kept while the tab lives: written by a command while no list reads
  // it, it must still hold the receipt when the next list asks.
  Atom.make<AtLeast | null>(null).pipe(Atom.keepAlive)
);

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
  written: AtLeast | null
) => {
  const options = { ...inWorkspace(workspaceId), take: pageSize };

  if (after !== undefined) {
    return { ...options, after };
  }

  return written === null ? options : { ...options, atLeast: written };
};

/**
 * The workspace's articles, newest first, every page of them, of one
 * website when its key names one (`<workspace> <website>`), or all.
 */
export const articlesAtom = Atom.family((key: string) => {
  const [workspaceId = "", site = ""] = key.split(" ");

  return domainRuntime
    .atom((get) => {
      const written = get(lastWritten(workspaceId));

      return BlogsApi.Client.pipe(
        Effect.flatMap((blogs) =>
          everyArticle((after) =>
            blogs.List(
              site === ""
                ? {}
                : { socialAccountId: SocialAccountId.make(site) },
              listOptionsOf(workspaceId, after, written)
            )
          )
        )
      );
    })
    .pipe(Atom.withReactivity(articleListKeys(workspaceId)));
});

/** The key of a website's articles, or of all the workspace's. */
export const articlesKeyOf = (workspaceId: string, site?: string): string =>
  site === undefined ? workspaceId : `${workspaceId} ${site}`;

/** The article an article's `Details` holds, or none once deleted. */
export const articleOf = (
  id: string,
  state: ArticleState | null
): Article | null =>
  state?._tag === "Created"
    ? {
        change: state.change,
        content: state.content,
        id,
        socialAccountId: state.socialAccountId,
        status: state.status,
      }
    : null;

/** One article of the workspace, live (`<workspace> <article>`). */
export const articleAtom = Atom.family((key: string) => {
  const [workspaceId = "", id = ""] = key.split(" ");
  const articleId = ArticleId.make(id);

  return liveView({
    follow: Stream.unwrap(
      BlogsApi.Client.pipe(
        Effect.map((blogs) =>
          blogs.Details.watch(articleId, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => articleOf(id, state))),
    keys: articlesKeys(workspaceId),
    read: BlogsApi.Client.pipe(
      Effect.flatMap((blogs) =>
        blogs.Details.get(articleId, inWorkspace(workspaceId))
      ),
      Effect.map((state) => articleOf(id, state))
    ),
  });
});

/** The key of one article. */
export const articleKeyOf = (workspaceId: string, articleId: string): string =>
  `${workspaceId} ${articleId}`;

/** A new article's id, drawn once per article and kept for its retries. */
export const newArticleId = (): string =>
  `art_${globalThis.crypto.randomUUID()}`;

interface Command {
  readonly workspaceId: string;
  readonly articleId: string;
  readonly commandId?: string;
}

/** What a command's function is given to keep its receipt. */
interface Keeper {
  readonly set: (atom: Atom.Writable<AtLeast | null>, value: AtLeast) => void;
}

const sent = <A extends AtLeast, E, R>(
  input: Command,
  keys: readonly string[],
  keeper: Keeper,
  send: (
    articleId: ArticleId,
    options: ReturnType<typeof inWorkspace> & { readonly commandId: string }
  ) => Effect.Effect<A, E, R>
) =>
  sendOnce(
    (commandId) =>
      send(ArticleId.make(input.articleId), {
        ...inWorkspace(input.workspaceId),
        commandId,
      }),
    input.commandId
  ).pipe(
    // The lists read again wait for what this command wrote.
    Effect.tap((answer) =>
      Effect.sync(() => {
        keeper.set(lastWritten(input.workspaceId), receiptOf(answer));
      })
    ),
    Reactivity.mutation(keys)
  );

/** Writes a new article for a website, as a draft. */
export const createArticle = domainRuntime.fn(
  (
    input: Command & { readonly site: string; readonly content: Content },
    get
  ) =>
    BlogsApi.Client.pipe(
      Effect.flatMap((blogs) =>
        sent(
          input,
          articlesKeys(input.workspaceId),
          get,
          (articleId, options) =>
            blogs.CreateArticle(
              {
                articleId,
                content: input.content,
                socialAccountId: SocialAccountId.make(input.site),
                workspaceId: WorkspaceId.make(input.workspaceId),
              },
              options
            )
        )
      )
    )
);

/** Changes what a draft, or an article that failed, says. */
export const editArticle = domainRuntime.fn(
  (input: Command & { readonly content: Content }, get) =>
    BlogsApi.Client.pipe(
      Effect.flatMap((blogs) =>
        sent(
          input,
          articlesKeys(input.workspaceId),
          get,
          (articleId, options) =>
            blogs.EditArticle({ articleId, content: input.content }, options)
        )
      )
    )
);

/** Gives an article its time: now, or an instant in a zone. */
export const scheduleArticle = domainRuntime.fn(
  (input: Command & { readonly when: When }, get) =>
    BlogsApi.Client.pipe(
      Effect.flatMap((blogs) =>
        sent(
          input,
          articlesKeys(input.workspaceId),
          get,
          (articleId, options) =>
            blogs.ScheduleArticle({ articleId, when: input.when }, options)
        )
      )
    )
);

/** Sends an article that failed, or is left to check, again now. */
export const retryArticle = domainRuntime.fn((input: Command, get) =>
  BlogsApi.Client.pipe(
    Effect.flatMap((blogs) =>
      sent(input, articlesKeys(input.workspaceId), get, (articleId, options) =>
        blogs.RetryArticle({ articleId }, options)
      )
    )
  )
);

/** Takes a scheduled article back to draft. */
export const unscheduleArticle = domainRuntime.fn((input: Command, get) =>
  BlogsApi.Client.pipe(
    Effect.flatMap((blogs) =>
      sent(input, articlesKeys(input.workspaceId), get, (articleId, options) =>
        blogs.UnscheduleArticle({ articleId }, options)
      )
    )
  )
);

/** Deletes an article from Peal; what is on the site stays. */
export const deleteArticle = domainRuntime.fn((input: Command, get) =>
  BlogsApi.Client.pipe(
    Effect.flatMap((blogs) =>
      sent(
        input,
        articleListChanged(input.workspaceId),
        get,
        (articleId, options) => blogs.DeleteArticle({ articleId }, options)
      )
    )
  )
);

/** Asks the site to change what a published article's post says. */
export const updateArticleOnSite = domainRuntime.fn(
  (input: Command & { readonly content: Content }, get) =>
    BlogsApi.Client.pipe(
      Effect.flatMap((blogs) =>
        sent(
          input,
          articlesKeys(input.workspaceId),
          get,
          (articleId, options) =>
            blogs.UpdateArticle({ articleId, content: input.content }, options)
        )
      )
    )
);

/** Asks the site to take a published article's post off. */
export const unpublishArticle = domainRuntime.fn((input: Command, get) =>
  BlogsApi.Client.pipe(
    Effect.flatMap((blogs) =>
      sent(input, articlesKeys(input.workspaceId), get, (articleId, options) =>
        blogs.UnpublishArticle({ articleId }, options)
      )
    )
  )
);
