import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import {
  PealTiptapSurface,
  plainTextToTiptapDoc,
  RichComposerEditor,
  tiptapDocToPlainText,
} from "../src/screens/RichComposerEditor.ts";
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

  it.effect(
    "disables toolbar before TipTap mounts, switches cleanly on peal-ready, and syncs list/history state",
    () =>
      Effect.gen(function* () {
        const emitted: Array<string> = [];
        const HostMsg = UiSchema.TaggedEnum({ Changed: { value: Schema.String } });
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
          },
          view: (h, value) =>
            RichComposerEditor(h, {
              key: "composer",
              props: {
                inputId: "quick-post-body",
                label: "Post content",
                value,
                placeholder: "Write…",
                disabled: false,
                invalid: false,
                autofocus: true,
              },
              onEmit: {
                Changed: ({ value: next }) => HostMsg.Changed({ value: next }),
              },
            }),
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Host, {});

          // Character counter and formatting toolbar render immediately, with buttons disabled until peal-ready
          yield* play.expect(Locator.text("11 characters")).toHaveCount(1);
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
          expect(emitted).toContain("Updated via fallback");

          // Once browser <peal-tiptap-editor> mounts and emits peal-ready, fallback textarea unmounts,
          // focus command fires after becoming visible, ariaLabel mirrors label, and toolbar activates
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

          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-formats",
            {
              bulletList: true,
              orderedList: false,
              canUndo: true,
              canRedo: false,
            },
          );
          yield* play
            .expect(HtmlLocator.role("button", { name: "Bulleted list" }))
            .toHaveAttributes({ "aria-pressed": "true" });

          yield* play.fireElement(
            PealTiptapSurface,
            Locator.tag("peal-tiptap-editor"),
            "peal-input",
            {
              value: "- Launch item one\n- Launch item two",
            },
          );
          expect(emitted[emitted.length - 1]).toBe("- Launch item one\n- Launch item two");
        }).pipe(Effect.provide(TestHost.layer()));
      }),
  );

  it.effect(
    "renders live Drafts screen scoped to status=draft, opens lazy QuickPostDialog in-place with validation, and creates a draft",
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
        const listInputs: Array<{ readonly status?: string | undefined }> = [];
        let createdBody: string | null = null;

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          publishingClient: {
            List: (input: { readonly status?: PostRow["status"] | undefined }) => {
              listInputs.push(input);
              const entries =
                input.status === undefined
                  ? allPosts
                  : allPosts.filter((row) => row.status === input.status);
              return Effect.succeed({ entries, cursor: null });
            },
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
          yield* play.expect(HtmlLocator.role("heading", { name: "Drafts" })).toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Unfinished Q4 release draft/u }))
            .toHaveCount(1);
          yield* play
            .expect(HtmlLocator.role("button", { name: /Scheduled announcement/u }))
            .toHaveCount(0);
          expect(listInputs.some((i) => i.status === "draft")).toBe(true);

          // Opening "+ New post" from Drafts keeps us on /drafts and mounts QuickPostDialog + LazyRichComposerEditor
          yield* play.click(
            Locator.inside(Locator.tag("header"), HtmlLocator.role("button", { name: "New post" })),
          );
          yield* play.expect(HtmlLocator.role("heading", { name: "New post" })).toHaveCount(1);
          // Empty submit triggers validation alert
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          yield* play.expect(HtmlLocator.role("alert")).toHaveCount(1);
          // Typing valid text and saving submits CreatePost cleanly
          yield* play.type(HtmlLocator.label("Post copy"), "Fresh draft from Drafts view");
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          expect(createdBody).toBe("Fresh draft from Drafts view");
          // Still on Drafts screen (never redirected away to /posts), and URL ?filter=status:... was stripped
          yield* play.expect(HtmlLocator.role("heading", { name: "Drafts" })).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("button", { name: "Clear" })).toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/drafts?filter=status:draft" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );
});
