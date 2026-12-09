import type { JSONContent } from "@tiptap/core";
import { Exit, Match, Option, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, Plus, RefreshCw, Send, Trash2, Undo2 } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { Body } from "peal-domain-blogs/Article/Body";
import type { Block, Inline, ListItem, Mark } from "peal-domain-blogs/Article/Body";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState } from "peal-domain-blogs/Article/State";
import type { When } from "peal-domain-blogs/Schedule/Schedule";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SitePlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { emptyBlogsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiNativeSelect,
  uiSkeleton,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { BlogsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import {
  commandFailureAlert,
  denialKindOf,
  readFailureAlert,
  readFailureOf,
} from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { articleOf } from "#articles/api.ts";
import type { Article } from "#articles/api.ts";
import { articleFailureOf, contentOf, draftOf, whenOf } from "#articles/article-draft.ts";
import type { ArticleDraft, ArticleFailure } from "#articles/article-draft.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { PealTiptap } from "#ui/widgets.ts";

const isSitePlatform = Schema.is(SitePlatform);

const isSafeExternalUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" && (url.startsWith("https://") || url.startsWith("http://"));

const browserTimeZone = (): string => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const decoded = Schema.decodeOption(TimeZone)(tz);

    return Option.isSome(decoded) ? decoded.value : "UTC";
  } catch {
    return "UTC";
  }
};

// ---------------------------------------------------------------------------
// Blogs Websites List (/blogs)
// ---------------------------------------------------------------------------

const BlogsMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryBlogsRosterCmd = Command.make(
  "Blogs/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const BlogsPage = Html.component({
  message: BlogsMsg,
  model: Schema.Struct({}),
  name: "BlogsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryBlogsRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const failure = readFailureOf(h.queries.roster);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      Option.match(AsyncResult.value(h.queries.roster), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Articles.blogs.loadFailed",
                locale: h.props.locale,
                onRetry: BlogsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (snapshot) => {
          const sites = Option.match(snapshot.state, {
            onNone: () => [],
            onSome: (s) =>
              Object.entries(s.accounts)
                .map(([socialAccountId, info]) => ({
                  ...info,
                  socialAccountId,
                }))
                .filter((a) => isSitePlatform(a.platform)),
          });

          return h.div.class("flex flex-col gap-4").children(
            AsyncResult.isFailure(h.queries.roster) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Articles.blogs.loadFailed",
                locale: h.props.locale,
                onRetry: BlogsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              }),
            sites.length === 0
              ? uiEmptyState(h, {
                  action: uiLinkButton(h, {
                    className: "rounded-full",
                    href: localizePath(`/${ws}/channels/new`, h.props.locale),
                    size: "sm",
                    variant: "brand",
                  }).children(tr.t("Articles.blogs.connect")),
                  description: tr.t("Articles.blogs.empty"),
                  illustration: emptyBlogsIllustration(h),
                  title: tr.t("Articles.blogs.emptyTitle"),
                })
              : uiListFrame(
                  h,
                  ...sites.map((site) => {
                    const platformLabel = tr.t("ChannelsPage.platform", {
                      platform: site.platform,
                    });

                    return h.div
                      .key(site.socialAccountId)
                      .class(
                        "flex items-center justify-between px-4 py-3 text-ui transition-colors duration-150 hover:bg-surface-2/60",
                      )
                      .children(
                        h.a
                          .attr(
                            "href",
                            localizePath(`/${ws}/blogs/${site.socialAccountId}`, h.props.locale),
                          )
                          .class("inline-flex items-center gap-2.5 font-medium text-foreground")
                          .children(
                            platformMark(h, site.platform, "size-4 shrink-0"),
                            channelTitle(site),
                          ),
                        uiBadge(h, platformLabel, "secondary"),
                      );
                  }),
                ),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Blog Channel Articles List (/blogs/:channelId)
// ---------------------------------------------------------------------------

const BlogChannelMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

const retryBlogChannelCmd = Command.make(
  "BlogChannel/Retry",
  { args: Schema.Struct({ channelId: Schema.String }) },
  ({ channelId }) =>
    BlogsUI.List.invalidate({
      input: { socialAccountId: SocialAccountId.make(channelId) },
    }),
);

const localizedArticleState = (tr: ReturnType<typeof createTranslator>, status: string): string => {
  const normalized = status.charAt(0).toLowerCase() + status.slice(1);
  const key = `Articles.list.state.${normalized}`;

  return tr.has(key) ? tr.t(key) : normalized;
};

export const BlogChannelPage = Html.component({
  message: BlogChannelMsg,
  model: Schema.Struct({}),
  name: "BlogChannelPage",
  props: Schema.Struct({
    channelId: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    articles: {
      args: ({ props }) => ({
        input: {
          socialAccountId: SocialAccountId.make(props.channelId),
        },
      }),
      query: BlogsUI.List,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) => $.loadMore("articles"),
    ClickedRetry: ($) =>
      $.run(retryBlogChannelCmd.make({ channelId: $.props.channelId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.articles);

    const siteInfo = Option.flatMap(AsyncResult.value(h.queries.roster), ({ state }) =>
      Option.flatMap(state, (s) =>
        Option.fromUndefinedOr(s.accounts[SocialAccountId.make(h.props.channelId)]),
      ),
    );

    const newHref = localizePath(
      `/${h.props.workspaceId}/blogs/${h.props.channelId}/new`,
      h.props.locale,
    );

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      h.div.class("flex items-center justify-between gap-3").children(
        Option.match(siteInfo, {
          onNone: () => h.span(),
          onSome: (site) =>
            h.div
              .class("inline-flex items-center gap-2 text-sm font-medium text-foreground")
              .children(
                platformMark(h, site.platform, "size-4 shrink-0"),
                h.span(channelTitle(site)),
                uiBadge(h, tr.t("ChannelsPage.platform", { platform: site.platform }), "secondary"),
              ),
        }),
        uiLinkButton(h, {
          className: "h-7 rounded-full px-3 text-ui-xs",
          href: newHref,
          size: "xs",
          variant: "brand",
        }).children(icon(h, Plus, "size-3.5"), tr.t("Articles.list.new")),
      ),
      Option.match(AsyncResult.value(h.queries.articles), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.articles)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Articles.list.loadFailed",
                locale: h.props.locale,
                onRetry: BlogChannelMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          h.div.class("flex flex-col gap-4").children(
            AsyncResult.isFailure(h.queries.articles) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Articles.list.loadFailed",
                locale: h.props.locale,
                onRetry: BlogChannelMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            page.items.length === 0
              ? uiEmptyState(h, {
                  action: uiLinkButton(h, {
                    className: "rounded-full",
                    href: newHref,
                    size: "sm",
                    variant: "brand",
                  }).children(icon(h, Plus, "size-3.5"), tr.t("Articles.list.new")),
                  illustration: emptyBlogsIllustration(h),
                  title: tr.t("Articles.list.emptyTitle"),
                })
              : uiListFrame(
                  h,
                  ...page.items.map((article) =>
                    h.div
                      .key(article.articleId)
                      .class(
                        "flex items-center justify-between gap-3 px-4 py-3 text-ui transition-colors duration-150 hover:bg-surface-2/60",
                      )
                      .children(
                        h.a
                          .attr(
                            "href",
                            localizePath(
                              `/${h.props.workspaceId}/blogs/${h.props.channelId}/${article.articleId}`,
                              h.props.locale,
                            ),
                          )
                          .class("truncate font-medium text-foreground hover:underline")
                          .children(article.title || tr.t("Articles.list.untitled")),
                        uiBadge(
                          h,
                          localizedArticleState(tr, article.status),
                          article.status === "failed"
                            ? "destructive"
                            : article.status === "published"
                              ? "outline"
                              : "secondary",
                        ),
                      ),
                  ),
                ),
            page.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  className: "rounded-full",
                  disabled: h.queries.articles.waiting,
                  onPress: BlogChannelMsg.ClickedLoadMore(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("InboxList.showMore")),
              ),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Rich HTML <-> Domain Body converter (zero DOM dependency, works in SSR/Node)
// ---------------------------------------------------------------------------

const decodeArticleBody = Schema.decodeUnknownOption(Body);

const emptyBody: Body = { content: [], type: "doc" };

const htmlEscapes = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#039;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const escapeHtml = (text: string): string =>
  text.replaceAll(/["&'<>]/gu, (character) => htmlEscapes.get(character) ?? character);

const namedHtmlEntities: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: "\u00a0",
  quot: '"',
};

const decodeHtmlEntities = (raw: string): string =>
  raw.replaceAll(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/gu, (match, dec, hex, named) => {
    if (typeof dec === "string") {
      const code = Number.parseInt(dec, 10);

      return Number.isFinite(code) && code > 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : match;
    }

    if (typeof hex === "string") {
      const code = Number.parseInt(hex, 16);

      return Number.isFinite(code) && code > 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : match;
    }

    if (typeof named === "string") {
      return namedHtmlEntities[named.toLowerCase()] ?? match;
    }

    return match;
  });

const linkAddressRegex = /^(?:https?:\/\/[^\s/?#]+[^\s]*|mailto:[^\s]+)$/iu;

interface HtmlElementNode {
  readonly kind: "element";
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: HtmlAstNode[];
}

interface HtmlTextNode {
  readonly kind: "text";
  readonly value: string;
}

type HtmlAstNode = HtmlElementNode | HtmlTextNode;

const voidHtmlTags = new Set(["br", "hr", "img", "input", "meta", "link"]);

const parseAttributes = (raw: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;

  for (const match of raw.matchAll(attrPattern)) {
    const name = match[1]?.toLowerCase();

    if (name !== undefined) {
      const val = match[2] ?? match[3] ?? match[4] ?? "";
      attrs[name] = decodeHtmlEntities(val);
    }
  }

  return attrs;
};

const parseHtmlFragment = (html: string): readonly HtmlAstNode[] => {
  const root: HtmlElementNode = { attrs: {}, children: [], kind: "element", tag: "root" };
  const stack: HtmlElementNode[] = [root];
  const tokenPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/gu;

  for (const match of html.matchAll(tokenPattern)) {
    const parent = stack.at(-1) ?? root;
    const textChunk = match[5];

    if (textChunk !== undefined) {
      const decoded = decodeHtmlEntities(textChunk);

      if (decoded !== "") {
        parent.children.push({ kind: "text", value: decoded });
      }

      continue;
    }

    const isClosing = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    const attrRaw = match[3] ?? "";
    const selfClosing = match[4] === "/" || voidHtmlTags.has(tag);

    if (isClosing) {
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]?.tag === tag) {
          stack.length = i;
          break;
        }
      }

      continue;
    }

    const element: HtmlElementNode = {
      attrs: parseAttributes(attrRaw),
      children: [],
      kind: "element",
      tag,
    };

    parent.children.push(element);

    if (!selfClosing) {
      stack.push(element);
    }
  }

  return root.children;
};

const plainTextOf = (nodes: readonly HtmlAstNode[]): string => {
  let out = "";

  for (const node of nodes) {
    if (node.kind === "text") {
      out += node.value;
    } else if (node.tag === "br") {
      out += "\n";
    } else {
      out += plainTextOf(node.children);
    }
  }

  return out;
};

const dedupeMarks = (marks: readonly Mark[]): readonly Mark[] => {
  const seen = new Set<string>();
  const out: Mark[] = [];

  for (const mark of marks) {
    if (!seen.has(mark.type)) {
      seen.add(mark.type);
      out.push(mark);
    }
  }

  return out;
};

const markForTag = (element: HtmlElementNode): Mark | null => {
  switch (element.tag) {
    case "strong":
    case "b": {
      return { type: "bold" };
    }

    case "em":
    case "i": {
      return { type: "italic" };
    }

    case "s":
    case "del":
    case "strike": {
      return { type: "strike" };
    }

    case "code": {
      return { type: "code" };
    }

    case "a": {
      const href = element.attrs["href"]?.trim() ?? "";

      return href.length > 0 && href.length <= 2048 && linkAddressRegex.test(href)
        ? { attrs: { href }, type: "link" }
        : null;
    }

    default: {
      return null;
    }
  }
};

const collectInlines = (
  nodes: readonly HtmlAstNode[],
  activeMarks: readonly Mark[],
): readonly Inline[] => {
  const inlines: Inline[] = [];

  for (const node of nodes) {
    if (node.kind === "text") {
      if (node.value !== "") {
        const marks = dedupeMarks(activeMarks);

        inlines.push(
          marks.length > 0
            ? { marks: [...marks], text: node.value, type: "text" }
            : { text: node.value, type: "text" },
        );
      }

      continue;
    }

    if (node.tag === "br") {
      inlines.push({ type: "hardBreak" });
      continue;
    }

    const mark = markForTag(node);
    const nextMarks = mark === null ? activeMarks : [...activeMarks, mark];

    inlines.push(...collectInlines(node.children, nextMarks));
  }

  return inlines;
};

const blockTags = new Set([
  "blockquote",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "ol",
  "p",
  "pre",
  "ul",
]);

const headingLevelOf = (tag: string): 2 | 3 | 4 => {
  if (tag === "h3") {
    return 3;
  }

  if (tag === "h4" || tag === "h5" || tag === "h6") {
    return 4;
  }

  return 2;
};

const collectBlocks = (nodes: readonly HtmlAstNode[]): Block[] => {
  const blocks: Block[] = [];
  let pendingInlines: HtmlAstNode[] = [];

  const flushPendingInlines = () => {
    if (pendingInlines.length === 0) {
      return;
    }

    const inlines = collectInlines(pendingInlines, []);
    const hasMeaningful = inlines.some(
      (item) => item.type === "hardBreak" || item.text.trim() !== "",
    );

    if (hasMeaningful) {
      blocks.push({ content: [...inlines], type: "paragraph" });
    }

    pendingInlines = [];
  };

  for (const node of nodes) {
    if (node.kind === "text" || !blockTags.has(node.tag)) {
      pendingInlines.push(node);
      continue;
    }

    flushPendingInlines();

    switch (node.tag) {
      case "p": {
        const inlines = collectInlines(node.children, []);

        blocks.push(
          inlines.length > 0 ? { content: [...inlines], type: "paragraph" } : { type: "paragraph" },
        );
        break;
      }

      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        const inlines = collectInlines(node.children, []);
        const level = headingLevelOf(node.tag);

        blocks.push(
          inlines.length > 0
            ? { attrs: { level }, content: [...inlines], type: "heading" }
            : { attrs: { level }, type: "heading" },
        );
        break;
      }

      case "hr": {
        blocks.push({ type: "horizontalRule" });
        break;
      }

      case "pre": {
        const text = plainTextOf(node.children);

        blocks.push(
          text === ""
            ? { type: "codeBlock" }
            : { content: [{ text, type: "text" }], type: "codeBlock" },
        );
        break;
      }

      case "blockquote": {
        const inner = collectBlocks(node.children);

        blocks.push({
          content: inner.length > 0 ? inner : [{ type: "paragraph" }],
          type: "blockquote",
        });
        break;
      }

      case "ul":
      case "ol": {
        const items: ListItem[] = [];

        for (const child of node.children) {
          if (child.kind === "element" && child.tag === "li") {
            const itemBlocks = collectBlocks(child.children);

            items.push({
              content: itemBlocks.length > 0 ? itemBlocks : [{ type: "paragraph" }],
              type: "listItem",
            });
          }
        }

        if (items.length > 0) {
          if (node.tag === "ul") {
            blocks.push({ content: items, type: "bulletList" });
          } else {
            const rawStart = node.attrs["start"];
            const parsedStart = rawStart !== undefined ? Number.parseInt(rawStart, 10) : Number.NaN;
            const validStart =
              Number.isInteger(parsedStart) &&
              parsedStart >= 0 &&
              parsedStart <= 1_000_000 &&
              parsedStart !== 1
                ? parsedStart
                : undefined;

            blocks.push(
              validStart !== undefined
                ? { attrs: { start: validStart }, content: items, type: "orderedList" }
                : { content: items, type: "orderedList" },
            );
          }
        }

        break;
      }

      case "div": {
        blocks.push(...collectBlocks(node.children));
        break;
      }

      default: {
        break;
      }
    }
  }

  flushPendingInlines();

  return blocks;
};

const isEmptyDocBlocks = (blocks: readonly Block[]): boolean =>
  blocks.every(
    (block) =>
      block.type === "paragraph" &&
      (block.content === undefined ||
        block.content.every((inline) => inline.type === "text" && inline.text.trim() === "")),
  );

const bodyFromHtml = (html: string): Body => {
  if (html.trim() === "") {
    return emptyBody;
  }

  const parsedNodes = parseHtmlFragment(html);
  const blocks = collectBlocks(parsedNodes);

  if (isEmptyDocBlocks(blocks)) {
    return emptyBody;
  }

  return Option.getOrElse(decodeArticleBody({ content: blocks, type: "doc" }), () => emptyBody);
};

const markOrder: readonly Mark["type"][] = ["link", "bold", "italic", "strike", "code"];

const wrapMark: (mark: Mark) => (html: string) => string = Match.type<Mark>().pipe(
  Match.discriminatorsExhaustive("type")({
    bold: () => (html: string) => `<strong>${html}</strong>`,
    code: () => (html: string) => `<code>${html}</code>`,
    italic: () => (html: string) => `<em>${html}</em>`,
    link:
      ({ attrs }) =>
      (html: string) =>
        `<a href="${escapeHtml(attrs.href)}">${html}</a>`,
    strike: () => (html: string) => `<s>${html}</s>`,
  }),
);

const inlineToHtml = (node: Inline): string => {
  if (node.type === "hardBreak") {
    return "<br>";
  }

  const marks = (node.marks ?? []).toSorted(
    (left, right) => markOrder.indexOf(right.type) - markOrder.indexOf(left.type),
  );

  let html = escapeHtml(node.text);

  for (const mark of marks) {
    html = wrapMark(mark)(html);
  }

  return html;
};

const inlinesToHtml = (content: readonly Inline[] | undefined): string =>
  (content ?? []).map(inlineToHtml).join("");

const blockToHtml = (block: Block): string => {
  const children = (blocks: readonly Block[]) => blocks.map(blockToHtml).join("");
  const items = (list: readonly ListItem[]) =>
    list.map((item) => `<li>${children(item.content)}</li>`).join("");

  return Match.value(block).pipe(
    Match.discriminatorsExhaustive("type")({
      blockquote: ({ content }) => `<blockquote>${children(content)}</blockquote>`,
      bulletList: ({ content }) => `<ul>${items(content)}</ul>`,
      codeBlock: ({ content }) =>
        `<pre><code>${(content ?? []).map(({ text }) => escapeHtml(text)).join("")}</code></pre>`,
      heading: ({ attrs, content }) =>
        `<h${attrs.level}>${inlinesToHtml(content)}</h${attrs.level}>`,
      horizontalRule: () => "<hr>",
      image: () => "",
      orderedList: ({ attrs, content }) => {
        const start = attrs?.start ?? 1;

        return start === 1
          ? `<ol>${items(content)}</ol>`
          : `<ol start="${start}">${items(content)}</ol>`;
      },
      paragraph: ({ content }) => `<p>${inlinesToHtml(content)}</p>`,
    }),
  );
};

const bodyToHtml = (body: Body): string =>
  body.content
    .map(blockToHtml)
    .filter((html) => html !== "")
    .join("");

// ---------------------------------------------------------------------------
// Article Editor (/blogs/:channelId/new & /blogs/:channelId/:articleId)
// ---------------------------------------------------------------------------

const SiteStatusSchema = Schema.Literals(["draft", "future", "publish"]);

const LocalArticleFailureSchema = Schema.Union([
  Schema.TaggedStruct("error", { key: Schema.String }),
  Schema.TaggedStruct("violations", { violations: Schema.Array(Schema.String) }),
]);

const ArticleAction = Schema.Literals([
  "create",
  "delete",
  "edit",
  "retry",
  "schedule",
  "scheduleNow",
  "unpublish",
  "unschedule",
  "update",
]);

const ArticleCommandError = Schema.Union([
  BlogsUI.CreateArticle.error,
  BlogsUI.EditArticle.error,
  BlogsUI.DeleteArticle.error,
  BlogsUI.ScheduleArticle.error,
  BlogsUI.UnscheduleArticle.error,
  BlogsUI.RetryArticle.error,
  BlogsUI.UpdateArticle.error,
  BlogsUI.UnpublishArticle.error,
]);

const ArticleMsg = UiSchema.TaggedEnum({
  AllocatedId: { articleId: Schema.String },
  CanonicalizedChannel: { channelId: Schema.String },
  ChangedCategories: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedHtml: { html: Schema.String },
  ChangedScheduledAt: { value: Schema.String },
  ChangedSiteStatus: { value: SiteStatusSchema },
  ChangedTags: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ClickedConfirmDelete: {},
  ClickedConfirmUnpublish: {},
  ClickedPublishNow: {},
  ClickedRemoveCover: {},
  ClickedRetryArticle: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSave: {},
  ClickedSchedule: {},
  ClickedUnschedule: {},
  ClickedUpdateOnSite: {},
  ClosedDeleteDialog: {},
  ClosedUnpublishDialog: {},
  Deleted: {},
  Failed: { action: ArticleAction, failure: ArticleCommandError },
  LifecycleDone: { action: ArticleAction },
  RequestedDelete: {},
  RequestedUnpublish: {},
  Saved: { articleId: Schema.String },
});

const retryArticleDetailsCmd = Command.make(
  "ArticleEditor/RetryDetails",
  { args: Schema.Struct({ articleId: Schema.String }) },
  ({ articleId }) => BlogsUI.Details.invalidate({ key: ArticleId.make(articleId) }),
);

const encodeArticleBody = Schema.encodeOption(Body);

const decodeArticleBlocks = Schema.decodeUnknownOption(
  Schema.Array(Schema.Record(Schema.String, Schema.Json)),
);

const htmlToJsonContent = (html: string): JSONContent => ({
  content: Option.match(
    Option.flatMap(encodeArticleBody(bodyFromHtml(html)), (encoded) =>
      decodeArticleBlocks(encoded.content),
    ),
    {
      onNone: () => [],
      onSome: (blocks) => blocks.map((block) => ({ ...block })),
    },
  ),
  type: "doc",
});

const loadedArticleOf = (
  articleId: string | null,
  details: AsyncResult.AsyncResult<{ readonly state: Option.Option<ArticleState> }, unknown>,
): Option.Option<Article> =>
  articleId === null
    ? Option.none()
    : Option.flatMap(AsyncResult.value(details), (snapshot) =>
        Option.fromNullishOr(articleOf(articleId, Option.getOrNull(snapshot.state))),
      );

interface EditorDraftOverrides {
  readonly categories: string | null;
  readonly coverRemoved: boolean;
  readonly excerpt: string | null;
  readonly html: string | null;
  readonly scheduledAt: string | null;
  readonly siteStatus: typeof SiteStatusSchema.Type | null;
  readonly tags: string | null;
  readonly title: string | null;
}

const currentDraftOf = (
  article: Option.Option<Article>,
  channelId: string,
  timeZone: string,
  overrides: EditorDraftOverrides,
): ArticleDraft => {
  const base = draftOf(Option.getOrUndefined(article), channelId, timeZone);

  return {
    body: overrides.html === null ? base.body : htmlToJsonContent(overrides.html),
    categories: overrides.categories ?? base.categories,
    cover: overrides.coverRemoved ? null : base.cover,
    excerpt: (overrides.excerpt ?? base.excerpt).trim(),
    site: base.site,
    siteStatus: overrides.siteStatus ?? base.siteStatus,
    tags: overrides.tags ?? base.tags,
    time: overrides.scheduledAt ?? base.time,
    title: (overrides.title ?? base.title).trim(),
  };
};

const runScheduleArticleWithWhen = (
  articleId: string,
  when: When,
  action: "schedule" | "scheduleNow",
  commandId?: string,
) =>
  BlogsUI.ScheduleArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId), when },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action, failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action }),
    }),
  );

const runUnscheduleArticle = (articleId: string, commandId?: string) =>
  BlogsUI.UnscheduleArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "unschedule", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "unschedule" }),
    }),
  );

const runRetryArticle = (articleId: string, commandId?: string) =>
  BlogsUI.RetryArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "retry", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "retry" }),
    }),
  );

const runUnpublishArticle = (articleId: string, commandId?: string) =>
  BlogsUI.UnpublishArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "unpublish", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "unpublish" }),
    }),
  );

const runUpdateArticle = (articleId: string, content: Content, commandId?: string) =>
  BlogsUI.UpdateArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId), content },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "update", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "update" }),
    }),
  );

const commandArticleFailureOf = (
  failure: typeof ArticleCommandError.Type,
): Option.Option<ArticleFailure> => {
  if (failure._tag === "Rejected") {
    return Exit.fail(failure.rejection).pipe(articleFailureOf);
  }

  if (failure._tag === "Denied") {
    if (denialKindOf(failure) !== "none") {
      return Option.none();
    }

    return Exit.fail(failure.error).pipe(articleFailureOf);
  }

  return Option.none();
};

const toastKeyForAction = (action: typeof ArticleAction.Type): string => {
  switch (action) {
    case "schedule":
    case "scheduleNow": {
      return "Articles.editor.scheduled";
    }

    case "unschedule": {
      return "Articles.editor.unscheduled";
    }

    case "update": {
      return "Articles.editor.updateRequested";
    }

    case "unpublish": {
      return "Articles.editor.unpublishRequested";
    }

    default: {
      return "Articles.editor.saved";
    }
  }
};

export const ArticleEditorPage = Html.component({
  message: ArticleMsg,
  model: Schema.Struct({
    categories: Schema.NullOr(Schema.String),
    confirmDeleteOpen: Schema.Boolean,
    confirmUnpublishOpen: Schema.Boolean,
    coverRemoved: Schema.Boolean,
    excerpt: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(
      Schema.Struct({
        action: ArticleAction,
        error: ArticleCommandError,
      }),
    ),
    html: Schema.NullOr(Schema.String),
    localFailure: Schema.NullOr(LocalArticleFailureSchema),
    pendingArticleId: Schema.NullOr(Schema.String),
    scheduledAt: Schema.NullOr(Schema.String),
    siteStatus: Schema.NullOr(SiteStatusSchema),
    submitting: Schema.Boolean,
    tags: Schema.NullOr(Schema.String),
    title: Schema.NullOr(Schema.String),
  }),
  name: "ArticleEditorPage",
  props: Schema.Struct({
    articleId: Schema.NullOr(Schema.String),
    channelId: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) =>
        props.articleId === null ? undefined : { key: ArticleId.make(props.articleId) },
      query: BlogsUI.Details,
    },
  },
}).make({
  init: () => ({
    categories: null,
    confirmDeleteOpen: false,
    confirmUnpublishOpen: false,
    coverRemoved: false,
    excerpt: null,
    failure: null,
    html: null,
    localFailure: null,
    pendingArticleId: null,
    scheduledAt: null,
    siteStatus: null,
    submitting: false,
    tags: null,
    title: null,
  }),
  subscriptions: ({ props, queries }) => {
    if (props.articleId === null) {
      return [];
    }

    const loadedArticle = loadedArticleOf(props.articleId, queries.details);

    if (Option.isNone(loadedArticle) || loadedArticle.value.socialAccountId === props.channelId) {
      return [];
    }

    const ownerChannel = loadedArticle.value.socialAccountId;

    return [
      Subscription.make("article-canonical-channel", `${props.articleId}:${ownerChannel}`, () =>
        Stream.succeed(ArticleMsg.CanonicalizedChannel({ channelId: ownerChannel })),
      ),
    ];
  },
  update: {
    AllocatedId: ($, { articleId }) => {
      const draft = currentDraftOf(Option.none(), $.props.channelId, browserTimeZone(), $.model);
      const content = contentOf(draft);

      if (Option.isNone(content)) {
        return $.evolve({
          localFailure: { _tag: "violations", violations: ["bodyInvalid"] },
          pendingArticleId: null,
          submitting: false,
        });
      }

      return $.evolve({ pendingArticleId: articleId }).run(
        BlogsUI.CreateArticle.make({
          input: {
            articleId: ArticleId.make(articleId),
            content: content.value,
            socialAccountId: SocialAccountId.make($.props.channelId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ArticleMsg.Failed({ action: "create", failure }),
            onSuccess: () => ArticleMsg.Saved({ articleId }),
          }),
        ),
      );
    },
    CanonicalizedChannel: ($, { channelId }) => {
      if ($.props.articleId === null) {
        return $.model;
      }

      const target = localizedRouteOf(
        AppRoute.WorkspaceBlogArticle({
          params: {
            articleId: $.props.articleId,
            channelId,
            workspaceId: $.props.workspaceId,
          },
        }),
        $.props.locale,
      );

      return $.run(Router.replace(AppRoute, target).pipe(Command.asNoop));
    },
    ChangedCategories: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ categories: value, failure: null, localFailure: null }),
    ChangedExcerpt: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ excerpt: value, failure: null, localFailure: null }),
    ChangedHtml: ($, { html }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, html, localFailure: null }),
    ChangedScheduledAt: ($, { value }) =>
      $.evolve({ failure: null, localFailure: null, scheduledAt: value }),
    ChangedSiteStatus: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, localFailure: null, siteStatus: value }),
    ChangedTags: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, localFailure: null, tags: value }),
    ChangedTitle: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, localFailure: null, title: value }),
    ClickedConfirmDelete: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.evolve({ confirmDeleteOpen: false })
        : $.evolve({
            confirmDeleteOpen: false,
            failure: null,
            localFailure: null,
            submitting: true,
          }).run(
            BlogsUI.DeleteArticle.make({
              input: {
                articleId: ArticleId.make($.props.articleId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => ArticleMsg.Failed({ action: "delete", failure }),
                onSuccess: () => ArticleMsg.Deleted(),
              }),
            ),
          ),
    ClickedConfirmUnpublish: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.evolve({ confirmUnpublishOpen: false })
        : $.evolve({
            confirmUnpublishOpen: false,
            failure: null,
            localFailure: null,
            submitting: true,
          }).run(runUnpublishArticle($.props.articleId)),
    ClickedPublishNow: ($) => {
      if ($.props.articleId === null || $.model.submitting) {
        return $.model;
      }

      const zone = browserTimeZone();
      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);
      const draft = currentDraftOf(loadedArticle, $.props.channelId, zone, $.model);
      const when = whenOf({ ...draft, time: "" }, zone);

      if (Option.isNone(when)) {
        return $.evolve({ localFailure: { _tag: "error", key: "InvalidTimeZone" } });
      }

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        runScheduleArticleWithWhen($.props.articleId, when.value, "scheduleNow"),
      );
    },
    ClickedRemoveCover: ($) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ coverRemoved: true, failure: null, localFailure: null }),
    ClickedRetryArticle: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.model
        : $.evolve({ failure: null, localFailure: null, submitting: true }).run(
            runRetryArticle($.props.articleId),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;
      const zone = browserTimeZone();

      if (action === "delete" && $.props.articleId !== null) {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          BlogsUI.DeleteArticle.make({
            commandId,
            input: { articleId: ArticleId.make($.props.articleId) },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "delete", failure }),
              onSuccess: () => ArticleMsg.Deleted(),
            }),
          ),
        );
      }

      if (action === "create" && $.model.pendingArticleId !== null) {
        const articleId = $.model.pendingArticleId;
        const draft = currentDraftOf(Option.none(), $.props.channelId, zone, $.model);
        const content = contentOf(draft);

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          BlogsUI.CreateArticle.make({
            commandId,
            input: {
              articleId: ArticleId.make(articleId),
              content: content.value,
              socialAccountId: SocialAccountId.make($.props.channelId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "create", failure }),
              onSuccess: () => ArticleMsg.Saved({ articleId }),
            }),
          ),
        );
      }

      if (action === "edit" && $.props.articleId !== null) {
        const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

        if (Option.isNone(loadedArticle)) {
          return $.model;
        }

        const content = contentOf(currentDraftOf(loadedArticle, $.props.channelId, zone, $.model));

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        const articleId = $.props.articleId;

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          BlogsUI.EditArticle.make({
            commandId,
            input: {
              articleId: ArticleId.make(articleId),
              content: content.value,
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "edit", failure }),
              onSuccess: () => ArticleMsg.Saved({ articleId }),
            }),
          ),
        );
      }

      if ($.props.articleId === null) {
        return $.model;
      }

      if (action === "schedule" || action === "scheduleNow") {
        const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);
        const draft = currentDraftOf(loadedArticle, $.props.channelId, zone, $.model);
        const when = whenOf(action === "scheduleNow" ? { ...draft, time: "" } : draft, zone);

        if (Option.isNone(when)) {
          return $.evolve({ localFailure: { _tag: "error", key: "InvalidTimeZone" } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runScheduleArticleWithWhen($.props.articleId, when.value, action, commandId),
        );
      }

      if (action === "unschedule") {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runUnscheduleArticle($.props.articleId, commandId),
        );
      }

      if (action === "retry") {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runRetryArticle($.props.articleId, commandId),
        );
      }

      if (action === "unpublish") {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runUnpublishArticle($.props.articleId, commandId),
        );
      }

      if (action === "update") {
        const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

        if (Option.isNone(loadedArticle)) {
          return $.model;
        }

        const content = contentOf(currentDraftOf(loadedArticle, $.props.channelId, zone, $.model));

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runUpdateArticle($.props.articleId, content.value, commandId),
        );
      }

      return $.model;
    },
    ClickedRetryRead: ($) =>
      $.props.articleId === null
        ? $.model
        : $.run(retryArticleDetailsCmd.make({ articleId: $.props.articleId }).pipe(Command.asNoop)),
    ClickedSave: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const zone = browserTimeZone();

      if ($.props.articleId === null) {
        const content = contentOf(currentDraftOf(Option.none(), $.props.channelId, zone, $.model));

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          AllocateIdCommand.make({ prefix: "art" }).pipe(
            Command.map((articleId) => ArticleMsg.AllocatedId({ articleId })),
          ),
        );
      }

      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

      if (Option.isNone(loadedArticle)) {
        return $.model;
      }

      const content = contentOf(currentDraftOf(loadedArticle, $.props.channelId, zone, $.model));

      if (Option.isNone(content)) {
        return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
      }

      const articleId = $.props.articleId;

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        BlogsUI.EditArticle.make({
          input: {
            articleId: ArticleId.make(articleId),
            content: content.value,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ArticleMsg.Failed({ action: "edit", failure }),
            onSuccess: () => ArticleMsg.Saved({ articleId }),
          }),
        ),
      );
    },
    ClickedSchedule: ($) => {
      if ($.props.articleId === null || $.model.submitting) {
        return $.model;
      }

      const zone = browserTimeZone();
      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);
      const draft = currentDraftOf(loadedArticle, $.props.channelId, zone, $.model);
      const when = whenOf(draft, zone);

      if (Option.isNone(when)) {
        return $.evolve({ localFailure: { _tag: "error", key: "InvalidTimeZone" } });
      }

      if (when.value._tag !== "Instant") {
        return $.model;
      }

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        runScheduleArticleWithWhen($.props.articleId, when.value, "schedule"),
      );
    },
    ClickedUnschedule: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.model
        : $.evolve({ failure: null, localFailure: null, submitting: true }).run(
            runUnscheduleArticle($.props.articleId),
          ),
    ClickedUpdateOnSite: ($) => {
      if ($.props.articleId === null || $.model.submitting) {
        return $.model;
      }

      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

      if (Option.isNone(loadedArticle)) {
        return $.model;
      }

      const content = contentOf(
        currentDraftOf(loadedArticle, $.props.channelId, browserTimeZone(), $.model),
      );

      if (Option.isNone(content)) {
        return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
      }

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        runUpdateArticle($.props.articleId, content.value),
      );
    },
    ClosedDeleteDialog: ($) => $.evolve({ confirmDeleteOpen: false }),
    ClosedUnpublishDialog: ($) => $.evolve({ confirmUnpublishOpen: false }),
    Deleted: ($) =>
      $.evolve({ submitting: false }).run(
        ShowToastCommand.make({
          id: `article-deleted-${$.props.articleId ?? "new"}`,
          title: createTranslator($.props.locale).t("Articles.editor.deleted"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspaceBlogChannel({
              params: {
                channelId: $.props.channelId,
                workspaceId: $.props.workspaceId,
              },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { action, failure }) => {
      if (failure._tag === "TimedOut") {
        return $.evolve({ failure: null, localFailure: null, submitting: false }).run(
          ShowToastCommand.make({
            id: `article-committed-${action}`,
            title: createTranslator($.props.locale).t(toastKeyForAction(action)),
          }).pipe(Command.asNoop),
        );
      }

      return $.evolve({
        failure: { action, error: failure },
        localFailure: null,
        submitting: false,
      });
    },
    LifecycleDone: ($, { action }) =>
      $.evolve({ failure: null, localFailure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `article-${action}-${$.props.articleId ?? "new"}`,
          title: createTranslator($.props.locale).t(toastKeyForAction(action)),
        }).pipe(Command.asNoop),
      ),
    RequestedDelete: ($) => $.evolve({ confirmDeleteOpen: true }),
    RequestedUnpublish: ($) => $.evolve({ confirmUnpublishOpen: true }),
    Saved: ($, { articleId }) =>
      $.evolve({ pendingArticleId: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `article-saved-${articleId}`,
          title: createTranslator($.props.locale).t("Articles.editor.saved"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspaceBlogArticle({
              params: {
                articleId,
                channelId: $.props.channelId,
                workspaceId: $.props.workspaceId,
              },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const zone = browserTimeZone();
    const readFailure = readFailureOf(h.queries.details);
    const loadedArticle = loadedArticleOf(h.props.articleId, h.queries.details);
    const loadingExisting = h.props.articleId !== null && Option.isNone(loadedArticle);
    const baseDraft = draftOf(Option.getOrUndefined(loadedArticle), h.props.channelId, zone);

    const displayedTitle = model.title ?? baseDraft.title;
    const displayedHtml =
      model.html ??
      Option.match(loadedArticle, {
        onNone: () => "",
        onSome: (article) => bodyToHtml(article.content.body),
      });
    const displayedExcerpt = model.excerpt ?? baseDraft.excerpt;
    const displayedTags = model.tags ?? baseDraft.tags;
    const displayedCategories = model.categories ?? baseDraft.categories;
    const displayedSiteStatus = model.siteStatus ?? baseDraft.siteStatus;
    const displayedScheduledAt = model.scheduledAt ?? baseDraft.time;
    const displayedCover = model.coverRemoved ? null : baseDraft.cover;

    const articleStatus = Option.match(loadedArticle, {
      onNone: () => null,
      onSome: (article) => article.status,
    });

    const activeChange = Option.match(loadedArticle, {
      onNone: () => null,
      onSome: (article) => article.change ?? null,
    });

    const scheduledWhen = whenOf({ ...baseDraft, time: displayedScheduledAt }, zone);
    const hasScheduleTime = Option.match(scheduledWhen, {
      onNone: () => false,
      onSome: (when) => when._tag === "Instant",
    });

    const structuredFailure =
      model.localFailure ??
      (model.failure === null
        ? null
        : Option.getOrNull(commandArticleFailureOf(model.failure.error)));

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      h.props.articleId !== null &&
        AsyncResult.isFailure(h.queries.details) &&
        readFailureAlert(h, readFailure, {
          fallbackKey: "Articles.list.loadFailed",
          locale: h.props.locale,
          onRetry: ArticleMsg.ClickedRetryRead(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.isSome(loadedArticle) &&
        loadedArticle.value.socialAccountId !== h.props.channelId &&
        h.div
          .class(
            "hairline rounded-card flex items-center justify-between bg-surface-2/60 px-3 py-2 text-ui-xs text-ink-muted",
          )
          .children(
            h.span.children(tr.t("Articles.editor.site")),
            uiLinkButton(h, {
              className: "rounded-full",
              href: localizePath(
                `/${h.props.workspaceId}/blogs/${loadedArticle.value.socialAccountId}/${h.props.articleId ?? ""}`,
                h.props.locale,
              ),
              size: "xs",
              variant: "outline",
            }).children(tr.t("CommandPalette.footer.open")),
          ),
      articleStatus !== null &&
        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
          h.div.class("flex items-center gap-2").children(
            uiBadge(
              h,
              localizedArticleState(tr, articleStatus._tag),
              articleStatus._tag === "Failed"
                ? "destructive"
                : articleStatus._tag === "Published"
                  ? "outline"
                  : "secondary",
            ),
            articleStatus._tag === "Published" &&
              isSafeExternalUrl(articleStatus.permalink) &&
              h.a
                .attrs({
                  href: articleStatus.permalink,
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class("text-ui-xs font-medium text-brand hover:underline")
                .children(tr.t("Articles.editor.permalink")),
          ),
          activeChange !== null &&
            uiBadge(
              h,
              tr.t("Articles.editor.changeUnderway", { change: activeChange._tag }),
              "outline",
            ),
        ),
      articleStatus?._tag === "Failed" &&
        uiAlert(h, {
          description:
            articleStatus.code?.toLowerCase() === "plan_required"
              ? tr.t("Articles.editor.failedPlanRequired")
              : tr.t("Articles.editor.failedNote", {
                  code: articleStatus.code ?? articleStatus.reason,
                }),
          variant: "destructive",
        }),
      articleStatus?._tag === "Unconfirmed" &&
        uiAlert(h, {
          description:
            articleStatus.reason === "severalOnSite"
              ? tr.t("Articles.editor.toCheckSeveral")
              : tr.t("Articles.editor.toCheckNote"),
        }),
      structuredFailure !== null
        ? structuredFailure._tag === "violations"
          ? uiAlert(h, {
              description: structuredFailure.violations
                .map((key) => {
                  const messageKey = `Articles.editor.violations.${key}`;

                  return tr.has(messageKey) ? tr.t(messageKey) : key;
                })
                .join(" "),
              variant: "destructive",
            })
          : uiAlert(h, {
              description: tr.has(`Articles.editor.errors.${structuredFailure.key}`)
                ? tr.t(`Articles.editor.errors.${structuredFailure.key}`)
                : tr.t("Articles.editor.errors.unknown"),
              variant: "destructive",
            })
        : model.failure !== null &&
            commandFailureAlert(h, model.failure.error, {
              locale: h.props.locale,
              onRetry: (commandId) => ArticleMsg.ClickedRetryCommand({ commandId }),
              tr,
              workspaceId: h.props.workspaceId,
            }),
      h.div.class("flex flex-col gap-1.5").children(
        h.label
          .attr("for", "article-title")
          .class(labelClasses)
          .children(tr.t("Articles.editor.title")),
        uiInput(h, {
          disabled: loadingExisting,
          id: "article-title",
          onUpdate: (value) => ArticleMsg.ChangedTitle({ value }),
          type: "text",
          value: displayedTitle,
        }),
      ),
      PealTiptap(h)
        .initialHtml(displayedHtml)
        .editable(!loadingExisting)
        .on("content-change", ({ html }) => ArticleMsg.ChangedHtml({ html })),
      // Metadata card (excerpt, cover, siteStatus, tags, categories, schedule)
      h.div.class("hairline rounded-card grid gap-3 bg-surface-2/40 p-4 sm:grid-cols-2").children(
        h.div.class("flex flex-col gap-1.5 sm:col-span-2").children(
          h.label
            .attr("for", "article-excerpt")
            .class(labelClasses)
            .children(tr.t("Articles.editor.excerpt")),
          uiTextarea(h, {
            disabled: loadingExisting,
            id: "article-excerpt",
            onUpdate: (value) => ArticleMsg.ChangedExcerpt({ value }),
            rows: 2,
            value: displayedExcerpt,
          }),
        ),
        displayedCover !== null &&
          h.div.class("flex items-center justify-between gap-2 sm:col-span-2").children(
            h.div
              .class("flex items-center gap-2")
              .children(
                h.span.class(labelClasses).children(tr.t("Articles.editor.cover")),
                uiBadge(h, displayedCover, "secondary"),
              ),
            uiButton(h, {
              className: "rounded-full",
              disabled: loadingExisting || model.submitting,
              onPress: ArticleMsg.ClickedRemoveCover(),
              size: "xs",
              variant: "outline",
            }).children(tr.t("Articles.editor.removeCover")),
          ),
        h.div.class("flex flex-col gap-1.5").children(
          h.label
            .attr("for", "article-tags")
            .class(labelClasses)
            .children(tr.t("Articles.editor.tags")),
          uiInput(h, {
            disabled: loadingExisting,
            id: "article-tags",
            onUpdate: (value) => ArticleMsg.ChangedTags({ value }),
            placeholder: tr.t("Articles.editor.termsHint"),
            type: "text",
            value: displayedTags,
          }),
        ),
        h.div.class("flex flex-col gap-1.5").children(
          h.label
            .attr("for", "article-categories")
            .class(labelClasses)
            .children(tr.t("Articles.editor.categories")),
          uiInput(h, {
            disabled: loadingExisting,
            id: "article-categories",
            onUpdate: (value) => ArticleMsg.ChangedCategories({ value }),
            placeholder: tr.t("Articles.editor.termsHint"),
            type: "text",
            value: displayedCategories,
          }),
        ),
        h.div.class("flex flex-col gap-1.5").children(
          h.label
            .attr("for", "article-site-status")
            .class(labelClasses)
            .children(tr.t("Articles.editor.siteStatus")),
          uiNativeSelect(h, {
            disabled: loadingExisting,
            id: "article-site-status",
            onChange: (value) => {
              if (value === "publish" || value === "draft" || value === "future") {
                return ArticleMsg.ChangedSiteStatus({ value });
              }

              return ArticleMsg.ChangedSiteStatus({ value: "publish" });
            },
            options: [
              { label: tr.t("Articles.editor.status.publish"), value: "publish" },
              { label: tr.t("Articles.editor.status.draft"), value: "draft" },
              { label: tr.t("Articles.editor.status.future"), value: "future" },
            ],
            value: displayedSiteStatus,
          }),
        ),
        h.props.articleId !== null &&
          (articleStatus?._tag === "Draft" ||
            articleStatus?._tag === "Scheduled" ||
            articleStatus?._tag === "Failed") &&
          h.div.class("flex flex-col gap-1.5").children(
            h.label
              .attr("for", "article-schedule-at")
              .class(labelClasses)
              .children(tr.t("Articles.editor.at")),
            uiInput(h, {
              className: "h-8 text-ui-xs",
              id: "article-schedule-at",
              onUpdate: (value) => ArticleMsg.ChangedScheduledAt({ value }),
              type: "datetime-local",
              value: displayedScheduledAt,
            }),
            h.p
              .class("text-ui-xs text-ink-muted")
              .children(tr.t("Articles.editor.atHint", { zone })),
          ),
      ),
      h.div.class("hairline-t flex flex-wrap items-center justify-between gap-2 pt-3").children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.props.articleId !== null &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.RequestedDelete(),
              size: "xs",
              variant: "destructive",
            }).children(icon(h, Trash2, "size-3.5"), tr.t("Articles.editor.delete")),
          h.props.articleId !== null &&
            articleStatus?._tag === "Published" &&
            articleStatus.unpublishedAt === null &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting || activeChange !== null,
              onPress: ArticleMsg.RequestedUnpublish(),
              size: "xs",
              variant: "outline",
            }).children(tr.t("Articles.editor.unpublish")),
        ),
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.props.articleId !== null &&
            articleStatus?._tag === "Scheduled" &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedUnschedule(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, Undo2, "size-3.5"), tr.t("Articles.editor.unschedule")),
          h.props.articleId !== null &&
            (articleStatus?._tag === "Failed" || articleStatus?._tag === "Unconfirmed") &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedRetryArticle(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, RefreshCw, "size-3.5"), tr.t("Articles.editor.retry")),
          h.props.articleId !== null &&
            articleStatus?._tag === "Published" &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting || activeChange !== null,
              onPress: ArticleMsg.ClickedUpdateOnSite(),
              size: "xs",
              variant: "secondary",
            }).children(tr.t("Articles.editor.updateOnSite")),
          h.props.articleId !== null &&
            (articleStatus?._tag === "Draft" ||
              articleStatus?._tag === "Scheduled" ||
              articleStatus?._tag === "Failed") &&
            hasScheduleTime &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedSchedule(),
              size: "xs",
              variant: "secondary",
            }).children(icon(h, Calendar, "size-3.5"), tr.t("Articles.editor.schedule")),
          h.props.articleId !== null &&
            articleStatus?._tag === "Draft" &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedPublishNow(),
              size: "xs",
              variant: "brand",
            }).children(icon(h, Send, "size-3.5"), tr.t("Articles.editor.sendNow")),
          uiButton(h, {
            className: "rounded-full",
            disabled: model.submitting || loadingExisting,
            onPress: ArticleMsg.ClickedSave(),
            size: "xs",
            variant: h.props.articleId === null ? "brand" : "secondary",
          }).children(tr.t("Articles.editor.save")),
        ),
      ),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Articles.editor.cancel"),
        confirmLabel: tr.t("Articles.editor.delete"),
        description: tr.t("Articles.editor.deleted"),
        destructive: true,
        key: "article-delete-confirm",
        onCancel: () => ArticleMsg.ClosedDeleteDialog(),
        onConfirm: () => ArticleMsg.ClickedConfirmDelete(),
        open: model.confirmDeleteOpen,
        title: tr.t("Articles.editor.delete"),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Articles.editor.cancel"),
        confirmLabel: tr.t("Articles.editor.unpublish"),
        description: tr.t("Articles.editor.unpublishDescription"),
        destructive: true,
        key: "article-unpublish-confirm",
        onCancel: () => ArticleMsg.ClosedUnpublishDialog(),
        onConfirm: () => ArticleMsg.ClickedConfirmUnpublish(),
        open: model.confirmUnpublishOpen,
        title: tr.t("Articles.editor.unpublishTitle"),
      }),
    );
  },
});
