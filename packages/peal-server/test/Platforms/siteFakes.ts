import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Incoming, Reply } from "./fakeServers.ts";
import { textOf } from "./fakeText.ts";

// Stand-ins for the four blog sites, speaking their documented shapes
// behind `fakeHttp`: a self-hosted WordPress site and WordPress.com
// (REST API core routes), DEV (Forem's API v1) and Hashnode (GraphQL).
// Each keeps what it was sent. Synthetic data only.

/** A post a fake site holds. */
export interface SitePost {
  readonly id: number;
  readonly author: number;
  title: string;
  content: string;
  status: string;
  featured: number;
  tags: ReadonlyArray<number>;
  categories: ReadonlyArray<number>;
  dateGmt: string | null;
  modifiedGmt: string;
  trashed: boolean;
}

const nowGmt = () => new Date().toISOString().slice(0, 19);

export const wordpressUser = "synthetic-editor";
export const wordpressPassword = "synth etic appl icat ionp assw";

/**
 * A WordPress site at `origin`: its home page names its API by a `Link`
 * header, after a redirect from the bare address; its API at
 * `/wp-json/`; the user `synthetic-editor` (id 7) with the application
 * password above may publish. `prefix` serves the same routes under
 * WordPress.com's `/wp/v2/sites/{id}/` (then the bearer token
 * `synthetic-com-token` opens it).
 */
export const fakeWordPress = (origin: string, options: { readonly com?: boolean } = {}) => {
  const posts: Array<SitePost> = [];
  const media: Array<{ readonly id: number; readonly fileName: string; readonly size: number }> =
    [];
  const terms: Record<
    "tags" | "categories",
    Array<{ readonly id: number; readonly name: string }>
  > = { tags: [], categories: [{ id: 1, name: "Uncategorized" }] };
  const requests: Array<Incoming> = [];
  let next = 10;
  let dropCover = false;
  const basic = `Basic ${Buffer.from(`${wordpressUser}:${wordpressPassword}`).toString("base64")}`;
  const own = (code: string, status: number): Reply => ({
    status,
    body: { code, message: "a synthetic refusal", data: { status } },
  });
  const signedIn = (request: Incoming) =>
    options.com === true
      ? request.headers["authorization"] === "Bearer synthetic-com-token"
      : request.headers["authorization"] === basic;
  const postBody = (post: SitePost) => ({
    id: post.id,
    link: `${origin}/?p=${post.id}`,
    featured_media: post.featured,
  });
  const routeOf = (path: string) =>
    options.com === true ? path.replace(/^\/wp\/v2\/sites\/[^/]+\//u, "/wp-json/wp/v2/") : path;
  const handler = (request: Incoming): Reply => {
    requests.push(request);
    const path = routeOf(request.path);
    if (path === "/" && options.com !== true)
      return { status: 301, headers: { location: `${origin}/blog/` } };
    if (path === "/blog/")
      return { status: 200, headers: { link: `<${origin}/wp-json/>; rel="https://api.w.org/"` } };
    if (path === "/wp-json/")
      return {
        status: 200,
        body: {
          name: "A synthetic blog",
          home: `${origin}/blog`,
          namespaces: ["oembed/1.0", "wp/v2"],
        },
      };
    if (!path.startsWith("/wp-json/wp/v2/")) return { status: 404, body: "<html>not found</html>" };
    if (!signedIn(request)) return own("rest_not_logged_in", 401);
    const route = path.slice("/wp-json/wp/v2".length);
    if (route === "/users/me") {
      return {
        status: 200,
        body: {
          id: 7,
          capabilities: {
            publish_posts: true,
            upload_files: true,
            edit_posts: true,
            manage_categories: true,
          },
        },
      };
    }
    if (route === "/media" && request.method === "POST") {
      next += 1;
      media.push({
        id: next,
        fileName: request.headers["content-disposition"] ?? "",
        size: request.bytes.byteLength,
      });
      return {
        status: 201,
        body: { id: next, source_url: `${origin}/wp-content/uploads/${next}.png` },
      };
    }
    const taxonomy = /^\/(?<t>tags|categories)$/u.exec(route)?.groups?.["t"] as
      | "tags"
      | "categories"
      | undefined;
    if (taxonomy !== undefined) {
      // The search reads names as stored, `&` as `&amp;`: a name with one is not found, and making it again answers `term_exists`.
      if (request.method === "GET") {
        const search = (request.query.get("search") ?? "").toLowerCase();
        return {
          status: 200,
          body: terms[taxonomy].filter((term) => term.name.toLowerCase().includes(search)),
        };
      }
      const name = (request.json as { readonly name: string }).name;
      const stored = terms[taxonomy].find((term) => term.name === name.replaceAll("&", "&amp;"));
      if (stored !== undefined)
        return {
          status: 400,
          body: {
            code: "term_exists",
            message: "a synthetic refusal",
            data: { status: 400, term_id: stored.id },
          },
        };
      next += 1;
      terms[taxonomy].push({ id: next, name: name.replaceAll("&", "&amp;") });
      return { status: 201, body: { id: next, name } };
    }
    if (route === "/posts" && request.method === "GET") {
      const search = request.query.get("search") ?? "";
      const author = Number(request.query.get("author"));
      const after = request.query.get("modified_after") ?? "";
      const found = posts.filter(
        (post) =>
          !post.trashed &&
          post.author === author &&
          post.title.includes(search) &&
          `${post.modifiedGmt}Z` >= after.slice(0, 19),
      );
      return {
        status: 200,
        body: found.map((post) => ({
          id: post.id,
          date_gmt: post.dateGmt,
          modified_gmt: post.modifiedGmt,
          link: `${origin}/?p=${post.id}`,
          title: { raw: post.title },
        })),
      };
    }
    if (route === "/posts" && request.method === "POST") {
      const body = request.json as {
        readonly title?: string;
        readonly content?: string;
        readonly status?: string;
        readonly featured_media?: number | string;
        readonly tags?: ReadonlyArray<number>;
        readonly categories?: ReadonlyArray<number>;
        readonly date_gmt?: string;
      };
      next += 1;
      const post: SitePost = {
        id: next,
        author: 7,
        title: String(body.title),
        content: String(body.content),
        status: textOf(body.status, "draft"),
        featured: dropCover ? 0 : Number(body.featured_media ?? 0),
        tags: body.tags ?? [],
        categories: body.categories ?? [1],
        dateGmt: Predicate.isString(body.date_gmt) ? body.date_gmt : nowGmt(),
        modifiedGmt: nowGmt(),
        trashed: false,
      };
      dropCover = false;
      posts.push(post);
      return { status: 201, body: postBody(post) };
    }
    const one = /^\/posts\/(?<id>\d+)$/u.exec(route)?.groups?.["id"];
    const post = posts.find((each) => String(each.id) === one);
    if (one !== undefined && post === undefined) return own("rest_post_invalid_id", 404);
    if (post !== undefined && request.method === "DELETE") {
      if (post.trashed) return own("rest_already_trashed", 410);
      post.trashed = true;
      return { status: 200, body: { id: post.id } };
    }
    if (post !== undefined && request.method === "POST") {
      const body = request.json as {
        readonly title?: string;
        readonly content?: string;
        readonly featured_media?: number | string;
      };
      if (Predicate.isString(body.title)) post.title = body.title;
      if (Predicate.isString(body.content)) post.content = body.content;
      if (body.featured_media !== undefined) post.featured = Number(body.featured_media);
      post.modifiedGmt = nowGmt();
      return { status: 200, body: postBody(post) };
    }
    return own("rest_no_route", 404);
  };
  return {
    handler,
    posts: () => posts,
    media: () => media,
    terms: () => terms,
    requests: () => requests,
    /** A post someone made at the site, as `author`. */
    plant: (title: string, author: number) => {
      next += 1;
      posts.push({
        id: next,
        author,
        title,
        content: "<p>Made by someone else.</p>",
        status: "publish",
        featured: 0,
        tags: [],
        categories: [1],
        dateGmt: nowGmt(),
        modifiedGmt: nowGmt(),
        trashed: false,
      });
      return next;
    },
    /** The next post made drops its featured image, as a library that lost it. */
    dropCover: () => {
      dropCover = true;
    },
  };
};

/** WordPress.com's own routes: the token exchange and the site's description, beside the core routes `fakeWordPress({ com: true })` serves. */
export const fakeWordPressComAuth =
  (wordpress: ReturnType<typeof fakeWordPress>) =>
  (request: Incoming): Reply => {
    if (request.path === "/oauth2/token") {
      const code = new URLSearchParams(request.text).get("code");
      if (code !== "synthetic-code") return { status: 400, body: { error: "invalid_grant" } };
      return {
        status: 200,
        body: {
          access_token: "synthetic-com-token",
          blog_id: 4242,
          blog_url: "https://synthetic.wordpress.test",
          token_type: "bearer",
        },
      };
    }
    if (request.path === "/rest/v1.1/sites/4242") {
      return {
        status: 200,
        body: {
          ID: 4242,
          URL: "https://synthetic.wordpress.test",
          name: "A synthetic site",
          capabilities: { publish_posts: true, upload_files: true },
        },
      };
    }
    return wordpress.handler(request);
  };

// --- DEV --------------------------------------------------------------------

export const devtoKey = "synthetic-devto-key";

/** An article DEV holds. */
export interface DevArticle {
  readonly id: number;
  readonly user: number;
  title: string;
  body: string;
  published: boolean;
  publishedAt: string | null;
  mainImage: string | null;
}

interface DevArticleInput {
  readonly title?: string;
  readonly body_markdown?: string;
  readonly published?: boolean;
  readonly published_at?: string;
  readonly main_image?: string | null;
}

/** Forem's API v1 for the member `synthetic` (id 31): images, articles, their listings. */
export const fakeDevTo = () => {
  const articles: Array<DevArticle> = [];
  const images: Array<number> = [];
  const requests: Array<Incoming> = [];
  let next = 500;
  const error = (status: number): Reply => ({
    status,
    body: { error: "a synthetic refusal", status },
  });
  const listed = (article: DevArticle) => ({
    id: article.id,
    title: article.title,
    body_markdown: article.body,
    published: article.published,
    published_at: article.publishedAt,
    url: `https://dev.to/synthetic/${article.id}`,
  });
  const handler = (request: Incoming): Reply => {
    requests.push(request);
    if (request.headers["api-key"] !== devtoKey) return error(401);
    if (request.headers["accept"] !== "application/vnd.forem.api-v1+json") return error(406);
    if (request.path === "/api/users/me")
      return {
        status: 200,
        body: {
          id: 31,
          username: "synthetic",
          name: "A synthetic writer",
          profile_image: "https://dev.test/p.png",
        },
      };
    if (request.path === "/api/images" && request.method === "POST") {
      images.push(request.bytes.byteLength);
      return { status: 201, body: { url: `https://media.dev.test/${images.length}.png` } };
    }
    if (request.path === "/api/articles" && request.method === "POST") {
      const { article } = request.json as { readonly article: DevArticleInput };
      next += 1;
      const made: DevArticle = {
        id: next,
        user: 31,
        title: String(article.title),
        body: String(article.body_markdown),
        published: article.published === true,
        publishedAt:
          article.published === true
            ? textOf(article.published_at, new Date().toISOString())
            : null,
        mainImage: article.main_image ?? null,
      };
      articles.push(made);
      return { status: 201, body: { id: made.id, url: `https://dev.to/synthetic/${made.id}` } };
    }
    const listing = /^\/api\/articles\/me\/(?<which>published|unpublished|all)$/u.exec(request.path)
      ?.groups?.["which"];
    if (listing !== undefined) {
      const mine = articles.filter(
        (article) =>
          article.user === 31 &&
          (listing === "all" || (listing === "published") === article.published),
      );
      return { status: 200, body: mine.map(listed) };
    }
    const id = /^\/api\/articles\/(?<id>\d+)$/u.exec(request.path)?.groups?.["id"];
    const article = articles.find((each) => String(each.id) === id);
    if (request.method === "PUT") {
      if (article === undefined) return error(404);
      const { article: fields } = request.json as { readonly article: DevArticleInput };
      if (Predicate.isString(fields.title)) article.title = fields.title;
      if (Predicate.isString(fields.body_markdown)) article.body = fields.body_markdown;
      if (fields.published === false) article.published = false;
      return { status: 200, body: listed(article) };
    }
    return error(404);
  };
  return {
    handler,
    articles: () => articles,
    images: () => images,
    requests: () => requests,
    plant: (title: string, body: string) => {
      next += 1;
      articles.push({
        id: next,
        user: 31,
        title,
        body,
        published: true,
        publishedAt: new Date().toISOString(),
        mainImage: null,
      });
    },
  };
};

// --- Hashnode ---------------------------------------------------------------

export const hashnodeToken = "synthetic-hashnode-token";

/** A post or draft a publication holds. */
export interface HashnodePost {
  readonly id: string;
  readonly draft: boolean;
  title: string;
  markdown: string;
  cover: string | null;
  removed: boolean;
}

type HashnodeInput = {
  readonly key?: string;
  readonly title?: string;
  readonly contentMarkdown?: string;
  readonly coverImageOptions?: { readonly coverImageURL?: string };
  readonly coverImage?: string | null;
  readonly id?: string;
  readonly draftId?: string;
};

/**
 * Hashnode's GraphQL API: the member `synthetic` with one publication
 * (`synthetic.hashnode.test`, on the Pro plan), image uploads to `cdn`,
 * posts and drafts. `noPlan` refuses every operation for want of the plan.
 */
export const fakeHashnode = (cdn: string) => {
  const posts: Array<HashnodePost> = [];
  const uploads: Array<string> = [];
  const requests: Array<{ readonly name: string; readonly variables: Schema.JsonObject }> = [];
  let next = 1;
  let noPlan = false;
  const data = <T>(value: T): Reply => ({ status: 200, body: { data: value } });
  const refused = (code: string, message = "a synthetic refusal"): Reply => ({
    status: 200,
    body: { data: null, errors: [{ message, extensions: { code } }] },
  });
  const node = (post: HashnodePost) => ({
    id: post.id,
    title: post.title,
    url: post.draft ? null : `https://synthetic.hashnode.test/${post.id}`,
    publishedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    content: { markdown: post.markdown },
  });
  const api = (request: Incoming): Reply => {
    const { operationName: name, variables = {} } = request.json as {
      readonly operationName: string;
      readonly variables?: Schema.JsonObject;
    };
    requests.push({ name, variables });
    if (request.headers["authorization"] !== hashnodeToken) return refused("UNAUTHENTICATED");
    if (noPlan) return refused("FORBIDDEN", "This API needs the Pro plan on the publication");
    const input = (variables["input"] ?? {}) as HashnodeInput;
    return Match.value(name).pipe(
      Match.withReturnType<Reply>(),
      Match.when("PealMember", () =>
        data({
          me: {
            id: "user-synthetic",
            username: "synthetic",
            name: "A synthetic writer",
            profilePicture: null,
            publications: {
              edges: [
                {
                  node: {
                    id: "pub-synthetic",
                    title: "Synthetic notes",
                    url: "https://synthetic.hashnode.test",
                  },
                },
              ],
            },
          },
        }),
      ),
      Match.when("PealImageUpload", () => {
        const key = `key-${next++}`;
        return data({
          createImageUploadURL: {
            presignedPut: { url: `${cdn}/put/${key}`, cdnUrl: `${cdn}/img/${key}`, key },
          },
        });
      }),
      Match.when("PealConfirmImage", () =>
        data({
          confirmImageUpload: {
            ok: uploads.includes(String(input.key)),
            cdnUrl: `${cdn}/img/${String(input.key)}`,
          },
        }),
      ),
      Match.whenOr("PealPublishPost", "PealCreateDraft", () => {
        const draft = name === "PealCreateDraft";
        const post: HashnodePost = {
          id: `post-${next++}`,
          draft,
          title: String(input.title),
          markdown: String(input.contentMarkdown),
          cover:
            (draft ? (input.coverImageOptions?.coverImageURL ?? null) : input.coverImage) ?? null,
          removed: false,
        };
        posts.push(post);
        return draft
          ? data({ createDraft: { draft: { id: post.id } } })
          : data({
              publishPost: {
                post: { id: post.id, url: `https://synthetic.hashnode.test/${post.id}` },
              },
            });
      }),
      Match.whenOr("PealRecentPosts", "PealDrafts", () => {
        const draft = name === "PealDrafts";
        const edges = posts
          .values()
          .filter((post) => post.draft === draft && !post.removed)
          .map((post) => ({ node: node(post) }))
          .toArray();
        return data({ publication: draft ? { drafts: { edges } } : { posts: { edges } } });
      }),
      Match.whenOr("PealUpdatePost", "PealUpdateDraft", () => {
        const id = String(input.id ?? input.draftId);
        const post = posts.find((each) => each.id === id && !each.removed);
        if (post === undefined) return refused("NOT_FOUND");
        post.title = String(input.title);
        post.markdown = String(input.contentMarkdown);
        return data({ ok: true });
      }),
      Match.whenOr("PealRemovePost", "PealDeleteDraft", () => {
        const id = String(input.id ?? input.draftId);
        const post = posts.find((each) => each.id === id && !each.removed);
        if (post === undefined) return refused("NOT_FOUND");
        post.removed = true;
        return data({ ok: true });
      }),
      Match.orElse(() => refused("BAD_USER_INPUT")),
    );
  };
  const cdnHost = (request: Incoming): Reply => {
    const key = /^\/put\/(?<key>.+)$/u.exec(request.path)?.groups?.["key"];
    if (key === undefined || request.method !== "PUT") return { status: 404 };
    uploads.push(key);
    return { status: 200 };
  };
  return {
    api,
    cdnHost,
    posts: () => posts,
    uploads: () => uploads,
    requests: () => requests,
    withoutPlan: () => {
      noPlan = true;
    },
  };
};
