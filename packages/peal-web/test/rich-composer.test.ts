import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { Body } from "peal-domain-blogs/Article/Body";
import { ContentType } from "peal-domain-media/Asset/Format";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import {
  classifyBlogFile,
  MarkdownAttachmentDialog,
  type MarkdownAction,
} from "../src/editor/BlogMediaKit.ts";
import {
  formatAttachmentBytes,
  isMarkdownFile,
  parseMarkdownDocument,
} from "../src/editor/body-codec.ts";
import { evaluateBlogGuidance, evaluatePostGuidance } from "../src/editor/composer-rules.ts";
import { ComposerPillPicker } from "../src/editor/ComposerPillPicker.ts";
import { ComposerRulesPopover } from "../src/editor/ComposerRulesPopover.ts";
import {
  articleBodyWordCount,
  normalizeLinkHref,
  PealTiptapSurface,
  plainTextToTiptapDoc,
  RichEditor,
  tiptapDocToArticleBody,
  tiptapDocToPlainText,
} from "../src/editor/RichEditor.ts";
import { ScheduleDateTimePicker } from "../src/editor/ScheduleDateTimePicker.ts";
import { AppRoute } from "../src/routes.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: "user-drafts",
          email: "editor@example.com",
          name: "Editor",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("RichComposerEditor (lazy TipTap) & live Drafts route", () => {
  it("round-trips plain text, bullet lists, and ordered lists cleanly without HTML parsing or extra newlines", () => {
    expect(plainTextToTiptapDoc("")).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
    const rawWithHtml = "Hello <script>alert(1)</script>\nLine 2\n\nSecond para";
    const doc = plainTextToTiptapDoc(rawWithHtml);
    expect(doc).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hello <script>alert(1)</script>" },
            { type: "hardBreak" },
            { type: "text", text: "Line 2" },
          ],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "Second para" }],
        },
      ],
    });
    expect(tiptapDocToPlainText(doc)).toBe(rawWithHtml);

    // Bullet lists & numbered lists serialize with single newlines between items (never 4-6 newlines)
    const listText = "Launch notes\n\n- First item\n- Second item\n\n1. Step one\n2. Step two";
    const listDoc = plainTextToTiptapDoc(listText);
    expect(listDoc.content?.map((b) => b.type)).toEqual(["paragraph", "bulletList", "orderedList"]);
    expect(tiptapDocToPlainText(listDoc)).toBe(listText);

    // Consecutive blank lines and leading blank lines before lists round-trip losslessly
    for (const sample of [
      "A\n\n\nB",
      "A\n\n\n\nB",
      "\n\n- Alpha\n- Beta",
      "- Parent\n  - Child A\n  - Child B\n- Sibling",
      "1. Outer\n  1. Inner A\n  2. Inner B\n2. Next",
      "3. Third\n4. Fourth",
      "2026. Launch day",
      "0. Zero\n1. One",
      "- ",
    ]) {
      expect(tiptapDocToPlainText(plainTextToTiptapDoc(sample))).toBe(sample);
    }

    // Custom ordered list start preserves attrs.start, while single non-1 sentence stays a paragraph
    const customOrdered = plainTextToTiptapDoc("3. Third\n4. Fourth");
    expect(customOrdered.content?.[0]?.type).toBe("orderedList");
    expect(customOrdered.content?.[0]?.attrs).toEqual({ start: 3 });

    const yearSentence = plainTextToTiptapDoc("2026. Launch day");
    expect(yearSentence.content?.[0]?.type).toBe("paragraph");
  });

  it("sanitizes rich TipTap documents into peal-domain-blogs Body allow-list", () => {
    expect(normalizeLinkHref("example.com/post")).toBe("https://example.com/post");
    expect(normalizeLinkHref("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkHref("mailto:team@example.com")).toBe("mailto:team@example.com");

    const body = tiptapDocToArticleBody({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "Clamped to H2" }],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Bold link",
              marks: [
                { type: "bold" },
                { type: "link", attrs: { href: "https://peal.social/docs" } },
                { type: "link", attrs: { href: "javascript:alert(1)" } },
              ],
            },
          ],
        },
        { type: "horizontalRule" },
        { type: "codeBlock", content: [{ type: "text", text: "bun run check" }] },
      ],
    });
    expect(body.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Clamped to H2" }],
    });
    expect(body.content[1]).toEqual({
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "Bold link",
          marks: [{ type: "bold" }, { type: "link", attrs: { href: "https://peal.social/docs" } }],
        },
      ],
    });
    expect(articleBodyWordCount(body)).toBe(8);
  });

  it.effect(
    "switches cleanly on peal-ready, opens floating selection bubble and slash command menu, and emits Cmd+Enter submit",
    () =>
      Effect.gen(function* () {
        const emitted: Array<string> = [];
        const requestedMediaKinds: Array<string> = [];
        let submits = 0;
        const HostMsg = UiSchema.TaggedEnum({
          Changed: { value: Schema.String },
          Submitted: {},
          RequestedMedia: { kind: Schema.String },
        });
        const Host = Html.component({
          name: "RichComposerTestHost",
          model: Schema.String,
          message: HostMsg,
        }).make({
          init: () => "Hello world",
          update: {
            Changed: (_, { value }) => {
              emitted.push(value);
              return value;
            },

            Submitted: (model) => {
              submits += 1;
              return model;
            },

            RequestedMedia: (model, { kind }) => {
              requestedMediaKinds.push(kind);
              return model;
            },
          },
          view: (h, value) =>
            RichEditor(h, {
              key: "composer",
              props: {
                inputId: "quick-post-body",
                mode: "rich",
                variant: "borderless",
                showToolbar: true,
                label: "Post content",
                value,
                placeholder: "Write…",
                disabled: false,
                invalid: false,
                autofocus: true,
              },
              onEmit: {
                Changed: ({ value: next }) => HostMsg.Changed({ value: next }),
                Submitted: () => HostMsg.Submitted(),
                RequestedMedia: ({ kind }) => HostMsg.RequestedMedia({ kind }),
                RequestedReplaceImage: () => undefined,
                DroppedFile: () => undefined,
              },
            }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Host, {});

          // Persistent toolbar renders when showToolbar=true, with buttons disabled until peal-ready
          yield* play
            .expect(HtmlLocator.role("toolbar", { name: "Text formatting" }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: "Bulleted list" }))
            .toHaveAttributes({
              "aria-pressed": "false",
              disabled: "",
            });

          // Before peal-ready fires (SSR/headless), fallback textarea holds the id and autofocus attribute
          yield* play.expect(Locator.tag("textarea")).toHaveAttributes({ autofocus: "" });
          yield* play.type(Locator.tag("textarea"), "Updated via fallback");
          expect(emitted.length).toBeGreaterThan(0);

          // Once browser <peal-tiptap-editor> mounts and emits peal-ready, fallback textarea unmounts
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-ready",
            {},
          );
          yield* play.expect(Locator.tag("textarea")).toHaveCount(0);
          const customEl = play.root.get(Locator.tag("peal-tiptap-editor"));
          expect(customEl._tag).toBe("Element");
          if (customEl._tag === "Element") {
            expect(customEl.props["editorLabel"]).toBe("Post content");
            expect(customEl.props["editorCommand"]).toEqual({ seq: 1, action: "focus" });
          }

          // Floating slash command menu filters live & executes with fromSlash=true on Enter
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash",
            {
              open: true,
              query: "code",
              x: 12,
              y: 36,
            },
          );
          yield* play.expect(HtmlLocator.role("listbox", { name: "Insert block" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("option", { name: /Code block/u })).toHaveCount(1);
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash-nav",
            { key: "enter" },
          );
          const afterSlash = play.root.get(Locator.tag("peal-tiptap-editor"));
          if (afterSlash._tag === "Element") {
            expect(afterSlash.props["editorCommand"]).toEqual({
              seq: 2,
              action: "codeBlock",
              fromSlash: true,
            });
          }

          // Floating selection bubble appears & supports inline link editing
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-bubble",
            { open: true, x: 48, y: 10 },
          );
          yield* play.click(HtmlLocator.role("button", { name: "Link" }));
          yield* play.type(HtmlLocator.label("Link"), "peal.social/docs");
          yield* play.click(HtmlLocator.role("button", { name: "Apply link" }));
          const afterLink = play.root.get(Locator.tag("peal-tiptap-editor"));
          if (afterLink._tag === "Element") {
            expect(afterLink.props["editorCommand"]).toEqual({
              seq: 3,
              action: "setLink",
              href: "https://peal.social/docs",
            });
          }

          // Slash menu supports /image (Insert media) and /attach (Attach file) -> emits RequestedMedia
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash",
            { open: true, query: "image", x: 16, y: 24 },
          );
          yield* play.expect(HtmlLocator.role("option", { name: /Insert media/u })).toHaveCount(1);
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash-nav",
            { key: "enter" },
          );
          expect(requestedMediaKinds).toEqual(["media"]);

          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash",
            { open: true, query: "attach", x: 16, y: 24 },
          );
          yield* play.expect(HtmlLocator.role("option", { name: /Attach file/u })).toHaveCount(1);
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash-nav",
            { key: "enter" },
          );
          expect(requestedMediaKinds).toEqual(["media", "file"]);

          // Cmd/Ctrl+Enter emits Submitted
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-submit",
            {},
          );
          expect(submits).toBe(1);
        }).pipe(Effect.provide(TestHost.layer()));
      }),
  );

  it.effect(
    "redirects /studio/drafts into Posts Drafts tab, opens lazy QuickPostDialog in-place with validation, and creates a draft",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-drafts");
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        };
        let allPosts: Array<PostRow> = [
          {
            postId: Schema.decodeSync(PostId)("post-draft-1"),
            workspaceId: wsId,
            status: "draft",
            result: null,
            scheduledAt: null,
            createdAt: when,
            socialAccountIds: [],
            tagIds: [],
            queueId: null,
            firstLine: "Unfinished Q4 release draft",
          },
          {
            postId: Schema.decodeSync(PostId)("post-sched-1"),
            workspaceId: wsId,
            status: "scheduled",
            result: null,
            scheduledAt: when,
            createdAt: when,
            socialAccountIds: [],
            tagIds: [],
            queueId: null,
            firstLine: "Scheduled announcement",
          },
        ];
        let createdBody: string | null = null;

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: allPosts, cursor: null }),
            CreatePost: (input: {
              readonly postId: PostId;
              readonly content: { readonly parts: ReadonlyArray<{ readonly text: string }> };
            }) => {
              createdBody = input.content.parts[0]?.text ?? null;
              allPosts = [
                {
                  postId: input.postId,
                  workspaceId: wsId,
                  status: "draft",
                  result: null,
                  scheduledAt: null,
                  createdAt: when,
                  socialAccountIds: [],
                  tagIds: [],
                  queueId: null,
                  firstLine: createdBody ?? "",
                },
                ...allPosts,
              ];
              return Effect.succeed({
                commandId: "cmd-create-draft",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: "Drafts" }))
            .toHaveAttribute("aria-pressed", "true");
          yield* play
            .expect(HtmlLocator.role("button", { name: /Unfinished Q4 release draft/u }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Scheduled announcement/u }))
            .toHaveCount(0);

          // Opening "+ New post" from Drafts tab stays on Drafts tab and mounts QuickPostDialog
          yield* play.click(
            Locator.inside(Locator.tag("header"), HtmlLocator.role("button", { name: "New post" })),
          );
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(1);
          // Empty submit triggers validation alert
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(1);
          // Typing valid text and saving submits CreatePost cleanly and opens fullscreen PostDocumentEditor
          yield* play.type(HtmlLocator.label("Post copy"), "Fresh draft from Drafts view");
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          expect(createdBody).toBe("Fresh draft from Drafts view");
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);
          // Returning to Posts preserves Drafts tab with the new draft listed
          yield* play.click(HtmlLocator.role("button", { name: "Posts" }));
          yield* play
            .expect(HtmlLocator.role("button", { name: "Drafts" }))
            .toHaveAttribute("aria-pressed", "true");
          yield* play
            .expect(HtmlLocator.role("button", { name: /Fresh draft from Drafts view/u }))
            .toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/drafts" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect(
    "drives ComposerPillPicker (searchable multi-select + creatable tags with input reset) and ComposerRulesPopover",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];

        const HarnessModel = Schema.Struct({
          platformsOpen: Schema.Boolean,
          selectedPlatforms: Schema.Array(Schema.String),
          tagsOpen: Schema.Boolean,
          tags: Schema.Array(Schema.String),
          rulesOpen: Schema.Boolean,
        });
        const HarnessMsg = UiSchema.TaggedEnum({
          SetPlatformsOpen: { open: Schema.Boolean },
          ToggledPlatform: { id: Schema.String },
          SetTagsOpen: { open: Schema.Boolean },
          ToggledTag: { id: Schema.String },
          AddedTag: { term: Schema.String },
          SetRulesOpen: { open: Schema.Boolean },
        });

        const Harness = Html.component({
          name: "ComposerControlsHarness",
          model: HarnessModel,
          message: HarnessMsg,
        }).make({
          init: () => ({
            platformsOpen: false,
            selectedPlatforms: [],
            tagsOpen: false,
            tags: [],
            rulesOpen: false,
          }),
          update: {
            SetPlatformsOpen: ($, { open }) => $.evolve({ platformsOpen: open }),

            ToggledPlatform: ($, { id }) => {
              events.push(`toggle:${id}`);
              const exists = $.model.selectedPlatforms.includes(id);
              return $.evolve({
                selectedPlatforms: exists
                  ? $.model.selectedPlatforms.filter((item) => item !== id)
                  : [...$.model.selectedPlatforms, id],
              });
            },

            SetTagsOpen: ($, { open }) => $.evolve({ tagsOpen: open }),

            ToggledTag: ($, { id }) => {
              const exists = $.model.tags.includes(id);
              return $.evolve({
                tags: exists ? $.model.tags.filter((item) => item !== id) : [...$.model.tags, id],
              });
            },

            AddedTag: ($, { term }) => {
              events.push(`add-tag:${term}`);
              return $.evolve({
                tags: $.model.tags.includes(term) ? $.model.tags : [...$.model.tags, term],
              });
            },

            SetRulesOpen: ($, { open }) => $.evolve({ rulesOpen: open }),
          },
          view: (h, model) =>
            h.div.children(
              ComposerPillPicker(h, {
                key: "test-platforms",
                props: {
                  open: model.platformsOpen,
                  mode: "multi",
                  iconKind: "platforms",
                  label: "Platforms",
                  triggerLabel:
                    model.selectedPlatforms.length === 0
                      ? "Platforms"
                      : `${model.selectedPlatforms.length} selected`,
                  searchPlaceholder: "Add platforms…",
                  shortcutHint: "P",
                  options: [
                    { id: "acc-x", label: "@northstudio", platform: "x" },
                    { id: "acc-bsky", label: "Product Updates", platform: "bluesky" },
                  ],
                  selectedIds: model.selectedPlatforms,
                },
                onEmit: {
                  RequestedOpen: () => HarnessMsg.SetPlatformsOpen({ open: true }),
                  RequestedClose: () => HarnessMsg.SetPlatformsOpen({ open: false }),
                  Toggled: ({ id }) => HarnessMsg.ToggledPlatform({ id }),
                  Picked: () => undefined,
                  AddedTerm: () => undefined,
                },
              }),
              ComposerPillPicker(h, {
                key: "test-tags",
                props: {
                  open: model.tagsOpen,
                  mode: "tags",
                  iconKind: "tags",
                  label: "Tags",
                  triggerLabel: model.tags.length === 0 ? "Tags" : model.tags.join(", "),
                  searchPlaceholder: "Add tags…",
                  maxSelected: 4,
                  options: [
                    ...model.tags.map((term) => ({ id: term, label: term })),
                    { id: "engineering", label: "engineering" },
                  ].filter((opt, idx, arr) => arr.findIndex((o) => o.id === opt.id) === idx),
                  selectedIds: model.tags,
                },
                onEmit: {
                  RequestedOpen: () => HarnessMsg.SetTagsOpen({ open: true }),
                  RequestedClose: () => HarnessMsg.SetTagsOpen({ open: false }),
                  Toggled: ({ id }) => HarnessMsg.ToggledTag({ id }),
                  Picked: () => undefined,
                  AddedTerm: ({ term }) => HarnessMsg.AddedTag({ term }),
                },
              }),
              ComposerRulesPopover(h, {
                key: "test-rules",
                props: {
                  open: model.rulesOpen,
                  triggerPlatform: "x",
                  triggerText: "42/280",
                  status: "warning",
                  heading: "Platform constraints",
                  items: [
                    {
                      id: "x",
                      platform: "x",
                      title: "X",
                      metric: "42/280",
                      status: "ok",
                    },
                    {
                      id: "instagram",
                      platform: "instagram",
                      title: "Instagram",
                      metric: "42/2200",
                      detail: "Attach at least 1 image or video",
                      status: "warning",
                    },
                  ],
                },
                onEmit: {
                  RequestedOpen: () => HarnessMsg.SetRulesOpen({ open: true }),
                  RequestedClose: () => HarnessMsg.SetRulesOpen({ open: false }),
                },
              }),
            ),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // 1. Multi-select Platforms pill filters by platform key and toggles checkboxes
        yield* play.click(HtmlLocator.role("button", { name: "Platforms" }));
        yield* play.expect(HtmlLocator.role("checkbox", { name: "@northstudio" })).toHaveCount(1);
        yield* play.type(HtmlLocator.role("textbox", { name: "Add platforms…" }), "bluesky");
        yield* play.expect(HtmlLocator.role("checkbox", { name: "@northstudio" })).toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("checkbox", { name: "Product Updates" }))
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("checkbox", { name: "Product Updates" }));
        expect(events).toContain("toggle:acc-bsky");

        // 2. Creatable Tags pill creates a custom term on Enter and clears the search value prop
        yield* play.click(HtmlLocator.role("button", { name: "Tags" }));
        const tagInput = HtmlLocator.role("textbox", { name: "Add tags…" });
        yield* play.type(tagInput, "effect");
        yield* play.fire(tagInput, "keydown", { key: "Enter" });
        expect(events).toContain("add-tag:effect");
        yield* play.expect(HtmlLocator.role("checkbox", { name: "effect" })).toHaveAttributes({
          "aria-checked": "true",
        });
        yield* play.expect(tagInput).toHaveValue("");

        // 3. Calm rules pill opens floating constraints checklist
        yield* play.click(HtmlLocator.role("button", { name: "Platform rules" }));
        yield* play.expect(Locator.text("Platform constraints")).toHaveCount(1);
        yield* play.expect(Locator.text("Attach at least 1 image or video")).toHaveCount(1);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it("evaluates domain-grounded post and blog composer rules per platform", () => {
    // Social: X weighted links (23 chars) + YouTube forbidden chars + media-required platforms
    const longUrl = "https://example.com/a/very/long/url/that/would/otherwise/exceed/limits/easily";
    const post = evaluatePostGuidance(`Watch <demo> ${longUrl}`, ["x", "instagram", "youtube"]);
    expect(post.tightest?.platform).toBe("x");
    expect(post.tightest?.length).toBeLessThan(50);
    expect(post.blocksSchedule).toBe(true);
    expect(post.notices.some((n) => n.id === "media-required")).toBe(true);
    expect(post.notices.some((n) => n.id === "forbidden-youtube")).toBe(true);

    // Attaching media clears Instagram's media-required warning live
    const withMedia = evaluatePostGuidance("Calm update", ["instagram"], true);
    expect(withMedia.blocksSchedule).toBe(false);
    expect(withMedia.notices).toEqual([]);
    expect(withMedia.budgets[0]?.missingMedia).toBe(false);

    // Social: text exceeding X's 280 limit surfaces error notice & over flag
    const tooLong = evaluatePostGuidance("a".repeat(290), ["x", "linkedin"]);
    expect(tooLong.tightest?.platform).toBe("x");
    expect(tooLong.tightest?.over).toBe(true);
    expect(tooLong.notices.some((n) => n.id === "over-x")).toBe(true);

    // Blog: DEV.to enforces 128-char title, max 4 alphanumeric-only tags, 0 categories
    const devto = evaluateBlogGuidance({
      platform: "devto",
      title: "x".repeat(140),
      excerpt: "Short summary",
      tags: ["effect", "web-dev", "a", "b", "c"],
      categories: [],
    });
    expect(devto.maxTitleLength).toBe(128);
    expect(devto.maxCategories).toBe(0);
    expect(devto.invalidTags).toEqual(["web-dev"]);
    expect(devto.notices.map((n) => n.id)).toEqual([
      "blog-title-too-long",
      "blog-tags-over",
      "blog-tags-invalid",
    ]);

    // Blog: Hashnode has takesFuture=false and 15-tag ceiling
    const hashnode = evaluateBlogGuidance({
      platform: "hashnode",
      title: "Calm release notes",
      excerpt: "",
      tags: ["release-notes"],
      categories: [],
    });
    expect(hashnode.takesFuture).toBe(false);
    expect(hashnode.maxTags).toBe(15);
    expect(hashnode.invalidTags).toEqual([]);
    expect(hashnode.notices).toEqual([]);
  });

  it.effect("drives ScheduleDateTimePicker calendar grid and Peal TimeField updates", () =>
    Effect.gen(function* () {
      const picked: Array<string> = [];

      const PickerHarnessModel = Schema.Struct({
        open: Schema.Boolean,
        value: Schema.String,
      });
      const PickerHarnessMsg = UiSchema.TaggedEnum({
        SetOpen: { open: Schema.Boolean },
        Changed: { value: Schema.String },
      });

      const PickerHarness = Html.component({
        name: "SchedulePickerHarness",
        model: PickerHarnessModel,
        message: PickerHarnessMsg,
      }).make({
        init: () => ({ open: false, value: "2026-12-15T09:00" }),
        update: {
          SetOpen: ($, { open }) => $.evolve({ open }),

          Changed: ($, { value }) => {
            picked.push(value);
            return $.evolve({ value });
          },
        },
        view: (h, model) =>
          ScheduleDateTimePicker(h, {
            key: "test-schedule-picker",
            props: {
              id: "test-schedule",
              open: model.open,
              value: model.value,
              label: "Publish time",
              variant: "pill",
              timeZoneLabel: "UTC",
            },
            onEmit: {
              RequestedOpen: () => PickerHarnessMsg.SetOpen({ open: true }),
              RequestedClose: () => PickerHarnessMsg.SetOpen({ open: false }),
              Changed: ({ value }) => PickerHarnessMsg.Changed({ value }),
            },
          }),
      });

      const play = yield* HtmlPlay.make(PickerHarness, {});
      yield* play.click(HtmlLocator.role("button", { name: "Publish time" }));
      yield* play.expect(HtmlLocator.role("grid")).toHaveCount(1);
      const timeInput = HtmlLocator.role("textbox", { name: "Time" });
      yield* play.type(timeInput, "18:00");
      yield* play.fire(timeInput, "keydown", { key: "Enter" });
      expect(picked.at(-1)).toBe("2026-12-15T18:00");
    }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "attaches workspace media in QuickPostDialog via ComposerMediaPicker and includes assetId in CreatePost",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-media-picker");
        const assetId = Schema.decodeSync(MediaAssetId)("asset-hero-01");
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        };
        const submittedMedia: Array<ReadonlyArray<MediaAssetId>> = [];
        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: [], cursor: null }),
            CreatePost: (input: {
              readonly postId: PostId;
              readonly content: {
                readonly parts: ReadonlyArray<{ readonly media: ReadonlyArray<MediaAssetId> }>;
              };
            }) => {
              submittedMedia.push(input.content.parts[0]?.media ?? []);
              return Effect.succeed({
                commandId: "cmd-create-media-post",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              });
            },
          },
          mediaClient: {
            List: () =>
              Effect.succeed({
                entries: [
                  {
                    assetId,
                    workspaceId: wsId,
                    contentType: Schema.decodeSync(ContentType)("image/png"),
                    byteSize: 4096,
                    status: "ready",
                    aiGenerated: false,
                    createdAt: when,
                  },
                ],
                cursor: null,
              }),
            Download: () =>
              Effect.succeed({
                assetId,
                contentType: Schema.decodeSync(ContentType)("image/png"),
                download: {
                  method: "GET" as const,
                  url: "https://cdn.example.com/asset-hero-01.png",
                  headers: {},
                  expiresAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
                },
              }),
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          yield* play.press("c");
          yield* play.type(HtmlLocator.label("Post copy"), "Launch visual post");
          yield* play.click(HtmlLocator.role("button", { name: "Attach media" }));
          yield* play.expect(Locator.text("Upload from computer")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "ASSET-HE" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Remove media" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          expect(submittedMedia).toEqual([[assetId]]);
          // Creating a post opens fullscreen PostDocumentEditor directly
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeSignedInAuthLayer(),
            domainsLayer,
          ]),
        );
      }),
  );

  it.effect(
    "edits an existing draft post in fullscreen PostDocumentEditor (copy + media) and submits PublishingUI.EditPost",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-edit-draft");
        const postId = Schema.decodeSync(PostId)("post-edit-1");
        const assetId = Schema.decodeSync(MediaAssetId)("asset-edit-01");
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        };
        const editedPayloads: Array<{
          readonly text: string;
          readonly media: ReadonlyArray<MediaAssetId>;
        }> = [];
        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          publishingClient: {
            List: () =>
              Effect.succeed({
                entries: [
                  {
                    postId,
                    workspaceId: wsId,
                    status: "draft",
                    result: null,
                    scheduledAt: null,
                    createdAt: when,
                    socialAccountIds: [],
                    tagIds: [],
                    queueId: null,
                    firstLine: "Original draft copy",
                  },
                ],
                cursor: null,
              }),
            Details: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    _tag: "Created" as const,
                    workspaceId: wsId,
                    revision: 1,
                    status: { _tag: "Draft" as const },
                    content: {
                      parts: [{ text: "Original draft copy", media: [], delaySeconds: 0 }],
                    },
                    targets: [],
                    tagIds: [],
                    queueId: null,
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            EditPost: (input: {
              readonly postId: PostId;
              readonly content: {
                readonly parts: ReadonlyArray<{
                  readonly text: string;
                  readonly media: ReadonlyArray<MediaAssetId>;
                }>;
              };
            }) => {
              const part = input.content.parts[0];
              editedPayloads.push({
                text: part?.text ?? "",
                media: part?.media ?? [],
              });
              return Effect.succeed({
                commandId: "cmd-edit-draft-post",
                reply: undefined,
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              });
            },
          },
          mediaClient: {
            List: () =>
              Effect.succeed({
                entries: [
                  {
                    assetId,
                    workspaceId: wsId,
                    contentType: Schema.decodeSync(ContentType)("image/png"),
                    byteSize: 2048,
                    status: "ready",
                    aiGenerated: false,
                    createdAt: when,
                  },
                ],
                cursor: null,
              }),
            Download: () =>
              Effect.succeed({
                assetId,
                contentType: Schema.decodeSync(ContentType)("image/png"),
                download: {
                  method: "GET" as const,
                  url: "https://cdn.example.com/asset-edit-01.png",
                  headers: {},
                  expiresAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
                },
              }),
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Clicking the draft row opens fullscreen PostDocumentEditor directly
          yield* play.click(HtmlLocator.role("button", { name: /Original draft copy/u }));
          yield* play.expect(HtmlLocator.role("button", { name: "Posts" })).toHaveCount(1);

          // Edit post copy, attach workspace media, and save draft
          yield* play.type(HtmlLocator.label("Post copy"), "Updated draft copy with media");
          yield* play.click(HtmlLocator.role("button", { name: "Attach media" }));
          yield* play.click(HtmlLocator.role("button", { name: "ASSET-ED" }));
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));

          expect(editedPayloads).toEqual([
            { text: "Updated draft copy with media", media: [assetId] },
          ]);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeSignedInAuthLayer(),
            domainsLayer,
          ]),
        );
      }),
  );

  it("enforces full peal-domain-publishing media, format, size, mixing, and required-option constraints", () => {
    // 1. Instagram rejects PNG (JPEG / MP4 / MOV only)
    const igPng = evaluatePostGuidance("Photo update", ["instagram"], {
      count: 1,
      files: [{ assetId: "a1", contentType: "image/png", byteSize: 50_000 }],
    });
    expect(igPng.blocksSchedule).toBe(true);
    expect(igPng.budgets[0]?.issues.some((m) => m.includes("PNG"))).toBe(true);

    // 2. X rejects > 4 images and rejects mixing image + video or GIF + image
    const xTooMany = evaluatePostGuidance("Thread opener", ["x"], {
      count: 5,
      files: Array.from({ length: 5 }, (_, i) => ({
        assetId: `img-${i}`,
        contentType: "image/jpeg",
        byteSize: 100_000,
      })),
    });
    expect(xTooMany.blocksSchedule).toBe(true);
    expect(xTooMany.budgets[0]?.issues.some((m) => m.includes("4"))).toBe(true);

    const xMixed = evaluatePostGuidance("Mixed", ["x"], {
      count: 2,
      files: [
        { assetId: "i1", contentType: "image/jpeg", byteSize: 100_000 },
        { assetId: "v1", contentType: "video/mp4", byteSize: 1_000_000 },
      ],
    });
    expect(xMixed.blocksSchedule).toBe(true);
    expect(xMixed.budgets[0]?.issues.some((m) => m.includes("mix images and videos"))).toBe(true);

    const xGifAlone = evaluatePostGuidance("GIF plus photo", ["x"], {
      count: 2,
      files: [
        { assetId: "g1", contentType: "image/gif", byteSize: 100_000 },
        { assetId: "i2", contentType: "image/jpeg", byteSize: 100_000 },
      ],
    });
    expect(xGifAlone.blocksSchedule).toBe(true);
    expect(xGifAlone.budgets[0]?.issues.some((m) => m.includes("GIF"))).toBe(true);

    // 3. YouTube requires video + title + madeForKids; satisfies all once provided
    const ytMissing = evaluatePostGuidance("Video description", ["youtube"], {
      count: 1,
      files: [{ assetId: "v1", contentType: "video/mp4", byteSize: 5_000_000 }],
    });
    expect(ytMissing.blocksSchedule).toBe(true);
    expect(ytMissing.budgets[0]?.issues.some((m) => m.includes("title"))).toBe(true);
    expect(ytMissing.budgets[0]?.issues.some((m) => m.includes("made for kids"))).toBe(true);

    const ytReady = evaluatePostGuidance(
      "Video description",
      ["youtube"],
      {
        count: 1,
        files: [{ assetId: "v1", contentType: "video/mp4", byteSize: 5_000_000 }],
      },
      {
        youtubeTitle: "Q4 Release Walkthrough",
        youtubeMadeForKids: false,
        tiktokPrivacyLevel: null,
        pinterestBoardId: "",
      },
    );
    expect(ytReady.blocksSchedule).toBe(false);

    // 4. TikTok requires privacyLevel; Pinterest requires numeric boardId
    const ttMissing = evaluatePostGuidance("Short clip", ["tiktok"], {
      count: 1,
      files: [{ assetId: "v1", contentType: "video/mp4", byteSize: 5_000_000 }],
    });
    expect(ttMissing.blocksSchedule).toBe(true);
    expect(ttMissing.budgets[0]?.issues.some((m) => m.includes("visibility"))).toBe(true);

    const pinBadBoard = evaluatePostGuidance(
      "Pin description",
      ["pinterest"],
      {
        count: 1,
        files: [{ assetId: "i1", contentType: "image/jpeg", byteSize: 100_000 }],
      },
      {
        youtubeTitle: "",
        youtubeMadeForKids: null,
        tiktokPrivacyLevel: null,
        pinterestBoardId: "not-numeric",
      },
    );
    expect(pinBadBoard.blocksSchedule).toBe(true);
  });

  it.effect(
    "defaults QuickPostDialog to Publish now, blocks invalid platform constraints, supports Delivery pill Draft mode, and sends When.Now on Publish",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-publish-now");
        const accX = Schema.decodeSync(SocialAccountId)("acc-x-pub");
        const accIg = Schema.decodeSync(SocialAccountId)("acc-ig-pub");
        const when = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const studio: Belonging = {
          workspaceId: wsId,
          name: "North Studio",
          slug: Schema.decodeSync(Slug)("studio"),
          role: "owner",
          twoStepRequired: false,
        };
        const scheduledWhenTags: Array<string> = [];
        let createCalls = 0;

        const domainsLayer = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    accounts: {
                      [accX]: {
                        platform: "x",
                        login: "xOAuth",
                        handle: "north_x",
                        displayName: "North X",
                        avatarUrl: null,
                        label: "North X",
                        status: "active",
                        reconnectNeeded: false,
                        tokenExpiresAt: null,
                        tokenRenews: true,
                        connectedAt: when,
                      },
                      [accIg]: {
                        platform: "instagram",
                        login: "instagramLogin",
                        handle: "north_ig",
                        displayName: "North IG",
                        avatarUrl: null,
                        label: "North IG",
                        status: "active",
                        reconnectNeeded: false,
                        tokenExpiresAt: null,
                        tokenRenews: true,
                        connectedAt: when,
                      },
                    },
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
          },
          publishingClient: {
            List: () => Effect.succeed({ entries: [], cursor: null }),
            CreatePost: (input: { readonly postId: PostId }) => {
              createCalls += 1;
              return Effect.succeed({
                commandId: `cmd-c-${createCalls}`,
                reply: { signed: false, revision: 0, status: { _tag: "Draft" } },
                receipt: { stream: `Post/${input.postId}`, version: 1 },
                commits: [{ stream: `Post/${input.postId}`, version: 1 }],
              });
            },
            SchedulePost: (input: {
              readonly postId: PostId;
              readonly when: { readonly _tag: string };
            }) => {
              scheduledWhenTags.push(input.when._tag);
              return Effect.succeed({
                commandId: `cmd-s-${scheduledWhenTags.length}`,
                reply: { revision: 1, status: { _tag: "Scheduled" } },
                receipt: { stream: `Post/${input.postId}`, version: 2 },
                commits: [{ stream: `Post/${input.postId}`, version: 2 }],
              });
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Open composer: defaults to Publish now (not Draft)
          yield* play.press("c");
          yield* play.expect(HtmlLocator.role("button", { name: "Publish now" })).toHaveCount(1);

          // Selecting Instagram without media blocks Publish now client-side (0 API calls)
          yield* play.type(HtmlLocator.label("Post copy"), "Launching today!");
          yield* play.click(HtmlLocator.role("button", { name: "Channels" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: "North IG" }));
          yield* play.click(HtmlLocator.role("button", { name: "Publish now" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveText(/Instagram/u);
          expect(createCalls).toBe(0);

          // Switching Delivery pill to Draft allows saving even with incomplete platform constraints
          yield* play.click(HtmlLocator.role("button", { name: "Delivery" }));
          yield* play.click(HtmlLocator.role("button", { name: "Draft" }));
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);
          expect(createCalls).toBe(1);
          expect(scheduledWhenTags).toEqual([]);

          // Return via Escape, open again, pick X, and Publish now -> sends SchedulePost with When.Now
          yield* play.press("Escape");
          yield* play.press("c");
          yield* play.type(HtmlLocator.label("Post copy"), "Ship it immediately!");
          yield* play.click(HtmlLocator.role("button", { name: "Channels" }));
          yield* play.click(HtmlLocator.role("checkbox", { name: "North X" }));
          yield* play.click(HtmlLocator.role("button", { name: "Publish now" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(0);
          expect(createCalls).toBe(2);
          expect(scheduledWhenTags).toEqual(["Now"]);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            makeSignedInAuthLayer(),
            domainsLayer,
          ]),
        );
      }),
  );

  it("parses Markdown (.md) documents into strict peal-domain-blogs Body with frontmatter and H1 extraction", () => {
    const isBody = Schema.is(Body);
    const md = [
      "---",
      'title: "Frontmatter Launch Title"',
      "---",
      "",
      "## Overview",
      "",
      "Check **bold**, *italic* (keep snake_case_var intact), ~~old~~, `code`, and [docs](https://peal.social/docs) plus [bad](javascript:alert(1)).",
      "",
      "- Alpha item",
      "  - Nested bullet",
      "- Beta item",
      "",
      "1. First step",
      "2. Second step",
      "",
      "> Editorial quote",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "---",
      "",
      "![Hero diagram](https://peal.social/hero.png)",
    ].join("\n");

    const replaced = parseMarkdownDocument(md, { extractTitle: true });
    expect(replaced.title).toBe("Frontmatter Launch Title");
    expect(isBody(replaced.body)).toBe(true);
    expect(replaced.body.content.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "orderedList",
      "blockquote",
      "codeBlock",
      "horizontalRule",
      "paragraph",
    ]);

    // Verify javascript: link was stripped while https:// link survived, and snake_case_var stayed unmarked
    const para = replaced.body.content[1];
    expect(para?.type).toBe("paragraph");
    if (para?.type === "paragraph") {
      const linkNode = para.content?.find(
        (n) => n.type === "text" && n.marks?.some((m) => m.type === "link"),
      );
      expect(linkNode).toEqual({
        type: "text",
        text: "docs",
        marks: [{ type: "link", attrs: { href: "https://peal.social/docs" } }],
      });
      const rawText = (para.content ?? []).map((n) => (n.type === "text" ? n.text : "")).join("");
      expect(rawText).toContain("snake_case_var");
      expect(rawText).not.toContain("javascript:");
    }

    // Leading # H1 extracts title on replace, stays H2 on insert
    const h1Doc = "# Direct Heading Title\n\nBody paragraph.";
    const asReplace = parseMarkdownDocument(h1Doc, { extractTitle: true });
    expect(asReplace.title).toBe("Direct Heading Title");
    expect(asReplace.body.content).toHaveLength(1);
    expect(asReplace.body.content[0]?.type).toBe("paragraph");

    const asInsert = parseMarkdownDocument(h1Doc, { extractTitle: false });
    expect(asInsert.title).toBeNull();
    expect(asInsert.body.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Direct Heading Title" }],
    });

    // File classification & byte formatting
    expect(isMarkdownFile("notes.md", "")).toBe(true);
    expect(isMarkdownFile("readme.txt", "text/plain")).toBe(true);
    expect(classifyBlogFile("notes.md", "text/markdown")).toBe("markdown");
    expect(classifyBlogFile("photo.png", "image/png")).toBe("image");
    expect(classifyBlogFile("deck.pdf", "application/pdf")).toBe("media");
    expect(classifyBlogFile("archive.zip", "application/zip")).toBe("unsupported");
    expect(formatAttachmentBytes(54)).toBe("54 B");
    expect(formatAttachmentBytes(1536)).toBe("1.5 KB");
    expect(formatAttachmentBytes(2_621_440)).toBe("2.5 MB");
  });

  it.effect(
    "omits Insert media and Attach files from plain (Posts) slash menu while driving MarkdownAttachmentDialog 3-option flow",
    () =>
      Effect.gen(function* () {
        const chosenActions: Array<MarkdownAction> = [];
        let dismissedCount = 0;

        const HarnessMsg = UiSchema.TaggedEnum({
          Chose: { action: Schema.Literals(["keep", "insert", "replace"]) },
          Dismissed: {},
        });
        const Harness = Html.component({
          name: "PlainSlashAndMdDialogHarness",
          model: Schema.Boolean,
          message: HarnessMsg,
        }).make({
          init: () => true,
          update: {
            Chose: (open, { action }) => {
              chosenActions.push(action);
              return open;
            },

            Dismissed: () => {
              dismissedCount += 1;
              return false;
            },
          },
          view: (h, dialogOpen) =>
            h.div.children(
              RichEditor(h, {
                key: "plain-post-editor",
                props: {
                  inputId: "post-plain-slash",
                  mode: "plain",
                  variant: "borderless",
                  label: "Post body",
                  value: "",
                  placeholder: "Write…",
                  disabled: false,
                  invalid: false,
                },
                onEmit: {
                  Changed: () => undefined,
                  Submitted: () => undefined,
                  RequestedMedia: () => undefined,
                  RequestedReplaceImage: () => undefined,
                  DroppedFile: () => undefined,
                },
              }),
              MarkdownAttachmentDialog(h, {
                key: "md-dialog-under-test",
                props: {
                  file: dialogOpen
                    ? {
                        fileName: "launch-notes.md",
                        byteSize: 255,
                        contentType: "text/markdown",
                        textContent: "# Launch\n\nHello",
                      }
                    : null,
                  documentTitle: "Q1 Release",
                },
                onEmit: {
                  Chosen: ({ action }) => HarnessMsg.Chose({ action }),
                  Dismissed: () => HarnessMsg.Dismissed(),
                },
              }),
            ),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Harness, {});

          // 1. Plain (Posts) mode slash menu ONLY shows Bulleted list & Numbered list (never Insert media / Attach files)
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-ready",
            {},
          );
          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-slash",
            { open: true, query: "", x: 10, y: 20 },
          );
          yield* play
            .expect(
              Locator.inside(
                HtmlLocator.role("listbox", { name: "Insert block" }),
                HtmlLocator.role("option"),
              ),
            )
            .toHaveCount(2);
          yield* play.expect(HtmlLocator.role("option", { name: /Insert media/u })).toHaveCount(0);
          yield* play.expect(HtmlLocator.role("option", { name: /Attach files/u })).toHaveCount(0);

          // 2. MarkdownAttachmentDialog exposes all 3 options with keyboard navigation & click
          yield* play
            .expect(HtmlLocator.role("option", { name: "Keep as attachment" }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("option", { name: "Insert file contents here" }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("option", { name: "Replace document with file contents" }))
            .toHaveCount(1);

          yield* play.click(HtmlLocator.role("option", { name: "Keep as attachment" }));
          yield* play.click(HtmlLocator.role("option", { name: "Insert file contents here" }));
          yield* play.click(
            HtmlLocator.role("option", { name: "Replace document with file contents" }),
          );
          expect(chosenActions).toEqual(["keep", "insert", "replace"]);

          // Filtering narrows options, Enter triggers active row, and Escape dismisses cleanly
          const filterInput = HtmlLocator.role("textbox", { name: "Add text file" });
          yield* play.type(filterInput, "replace");
          yield* play
            .expect(HtmlLocator.role("option", { name: "Keep as attachment" }))
            .toHaveCount(0);
          yield* play
            .expect(HtmlLocator.role("option", { name: "Replace document with file contents" }))
            .toHaveCount(1);
          yield* play.fire(filterInput, "keydown", { key: "Enter" });
          expect(chosenActions).toEqual(["keep", "insert", "replace", "replace"]);
          yield* play.fire(filterInput, "keydown", { key: "Escape" });
          expect(dismissedCount).toBe(1);
        }).pipe(Effect.provide(TestHost.layer()));
      }),
  );
});
