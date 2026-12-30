import { createHash } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, PealApi } from "@peal/domain";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { AuthService } from "../src/auth/AuthService.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import { syncIdleAdAccount } from "./support/adBudget.ts";
import { inAWeek, linkDigestIn, startMemoryServer } from "./support/memory-server.ts";

const founder = "usr_founder";
/** The id Peal gives the workspace this founder creates with the commandId `create_ws`. */
const workspaceId = `ws_${createHash("sha256").update(`CreateWorkspace:${founder}:create_ws`).digest("hex").slice(0, 32)}`;
const partner = "usr_partner";
const editor = "usr_editor";

const linkExpiry = inAWeek();

const createWorkspaceInput = (ownerId: string) => ({
  name: "Replay",
  ownerId,
  slug: "replay",
  timeZone: "UTC",
});

const issueKeyInput = (apiKeyId: string) => ({
  apiKeyId,
  digest: `digest_${apiKeyId}`,
  label: "Replay key",
  prefix: "peal_sk_re",
  scopes: ["workspace:read"],
  workspaceId,
});

const postInput = {
  idempotencyKey: "idem_post_1",
  parts: [{ mediaIds: [], text: "Copy" }],
  postId: "post_1",
  targets: [{ platform: "linkedin", socialAccountId: "sa_1", targetId: "tgt_1" }],
  workspaceId,
};

const founderApproval = {
  comment: null,
  decision: "approved",
  postId: "post_1",
  reviewerName: "Founder",
  revision: 0,
  tokenDigest: null,
};

/** A workspace whose founder is its owner, with a second owner and an editor who joined it. */
const startWithTeam = (options?: Parameters<typeof startMemoryServer>[0]) =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer(options);
    yield* server.signIn("founder_person", founder);
    yield* server.signIn("founder", founder, { id: workspaceId, role: "owner" });
    const created = yield* server.send(
      "founder_person",
      "CreateWorkspace",
      createWorkspaceInput(founder),
      "create_ws",
    );
    expect(created.status).toBe(200);
    expect(created.text).toContain(workspaceId);

    for (const [userId, role] of [
      [partner, "owner"],
      [editor, "editor"],
    ] as const) {
      const email = `${userId}@peal.example`;
      const invitation = { invitationId: `inv_${userId}`, workspaceId };
      const invited = yield* server.send("founder", "InviteMember", { ...invitation, email, role });
      expect(invited.status).toBe(200);
      yield* server.signIn(`${userId}_person`, userId);
      const accepted = yield* server.send(`${userId}_person`, "AcceptInvitation", {
        ...invitation,
        email,
        userId,
      });
      expect(accepted.status).toBe(200);
      yield* server.signIn(userId, userId, { id: workspaceId, role });
    }

    return {
      ...server,
      expectRole: (userId: string, role: WorkspaceRole | null) =>
        server.store.getMembership(workspaceId, userId).pipe(
          Effect.map((member) => {
            expect(member?.role ?? null).toBe(role);
          }),
        ),
    };
  });

describe("resending a command id", () => {
  it.live("an id the server made up cannot be borrowed for another command", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      // Sent without a commandId, so the library named it. The list of members notes the last one.
      const invited = yield* server.send("founder", "InviteMember", {
        email: "last@peal.example",
        invitationId: "inv_last",
        role: "editor",
        workspaceId,
      });
      expect(invited.status).toBe(200);
      yield* server.runtime.control.drain;
      const members = yield* (
        server.internals.views.get("WorkspaceMembers")?.read(workspaceId) ??
          Effect.die("the server hosts no list of members")
      );
      expect(JSON.stringify(members.state)).toContain("inv_last");
      const madeUp = members.emitted?.[`Workspace/${workspaceId}`]?.commandId;
      if (madeUp === undefined) {
        return yield* Effect.die("the invitation has no command id");
      }

      const takeover = yield* server.send(
        editor,
        "CreateWorkspace",
        { ...createWorkspaceInput(editor), workspaceId },
        madeUp,
      );
      // The server's own calls can name the workspace, and must not get the receipt either.
      const inProcess = yield* server
        .createWorkspace(
          `${editor}_person`,
          { id: workspaceId, name: "Replay", ownerId: editor },
          madeUp,
        )
        .pipe(Effect.exit);
      const promotion = yield* server.send(
        editor,
        "ChangeMemberRole",
        { role: "owner", userId: editor, workspaceId },
        madeUp,
      );

      expect(takeover.text).not.toContain(workspaceId);
      expect(inProcess._tag).toBe("Failure");
      expect(promotion.status).not.toBe(200);
      yield* server.expectRole(editor, "editor");
    }).pipe(Effect.scoped),
  );

  it.live("a read-only API key gets nothing from a person's id", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      yield* server.auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_reader"),
        revoked: false,
        role: "owner",
        scopes: ["workspace:read"],
        secret: "reader_key",
        userId: UserId.make(founder),
        workspaceId: WorkspaceId.make(workspaceId),
      });
      const promote = { role: "approver", userId: editor, workspaceId };
      expect((yield* server.send("founder", "ChangeMemberRole", promote, "promote")).status).toBe(
        200,
      );

      const resent = yield* server.send("reader_key", "ChangeMemberRole", promote, "promote");

      expect(resent.status).toBe(403);
      expect(resent.text).not.toContain('"version"');
    }).pipe(Effect.scoped),
  );

  it.live("a removed founder does not get back in", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const removed = yield* server.send(partner, "RemoveMember", {
        userId: founder,
        workspaceId,
      });
      expect(removed.status).toBe(200);
      yield* server.expectRole(founder, null);

      const resent = yield* server.send(
        "founder_person",
        "CreateWorkspace",
        createWorkspaceInput(founder),
        "create_ws",
      );

      expect(resent.status).toBe(403);
      expect(resent.text).not.toContain('"version"');
      yield* server.expectRole(founder, null);
    }).pipe(Effect.scoped),
  );

  it.live("a demoted owner can no longer resend what they sent as an owner", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const promote = { role: "owner", userId: editor, workspaceId };
      expect((yield* server.send("founder", "ChangeMemberRole", promote, "promote")).status).toBe(
        200,
      );
      expect(
        (yield* server.send("founder", "IssueApiKey", issueKeyInput("key_1"), "issue")).status,
      ).toBe(200);
      for (const [userId, role] of [
        [founder, "editor"],
        [editor, "editor"],
      ] as const) {
        const demoted = yield* server.send(partner, "ChangeMemberRole", {
          role,
          userId,
          workspaceId,
        });
        expect(demoted.status).toBe(200);
      }
      yield* server.signIn("founder", founder, { id: workspaceId, role: "editor" });

      const promoted = yield* server.send("founder", "ChangeMemberRole", promote, "promote");
      const issued = yield* server.send("founder", "IssueApiKey", issueKeyInput("key_1"), "issue");

      expect(promoted.status).toBe(403);
      expect(issued.status).toBe(403);
      yield* server.expectRole(editor, "editor");
      yield* server.expectRole(founder, "editor");
    }).pipe(Effect.scoped),
  );

  it.live("an owner's old role change does not replace a newer one", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const promote = { role: "owner", userId: editor, workspaceId };
      const first = yield* server.send("founder", "ChangeMemberRole", promote, "promote");
      expect(first.status).toBe(200);
      yield* server.send("founder", "ChangeMemberRole", { ...promote, role: "approver" });

      const resent = yield* server.send("founder", "ChangeMemberRole", promote, "promote");

      expect(resent).toEqual(first);
      yield* server.expectRole(editor, "approver");
    }).pipe(Effect.scoped),
  );

  const isLinkRevoked = (store: OperationalStore["Service"], created: string) =>
    linkDigestIn(created).pipe(
      Effect.flatMap(store.findVisitorTokenByHash),
      Effect.map((token) => token?.revoked === true),
    );

  const revocations: ReadonlyArray<{
    readonly create: readonly [command: string, input: Schema.JsonObject];
    readonly name: string;
    readonly revoke: readonly [command: string, input: Schema.JsonObject];
    readonly revoked: (
      store: OperationalStore["Service"],
      created: string,
    ) => Effect.Effect<boolean, unknown>;
  }> = [
    {
      create: ["IssueApiKey", issueKeyInput("key_rev")],
      name: "an API key",
      revoke: ["RevokeApiKey", { apiKeyId: "key_rev", workspaceId }],
      revoked: (store) =>
        store.findApiKeyByHash("digest_key_rev").pipe(Effect.map((key) => key?.revoked === true)),
    },
    {
      create: [
        "RegisterWebhookEndpoint",
        {
          endpointId: "wh_rev",
          events: ["post.published"],
          secret: "whsec_synthetic_0123456789",
          url: "https://hooks.example/peal",
          workspaceId,
        },
      ],
      name: "a webhook",
      revoke: ["RevokeWebhookEndpoint", { endpointId: "wh_rev", workspaceId }],
      revoked: (store) =>
        store
          .listActiveWebhookEndpoints(workspaceId)
          .pipe(Effect.map((active) => active.length === 0)),
    },
    {
      create: [
        "CreateReviewBatch",
        {
          expiresAt: linkExpiry,
          postIds: ["post_1"],
          reviewBatchId: "rvb_rev",
          title: "Review",
          workspaceId,
        },
      ],
      name: "a review link",
      revoke: ["RevokeReviewBatch", { reviewBatchId: "rvb_rev", workspaceId }],
      revoked: isLinkRevoked,
    },
    {
      create: [
        "CreateConnectLink",
        {
          allowedAdNetworks: [],
          allowedPlatforms: ["linkedin"],
          connectLinkId: "clk_rev",
          expiresAt: linkExpiry,
          label: "Client",
          maxUses: 1,
          workspaceId,
        },
      ],
      name: "a connect link",
      revoke: ["RevokeConnectLink", { connectLinkId: "clk_rev", workspaceId }],
      revoked: isLinkRevoked,
    },
  ];

  for (const { create, name, revoke, revoked } of revocations) {
    const expectRevoked = (
      store: OperationalStore["Service"],
      created: string,
      expected: boolean,
    ) =>
      revoked(store, created).pipe(
        Effect.map((actual) => {
          expect(actual).toBe(expected);
        }),
      );

    it.live(`${name} stays revoked`, () =>
      Effect.gen(function* () {
        const server = yield* startWithTeam();
        const first = yield* server.send("founder", ...create, "create");
        expect(first.status).toBe(200);
        yield* expectRevoked(server.store, first.text, false);
        expect((yield* server.send("founder", ...revoke)).status).toBe(200);
        yield* expectRevoked(server.store, first.text, true);

        const resent = yield* server.send("founder", ...create, "create");

        expect(resent).toEqual(first);
        yield* expectRevoked(server.store, first.text, true);
      }).pipe(Effect.scoped),
    );
  }

  it.live("the link of a finished review stays closed once it is revoked", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const batch = { reviewBatchId: "rvb_done", workspaceId };
      const create = server.send(
        "founder",
        "CreateReviewBatch",
        {
          ...batch,
          expiresAt: linkExpiry,
          postIds: ["post_1"],
          title: "Review",
        },
        "create",
      );
      const created = yield* create;
      expect((yield* server.send("founder", "CreatePost", postInput)).status).toBe(200);
      const decided = yield* server.send("founder", "RecordReviewDecision", {
        ...founderApproval,
        reviewBatchId: "rvb_done",
      });
      expect(decided.status).toBe(200);
      expect((yield* server.send("founder", "RevokeReviewBatch", batch)).status).toBe(200);
      yield* create;

      const linkDigest = yield* linkDigestIn(created.text);
      const link = yield* server.store.findVisitorTokenByHash(linkDigest);
      expect(link?.revoked).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live("a review decision sent again answers only the reviewer who sent it", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      yield* server.send("founder", "CreatePost", postInput);
      const created = yield* server.send("founder", "CreateReviewBatch", {
        expiresAt: linkExpiry,
        postIds: ["post_1", "post_2"],
        reviewBatchId: "rvb_retry",
        title: "Review",
        workspaceId,
      });
      const linkDigest = yield* linkDigestIn(created.text);
      const approval = { ...founderApproval, reviewBatchId: "rvb_retry" };
      const decide = (token: string, input: Schema.JsonObject = approval) =>
        server.send(token, "RecordReviewDecision", input, "decide");

      const first = yield* decide("founder");
      expect(first.status).toBe(200);
      const resent = yield* decide("founder");
      expect(resent).toEqual(first);
      // The same id with another answer is another decision, never the first one's receipt.
      const changed = yield* decide("founder", { ...approval, decision: "changesRequested" });
      expect(changed.status).toBe(200);
      expect(changed.text).not.toBe(first.text);

      // Editors can't review, not even by sending an id and a digest they learned.
      const byEditor = yield* decide(editor, { ...approval, tokenDigest: linkDigest });
      expect(byEditor.status).toBe(403);

      yield* server.signIn("founder", founder, { id: workspaceId, role: "editor" });
      const demoted = yield* decide("founder");
      expect(demoted.status).toBe(403);
      expect(demoted.text).not.toContain('"version"');
    }).pipe(Effect.scoped),
  );

  it.live("a member removed outside the domain is not added back", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      yield* server.store.deleteMembership(workspaceId, founder);

      yield* server.send(
        "founder_person",
        "CreateWorkspace",
        createWorkspaceInput(founder),
        "create_ws",
      );

      yield* server.expectRole(founder, null);
    }).pipe(Effect.scoped),
  );

  it.live("a key revoked outside the domain stays revoked", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      yield* server.send("founder", "IssueApiKey", issueKeyInput("key_out"), "issue");
      yield* server.store.revokeApiKey(workspaceId, "key_out");

      yield* server.send("founder", "IssueApiKey", issueKeyInput("key_out"), "issue");

      const key = yield* server.store.findApiKeyByHash("digest_key_out");
      expect(key?.revoked).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live("a retry finishes a sync that failed, and only once", () =>
    Effect.gen(function* () {
      let failing = true;
      let saves = 0;
      const storeLayer = Layer.effect(
        OperationalStore,
        Effect.map(OperationalStore, (inner) => ({
          ...inner,
          saveApiKey: (record: Parameters<typeof inner.saveApiKey>[0]) =>
            Effect.suspend(() => {
              saves += 1;

              return failing
                ? Effect.fail(new OperationalStoreError({ reason: "relation is locked" }))
                : inner.saveApiKey(record);
            }),
        })),
      ).pipe(Layer.provide(OperationalStoreMemory));
      const server = yield* startWithTeam({ storeLayer });
      const issue = server.send("founder", "IssueApiKey", issueKeyInput("key_heal"), "issue");

      const failed = yield* issue;
      expect(failed.status).toBe(500);
      expect(failed.text).not.toContain("relation is locked");
      const missing = yield* server.store.findApiKeyByHash("digest_key_heal");
      expect(missing).toBeNull();

      failing = false;
      saves = 0;
      expect((yield* issue).status).toBe(200);
      expect((yield* issue).status).toBe(200);

      const healed = yield* server.store.findApiKeyByHash("digest_key_heal");
      expect(healed).not.toBeNull();
      expect(saves).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.live("a payload cannot change what a no-op command leaves behind", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const media = { mediaId: "med_1", workspaceId };
      const ready = { ...media, durationMs: null, height: null, sha256: "abc", width: null };
      yield* server.send("founder", "ReserveMediaUpload", {
        ...media,
        byteSize: 100,
        contentType: "image/png",
        fileName: "a.png",
        storageKey: `workspaces/${workspaceId}/media/med_1/a.png`,
      });
      yield* server.send("founder", "MarkMediaReady", { ...ready, byteSize: 120 });

      expect(
        (yield* server.send("founder", "MarkMediaReady", { ...ready, byteSize: 9 })).status,
      ).toBe(200);

      const asset = yield* server.store.getMediaAsset(workspaceId, "med_1");
      expect(asset?.byteSize).toBe(100);
    }).pipe(Effect.scoped),
  );
});

describe("the documented retry contract", () => {
  const rename = (name: string) => ({ name, timeZone: "UTC", workspaceId });

  it.live("applies the same id and input once, and refuses another input", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const first = yield* server.send("founder", "RenameWorkspace", rename("Once"), "rename");
      const again = yield* server.send("founder", "RenameWorkspace", rename("Once"), "rename");
      const other = yield* server.send("founder", "RenameWorkspace", rename("Twice"), "rename");

      expect(first.status).toBe(200);
      expect(again).toEqual(first);
      expect(other.status).not.toBe(200);
      expect(other.text).toContain("CommandIdReused");
      expect(other.text).toContain('"rename"');
    }).pipe(Effect.scoped),
  );

  it.live("keeps two callers who chose the same id apart", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const first = yield* server.send("founder", "RenameWorkspace", rename("Founder"), "same");
      const second = yield* server.send(partner, "RenameWorkspace", rename("Partner"), "same");

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.text).not.toBe(first.text);
    }).pipe(Effect.scoped),
  );

  it.live("holds for ad approvals and rollbacks, which several records decide", () =>
    Effect.gen(function* () {
      const server = yield* startWithTeam();
      const account = { adAccountId: "ad_1", workspaceId };
      yield* server.peal.ConnectAdAccount(
        new ConnectAdAccount({
          adAccountId: AdAccountId.make(account.adAccountId),
          currency: "USD",
          defaultAttributionWindow: "7d_click",
          displayName: "Ads",
          externalAccountId: "act_1",
          network: "meta",
          vaultRef: "vault_1",
          workspaceId: WorkspaceId.make(workspaceId),
        }),
        { headers: yield* server.auth.internalSystemHeaders("command-replay-test") },
      );
      const steps: ReadonlyArray<readonly [string, Schema.JsonObject]> = [
        [
          "ConfigureAdAccountWrites",
          {
            ...account,
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 1_000_000,
          },
        ],
        ...["prop_1", "prop_2"].map(
          (proposalId) =>
            [
              "ProposeAdChange",
              {
                ...account,
                campaignId: null,
                currentValue: "10000",
                estimatedDailySpendDeltaCents: -1_000,
                field: "daily_budget",
                kind: "updateBudget",
                linkedPostId: null,
                network: "meta",
                proposalId,
                proposedDailyBudgetCents: 9_000,
                proposedValue: "9000",
                rationale: "Synthetic",
                targetRef: `adset_${proposalId}`,
              },
            ] as const,
        ),
      ];
      for (const [command, input] of steps) {
        expect((yield* server.send("founder", command, input)).status).toBe(200);
      }
      yield* syncIdleAdAccount(
        WorkspaceId.make(workspaceId),
        AdAccountId.make(account.adAccountId),
      ).pipe(
        Effect.provideService(AuthService, server.auth),
        Effect.provideService(PealApi.Client, server.peal),
      );
      yield* server.runtime.control.drain;
      const approve = (token: string, proposalId: string) =>
        server.send(
          token,
          "ApproveAdChange",
          { ...account, expectedDailyBudgetCents: 9_000, proposalId },
          "approve",
        );

      const first = yield* approve("founder", "prop_1");
      const again = yield* approve("founder", "prop_1");
      const byEditor = yield* approve(editor, "prop_1");
      const next = yield* approve("founder", "prop_2");

      expect(first.status).toBe(200);
      expect(again).toEqual(first);
      expect(byEditor.status).toBe(403);
      expect(next.status).toBe(200);
      expect(next.text).not.toBe(first.text);

      yield* server.runtime.control.drain;
      const rollBack = (token: string, proposalId: string) =>
        server.send(token, "RollbackAdChange", { ...account, proposalId }, "roll_back");
      const undone = yield* rollBack("founder", "prop_1");
      const undoneAgain = yield* rollBack("founder", "prop_1");
      const undoneByEditor = yield* rollBack(editor, "prop_1");
      const nextUndone = yield* rollBack("founder", "prop_2");

      expect(undone.status).toBe(200);
      expect(undoneAgain).toEqual(undone);
      expect(undoneByEditor.status).toBe(403);
      expect(nextUndone.status).toBe(200);
      expect(nextUndone.text).not.toBe(undone.text);
    }).pipe(Effect.scoped),
  );
});
