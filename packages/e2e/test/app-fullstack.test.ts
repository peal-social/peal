import { describe, expect, it } from "@effect/vitest";
import { AppRoute } from "@peal/app/routes";
import * as Effect from "effect/Effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { appLayer, firstOf, makeFullStack } from "./support/full-stack.ts";

// Each flow is a bug Peal shipped, or a rule an audit fixed. A flow earns its place by failing when
// that bug is put back, so add one per real bug rather than for coverage.

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const composerBody = Locator.attr("id", "composer-body");

const publishRoute = (workspace: string) =>
  AppRoute.Publish({ params: { workspace } });

const previews = (
  posts: ReadonlyMap<string, { readonly previewText: string }>
) => [...posts.values()].map(({ previewText }) => previewText).toSorted();

describe("the web app on the real server", () => {
  it.effect("keeps cancelled posts out of the post list (#1094)", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");
      const account = yield* stack.connect(owner, workspace, "bluesky");

      for (const [postId, title] of [
        ["pst_kept", "Launch draft"],
        ["pst_cancelled", "Withdrawn draft"],
      ] as const) {
        yield* stack.command(owner, "CreatePost", {
          idempotencyKey: crypto.randomUUID(),
          parts: [{ mediaIds: [], text: title }],
          postId,
          targets: [
            {
              platform: "bluesky",
              socialAccountId: account,
              targetId: `tgt_${postId}`,
            },
          ],
          title,
          workspaceId: workspace.id,
        });
      }

      yield* stack.command(owner, "CancelPost", {
        postId: "pst_cancelled",
        workspaceId: workspace.id,
      });
      const stored = yield* stack.readPosts(owner, workspace);
      expect(stored.get("pst_cancelled")?.status).toBe("cancelled");

      const path = `/${workspace.slug}/publish`;
      yield* Effect.gen(function* steps() {
        const { play } = yield* stack.openApp(
          owner,
          path,
          publishRoute(workspace.slug)
        );

        yield* play.expect(Locator.text("Launch draft")).toExist();
        yield* play.expect(Locator.text("Withdrawn draft")).toBeAbsent();
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));
    }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps every part and each platform's own version on save (#1140)",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        const bluesky = yield* stack.connect(owner, workspace, "bluesky");
        const linkedin = yield* stack.connect(owner, workspace, "linkedin");
        yield* stack.command(owner, "CreatePost", {
          idempotencyKey: crypto.randomUUID(),
          parts: ["Intro", "Second part", "Third part"].map((text) => ({
            mediaIds: [],
            text,
          })),
          postId: "pst_thread",
          targets: [
            {
              platform: "bluesky",
              socialAccountId: bluesky,
              targetId: "tgt_bluesky",
            },
            {
              overrideParts: [{ mediaIds: [], text: "Written for LinkedIn" }],
              platform: "linkedin",
              socialAccountId: linkedin,
              targetId: "tgt_linkedin",
            },
          ],
          title: "Launch thread",
          workspaceId: workspace.id,
        });

        const path = `/${workspace.slug}/publish`;
        yield* Effect.gen(function* steps() {
          const { play, settle } = yield* stack.openApp(
            owner,
            path,
            publishRoute(workspace.slug)
          );

          yield* play.click(firstOf(button(/Launch thread/u)));
          yield* settle;
          yield* play.type(composerBody, "Edited intro");
          yield* play.click(button("Save draft"));
          yield* settle;
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));

        const saved = (yield* stack.readPosts(owner, workspace)).get(
          "pst_thread"
        );

        expect(saved?.parts?.map(({ text }) => text)).toEqual([
          "Edited intro",
          "Second part",
          "Third part",
        ]);
        expect(
          saved?.targets
            ?.find(({ platform }) => platform === "linkedin")
            ?.overrideParts?.map(({ text }) => text)
        ).toEqual(["Written for LinkedIn"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "loads each workspace on opening it, and keeps them apart (#1112)",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const first = yield* stack.createWorkspace(owner, "first");
        const client = yield* stack.signUp("client");
        const second = yield* stack.createWorkspace(client, "second");
        yield* stack.joinAsEditor(client, second, owner);

        for (const [author, workspace] of [
          [owner, first],
          [client, second],
        ] as const) {
          const account = yield* stack.connect(author, workspace, "bluesky");
          yield* stack.command(author, "CreatePost", {
            idempotencyKey: crypto.randomUUID(),
            parts: [{ mediaIds: [], text: `Post of ${workspace.slug}` }],
            postId: `pst_${workspace.slug}`,
            targets: [
              {
                platform: "bluesky",
                socialAccountId: account,
                targetId: `tgt_${workspace.slug}`,
              },
            ],
            title: `Post of ${workspace.slug}`,
            workspaceId: workspace.id,
          });
        }

        // A link to the workspace the app doesn't open by default.
        const path = `/${second.slug}/publish`;
        yield* Effect.gen(function* steps() {
          const { play, settle } = yield* stack.openApp(
            owner,
            path,
            publishRoute(second.slug)
          );

          yield* play.expect(Locator.text("Post of second")).toExist();
          yield* play.expect(Locator.text("Post of first")).toBeAbsent();
          yield* play.click(firstOf(button("New post")));
          yield* play.type(composerBody, "Unsaved text of second");

          yield* play.click(button(/Workspace second/u));
          yield* play.click(
            HtmlLocator.role("menuitem", { name: /Workspace first/u })
          );
          yield* settle;
          yield* play.click(
            firstOf(HtmlLocator.role("link", { name: /^Publish/u }))
          );
          yield* settle;
          yield* play.expect(Locator.text("Post of first")).toExist();
          yield* play.expect(Locator.text("Post of second")).toBeAbsent();

          yield* play.click(firstOf(button("New post")));
          yield* play.expect(composerBody).toHaveValue("");
          yield* play.type(composerBody, "Written in first");
          yield* play.click(button("Save draft"));
          yield* settle;
        }).pipe(Effect.provide(appLayer(path, owner, first)));

        expect(previews(yield* stack.readPosts(owner, first))).toEqual([
          "Post of first",
          "Written in first",
        ]);
        expect(previews(yield* stack.readPosts(owner, second))).toEqual([
          "Post of second",
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "refuses a save from a tab whose editor has since lost write access",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        yield* stack.connect(owner, workspace, "bluesky");
        const editor = yield* stack.signUp("editor");
        yield* stack.joinAsEditor(owner, workspace, editor);

        const path = `/${workspace.slug}/publish`;
        yield* Effect.gen(function* steps() {
          const { play, settle } = yield* stack.openApp(
            editor,
            path,
            publishRoute(workspace.slug)
          );

          yield* play.click(firstOf(button("New post")));
          yield* play.type(composerBody, "Written while an editor");
          yield* stack.command(owner, "ChangeMemberRole", {
            role: "approver",
            userId: editor.userId,
            workspaceId: workspace.id,
          });
          yield* play.click(button("Save draft"));
          yield* settle;

          yield* play.expect(Locator.text("Could not save post")).toExist();
          yield* play
            .expect(composerBody)
            .toHaveValue("Written while an editor");
        }).pipe(Effect.provide(appLayer(path, editor, workspace)));

        expect(previews(yield* stack.readPosts(owner, workspace))).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "opens a sent post to read, with a link to the live post (#1311)",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        const account = yield* stack.connect(owner, workspace, "bluesky");
        const permalink = "https://bsky.app/profile/acme.example/post/1";
        yield* stack.command(owner, "CreatePost", {
          idempotencyKey: crypto.randomUUID(),
          parts: [{ mediaIds: [], text: "We are live" }],
          postId: "pst_sent",
          targets: [
            {
              platform: "bluesky",
              socialAccountId: account,
              targetId: "tgt_sent",
            },
          ],
          title: "Launch day",
          workspaceId: workspace.id,
        });
        yield* stack.command(owner, "SchedulePost", {
          postId: "pst_sent",
          scheduledAt: "2030-01-01T09:00:00.000Z",
          timeZone: "Europe/Paris",
          workspaceId: workspace.id,
        });
        yield* stack.markPublished({
          permalink,
          postId: "pst_sent",
          targetId: "tgt_sent",
          workspace,
        });

        const path = `/${workspace.slug}/publish`;
        yield* Effect.gen(function* steps() {
          const { play, settle } = yield* stack.openApp(
            owner,
            path,
            publishRoute(workspace.slug)
          );

          yield* play.click(firstOf(button(/Launch day/u)));
          yield* settle;

          yield* play
            .expect(HtmlLocator.role("link", { name: "View on Bluesky" }))
            .toHaveAttribute("href", permalink);
          yield* play.expect(composerBody).toBeAbsent();
          yield* play.expect(button("Save draft")).toBeAbsent();
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps the invitation form until the server has accepted it (#1311)",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        const email = "teammate@peal.example";
        const emailField = Locator.attr("id", "modal-invite-email");

        const path = `/${workspace.slug}/settings/members`;
        yield* Effect.gen(function* steps() {
          const { play, setOutage, settle } = yield* stack.openApp(
            owner,
            path,
            AppRoute.SettingsMembers({ params: { workspace: workspace.slug } })
          );

          yield* play.click(firstOf(button("Invite member")));
          yield* play.type(emailField, email);
          setOutage(/InviteMember/u);
          yield* play.click(button("Send invitation"));
          yield* settle;
          yield* play.expect(Locator.text("Invitation not sent")).toExist();
          yield* play.expect(emailField).toHaveValue(email);
          expect(yield* stack.readInvitedEmails(owner, workspace)).toEqual([]);

          setOutage(null);
          yield* play.click(button("Send invitation"));
          yield* settle;
          yield* play.expect(emailField).toBeAbsent();
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));

        expect(yield* stack.readInvitedEmails(owner, workspace)).toEqual([
          email,
        ]);
      }).pipe(Effect.scoped)
  );
});
