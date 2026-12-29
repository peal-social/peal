import { createHmac } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { AppRoute } from "@peal/app/routes";
import { signStandardWebhook } from "@peal/server/adapters/Registry";
import * as Effect from "effect/Effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  createConnectLinkRemote,
  createReviewBatchRemote,
  fetchEnterpriseState,
  fetchPublicConnectLinkRemote,
  fetchPublicReviewBatchRemote,
  getByoXAppRemote,
  openBillingPortalRemote,
  registerOAuthAppRemote,
  rotateScimTokenRemote,
  saveByoXAppRemote,
  saveSamlConfigRemote,
  startBillingCheckoutRemote,
  submitPublicReviewDecisionRemote,
  toggleScimRemote,
  verifySamlDomainRemote,
  withdrawBillingContractRemote,
} from "../../app/src/api/PealBackendClient.ts";
import type { RemoteResult } from "../../app/src/api/PealBackendClient.ts";
import {
  appLayer,
  firstOf,
  makeFullStack,
  PASSWORD,
  WEBHOOK_URL,
} from "./support/full-stack.ts";

// Each flow is a bug Peal shipped, or a rule an audit fixed. A flow earns its place by failing when
// that bug is put back, so add one per real bug rather than for coverage.

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });
const menuItem = (name: string) => HtmlLocator.role("menuitem", { name });

const composerBody = Locator.attr("id", "composer-body");

const publishRoute = (workspace: string) =>
  AppRoute.Publish({ params: { workspace } });

const previews = (
  posts: ReadonlyMap<string, { readonly previewText: string }>
) => [...posts.values()].map(({ previewText }) => previewText).toSorted();

/** The code an authenticator app shows now for a setup key. */
const totpCode = (setupKey: string): string => {
  const bits = Array.from(setupKey.replaceAll("=", ""), (char) =>
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
      .indexOf(char)
      .toString(2)
      .padStart(5, "0")
  ).join("");

  const key = Buffer.from(
    (bits.match(/[01]{8}/gu) ?? []).map((byte) => Number.parseInt(byte, 2))
  );

  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const start = (mac.at(-1) ?? 0) % 16;
  const number = mac.readUInt32BE(start) % 2 ** 31;

  return String(number % 1_000_000).padStart(6, "0");
};

/** What the server answered, or why the app could not use it. */
const answer = <A>(call: Promise<RemoteResult<A>>) =>
  Effect.promise(async () => {
    const result = await call;

    if (!result.ok) {
      throw new Error(`${String(result.status)} ${result.error}`);
    }

    return result.data;
  });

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
        yield* play
          .expect(Locator.text("Withdrawn draft", { exact: false }))
          .toBeAbsent();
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
          yield* play
            .expect(Locator.text("Post of first", { exact: false }))
            .toBeAbsent();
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
          yield* play
            .expect(Locator.text("Post of second", { exact: false }))
            .toBeAbsent();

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

  it.effect("shows an API key that works until it is revoked", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");
      const dialog = HtmlLocator.role("dialog", { name: "Create API key" });

      const path = `/${workspace.slug}/settings/api-keys`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          path,
          AppRoute.SettingsApiKeys({ params: { workspace: workspace.slug } })
        );

        yield* play.click(firstOf(button("Create API key")));
        yield* play.type(Locator.attr("id", "modal-api-key-name"), "Agent");
        yield* play.click(
          button("Create API key").pipe(Locator.inside(dialog))
        );
        yield* settle;

        const secret = String(
          HtmlLocator.value(
            play.root.get(Locator.attr("id", "modal-reveal-secret"))
          )
        );

        expect(yield* stack.statusWithApiKey(secret, workspace)).toBe(200);

        yield* play.click(button("Done"));
        yield* play.click(button("Actions for Agent"));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Revoke key" }));
        yield* settle;
        expect(yield* stack.statusWithApiKey(secret, workspace)).toBe(401);
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));
    }).pipe(Effect.scoped)
  );

  it.effect("takes access away on the server, not only on screen", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");
      const account = yield* stack.connect(owner, workspace, "bluesky");
      const editor = yield* stack.signUp("editor");
      yield* stack.joinAsEditor(owner, workspace, editor);
      yield* stack.command(owner, "InviteMember", {
        email: "guest@peal.example",
        invitationId: "inv_guest",
        role: "editor",
        workspaceId: workspace.id,
      });

      const membersPath = `/${workspace.slug}/settings/members`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          membersPath,
          AppRoute.SettingsMembers({ params: { workspace: workspace.slug } })
        );

        yield* play.change(
          Locator.attr("id", `member-role-${editor.userId}`),
          "approver"
        );
        yield* settle;
        yield* play.click(button("Revoke invitation for guest@peal.example"));
        yield* settle;
      }).pipe(
        Effect.scoped,
        Effect.provide(appLayer(membersPath, owner, workspace))
      );

      const people = yield* stack.readView(
        owner,
        workspace,
        "WorkspaceMembers"
      );

      expect(people).toMatchObject({
        members: { [editor.userId]: "approver" },
      });
      expect(yield* stack.readInvitedEmails(owner, workspace)).toEqual([]);

      const accountsPath = `/${workspace.slug}/settings/connections`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          accountsPath,
          AppRoute.SettingsConnections({
            params: { workspace: workspace.slug },
          })
        );

        yield* play.click(firstOf(button(/^Actions for/u)));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Disconnect" }));
        yield* settle;
      }).pipe(
        Effect.scoped,
        Effect.provide(appLayer(accountsPath, owner, workspace))
      );

      const { connections } = yield* stack.readView(
        owner,
        workspace,
        "WorkspaceConnections"
      );

      expect(connections).not.toHaveProperty(account);
    }).pipe(Effect.scoped)
  );

  it.effect(
    "never shows an ad account as locked while the server still allows changes",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        yield* stack.connectAds(owner, workspace);

        const allowChanges = HtmlLocator.role("switch", {
          name: /Allow changes/u,
        });

        const path = `/${workspace.slug}/ads`;
        yield* Effect.gen(function* steps() {
          const { play, setOutage, settle } = yield* stack.openApp(
            owner,
            path,
            AppRoute.Ads({ params: { workspace: workspace.slug } })
          );

          yield* play.click(HtmlLocator.role("tab", { name: "Accounts" }));

          setOutage(/ConfigureAdAccountWrites/u);
          yield* play.click(allowChanges);
          yield* settle;
          yield* play.expect(Locator.text("That didn't work")).toExist();
          yield* play
            .expect(allowChanges)
            .toHaveAttribute("aria-checked", "true");

          setOutage(null);
          yield* play.click(allowChanges);
          yield* settle;
          yield* play
            .expect(allowChanges)
            .toHaveAttribute("aria-checked", "false");
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));

        expect(
          yield* stack.readView(owner, workspace, "WorkspaceAds")
        ).toMatchObject({
          accounts: { ad_acme: { status: "connectedReadOnly" } },
        });
      }).pipe(Effect.scoped)
  );

  it.effect("approves an ad change with the budget that was shown", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");
      yield* stack.connectAds(owner, workspace);
      yield* stack.command(owner, "ProposeAdChange", {
        adAccountId: "ad_acme",
        campaignId: null,
        currentValue: "€100/day",
        estimatedDailySpendDeltaCents: -1000,
        field: "daily_budget",
        kind: "updateBudget",
        linkedPostId: null,
        network: "meta",
        proposalId: "prop_budget",
        proposedDailyBudgetCents: 9000,
        proposedValue: "€90/day",
        rationale: "It sells",
        targetRef: "camp_1",
        workspaceId: workspace.id,
      });

      const path = `/${workspace.slug}/ads`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          path,
          AppRoute.Ads({ params: { workspace: workspace.slug } })
        );

        yield* play.click(HtmlLocator.role("tab", { name: /Approvals/u }));
        yield* play.click(button(/^Approve/u));
        yield* settle;
        yield* play.expect(Locator.text("Change approved")).toExist();
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));

      expect(
        yield* stack.readView(owner, workspace, "WorkspaceAds")
      ).toMatchObject({
        proposals: {
          prop_budget: { approvedBy: owner.userId, status: "verified" },
        },
      });
    }).pipe(Effect.scoped)
  );

  it.effect("tells a customer that the withdrawal went through", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");
      yield* stack.buyPlan(workspace);

      const path = `/${workspace.slug}/settings/billing`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          path,
          AppRoute.SettingsBilling({ params: { workspace: workspace.slug } })
        );

        yield* play.click(button("Withdraw from contract here"));
        yield* play.type(Locator.attr("id", "modal-withdraw-name"), "Sam Lee");
        yield* play.type(
          Locator.attr("id", "modal-withdraw-email"),
          owner.email
        );
        yield* play.click(button("Confirm withdrawal"));
        yield* settle;
        yield* play
          .expect(
            Locator.text("We emailed a receipt to owner@peal.example", {
              exact: false,
            })
          )
          .toExist();
        yield* play.expect(button("Withdraw from contract here")).toBeAbsent();
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));
    }).pipe(Effect.scoped)
  );

  it.effect(
    "shows recovery codes that sign in without the authenticator app",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");

        const path = "/account/settings/security";
        yield* Effect.gen(function* steps() {
          const { play, settle } = yield* stack.openApp(
            owner,
            path,
            AppRoute.AccountSettingsSecurity()
          );

          yield* play.type(
            Locator.attr("id", "account-mfa-password"),
            PASSWORD
          );
          yield* play.click(
            HtmlLocator.role("switch", { name: "Authenticator app" })
          );
          yield* settle;

          const setupKey = String(
            HtmlLocator.value(
              play.root.get(Locator.attr("id", "modal-totp-secret"))
            )
          );

          yield* play.type(
            Locator.attr("id", "modal-totp-verify-code"),
            totpCode(setupKey)
          );
          yield* play.click(button("Turn on"));
          yield* settle;

          const [code] = play.root
            .all(Locator.className("font-mono"))
            .map((node) => Locator.textOf(node));

          expect(
            yield* stack.signInWithRecoveryCode(owner, code ?? "")
          ).toEqual([false, true]);
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));
      }).pipe(Effect.scoped)
  );

  it.effect("signs webhooks with the new secret it shows", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");

      const path = `/${workspace.slug}/settings/webhooks`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          path,
          AppRoute.SettingsWebhooks({ params: { workspace: workspace.slug } })
        );

        yield* play.click(firstOf(button("Create webhook")));
        yield* play.type(Locator.attr("id", "modal-webhook-url"), WEBHOOK_URL);
        yield* play.click(
          button("Create webhook").pipe(
            Locator.inside(HtmlLocator.role("dialog"))
          )
        );
        yield* settle;
        yield* play.click(button("Done"));

        yield* play.click(button(/^Actions for/u));
        yield* play.click(
          HtmlLocator.role("menuitem", { name: "Rotate secret" })
        );
        yield* settle;

        const secret = String(
          HtmlLocator.value(
            play.root.get(Locator.attr("id", "modal-reveal-secret"))
          )
        );

        yield* play.click(button("Done"));
        yield* play.click(button(/^Actions for/u));
        yield* play.click(
          HtmlLocator.role("menuitem", { name: "Send test event" })
        );
        yield* settle;

        const [sent] = yield* stack.deliverWebhooks;

        const signature = yield* signStandardWebhook({
          body: sent?.body ?? "",
          eventId: sent?.headers["webhook-id"] ?? "",
          secret,
          timestampSeconds: Number(sent?.headers["webhook-timestamp"]),
        });

        expect(sent?.headers["webhook-signature"]).toBe(signature);
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));
    }).pipe(Effect.scoped)
  );

  it.effect(
    "follows the owner's choice on X statistics and paused accounts",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        yield* stack.buyPlan(workspace);
        const xAccount = yield* stack.connect(owner, workspace, "x");
        const paused = yield* stack.connect(owner, workspace, "bluesky");
        yield* stack.pauseAccount(workspace, paused);

        const connections = stack.readView(
          owner,
          workspace,
          "WorkspaceConnections"
        );

        const xMenu = button("Actions for x acme");

        const path = `/${workspace.slug}/settings/connections`;
        yield* Effect.gen(function* steps() {
          const { play, settle } = yield* stack.openApp(
            owner,
            path,
            AppRoute.SettingsConnections({
              params: { workspace: workspace.slug },
            })
          );

          yield* play.click(button("Resume bluesky acme"));
          yield* settle;
          yield* play.click(xMenu);
          yield* play.click(menuItem("Collect X stats"));
          yield* settle;
          expect(yield* connections).toMatchObject({
            connections: {
              [paused]: { paused: false },
              [xAccount]: { xAnalyticsOptIn: true },
            },
          });

          yield* play.click(xMenu);
          yield* play.click(menuItem("Stop collecting X stats"));
          yield* settle;
          expect(yield* connections).toMatchObject({
            connections: { [xAccount]: { xAnalyticsOptIn: false } },
          });
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));
      }).pipe(Effect.scoped)
  );

  it.effect("connects a Bluesky account with an app password", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");

      const path = `/${workspace.slug}/settings/connections`;
      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          path,
          AppRoute.SettingsConnections({
            params: { workspace: workspace.slug },
          })
        );

        yield* play.click(firstOf(button("Add connection")));
        yield* play.type(
          Locator.attr("id", "modal-bsky-handle"),
          "acme.example"
        );
        yield* play.type(Locator.attr("id", "modal-bsky-password"), "app-pass");
        yield* play.click(button("Connect Bluesky"));
        yield* settle;
        yield* play.expect(Locator.text("@acme.example connected")).toExist();
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));

      const { connections } = yield* stack.readView(
        owner,
        workspace,
        "WorkspaceConnections"
      );

      expect(Object.values(connections ?? {})).toMatchObject([
        { handle: "@acme.example", platform: "bluesky", status: "active" },
      ]);
    }).pipe(Effect.scoped)
  );

  it.effect("asks which Facebook Page to connect, and connects that one", () =>
    Effect.gen(function* flow() {
      const stack = yield* makeFullStack;
      const owner = yield* stack.signUp("owner");
      const workspace = yield* stack.createWorkspace(owner, "acme");
      const path = yield* stack.returnFromFacebook(owner, workspace);
      expect(path).toBe("/oauth/choose");

      yield* Effect.gen(function* steps() {
        const { play, settle } = yield* stack.openApp(
          owner,
          path,
          AppRoute.ChooseAccount()
        );

        yield* play.click(button("Connect: Acme Lyon @acmelyon"));
        yield* settle;
      }).pipe(Effect.provide(appLayer(path, owner, workspace)));

      const { connections } = yield* stack.readView(
        owner,
        workspace,
        "WorkspaceConnections"
      );

      expect(Object.values(connections ?? {})).toMatchObject([
        { displayName: "Acme Lyon", platform: "facebook", status: "active" },
      ]);
    }).pipe(Effect.scoped)
  );

  // The app decodes these answers with schemas of its own, and the server writes them by hand.
  it.effect(
    "understands the server's answers to settings, billing and share links",
    () =>
      Effect.gen(function* flow() {
        const stack = yield* makeFullStack;
        const owner = yield* stack.signUp("owner");
        const workspace = yield* stack.createWorkspace(owner, "acme");
        const account = yield* stack.connect(owner, workspace, "bluesky");
        yield* stack.command(owner, "CreatePost", {
          idempotencyKey: crypto.randomUUID(),
          parts: [{ mediaIds: [], text: "For the client" }],
          postId: "pst_shared",
          targets: [
            {
              platform: "bluesky",
              socialAccountId: account,
              targetId: "tgt_shared",
            },
          ],
          title: "For the client",
          workspaceId: workspace.id,
        });

        const path = `/${workspace.slug}`;
        yield* Effect.gen(function* steps() {
          yield* stack.openApp(
            owner,
            path,
            AppRoute.WorkspaceIndex({ params: { workspace: workspace.slug } })
          );

          const { app, clientSecret } = yield* answer(
            registerOAuthAppRemote(workspace.id, {
              name: "Partner",
              redirectUri: "https://partner.example/callback",
              scopes: ["workspace:read"],
            })
          );

          expect(clientSecret).toBeTypeOf("string");

          yield* answer(
            saveSamlConfigRemote(workspace.id, {
              domain: "acme.example",
              enabled: false,
              entryPoint: "https://idp.acme.example/sso",
              issuer: "https://idp.acme.example",
              metadataUrl: "",
            })
          );
          const domain = yield* answer(verifySamlDomainRemote(workspace.id));
          expect(domain.verified).toBe(false);

          const state = yield* Effect.promise(
            async () => await fetchEnterpriseState(workspace.id)
          );

          expect(state?.saml.entryPoint).toBe("https://idp.acme.example/sso");
          expect(state?.oauthApps.map(({ id }) => id)).toEqual([app.id]);

          const xApp = {
            clientId: "client_synthetic",
            clientSecret: "secret_synthetic",
          };

          yield* answer(saveByoXAppRemote(workspace.id, xApp));

          const savedXApp = yield* Effect.promise(
            async () => await getByoXAppRemote(workspace.id)
          );

          expect(savedXApp).toMatchObject({
            clientId: xApp.clientId,
            configured: true,
          });

          const { url: checkoutUrl } = yield* answer(
            startBillingCheckoutRemote(workspace.id, { tier: "pro" })
          );

          expect(checkoutUrl).toBe("https://stripe.example/pay");

          yield* stack.verifyDomain(workspace);
          yield* stack.buyPlan(workspace);

          const { scim, token } = yield* answer(
            rotateScimTokenRemote(workspace.id)
          );

          expect(scim.enabled).toBe(true);
          expect(token).toMatch(/^peal_scim_/u);

          const directory = yield* answer(
            toggleScimRemote(workspace.id, false)
          );

          expect(directory.scim.enabled).toBe(false);

          const portal = yield* answer(openBillingPortalRemote(workspace.id));
          expect(portal.url).toBe("https://stripe.example/pay");

          // The refund is done by the time this answers, so the app must not read it as a failure.
          const withdrawal = yield* answer(
            withdrawBillingContractRemote(workspace.id, {
              consumerEmail: owner.email,
              consumerName: "Sam Lee",
            })
          );

          expect(withdrawal.subscriptionId).toBe("sub_fullstack");

          const connectLink = yield* answer(
            createConnectLinkRemote(workspace.id, {
              allowedAdNetworks: [],
              allowedPlatforms: ["bluesky"],
              label: "Client accounts",
            })
          );

          expect(
            yield* answer(fetchPublicConnectLinkRemote(connectLink.token))
          ).toMatchObject({
            allowedPlatforms: ["bluesky"],
            label: "Client accounts",
          });

          const batch = yield* answer(
            createReviewBatchRemote(workspace.id, {
              postIds: ["pst_shared"],
              title: "Client review",
            })
          );

          const shared = yield* answer(
            fetchPublicReviewBatchRemote(batch.token)
          );

          const [post] = shared.posts;
          expect(post?.previewText).toBe("For the client");
          yield* answer(
            submitPublicReviewDecisionRemote(batch.token, {
              contentDigest: post?.contentDigest ?? "",
              decision: "approved",
              postId: "pst_shared",
              reviewerName: "Client",
            })
          );
        }).pipe(Effect.provide(appLayer(path, owner, workspace)));
      }).pipe(Effect.scoped)
  );
});
