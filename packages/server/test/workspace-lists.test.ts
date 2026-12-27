import { describe, expect, it } from "@effect/vitest";
import {
  cleanedUpAdAccountName,
  ConnectAdAccount,
  CreateConnectLink,
  CreatePost,
  CreateReviewBatch,
  CurrentActor,
  humanMember,
  InviteMember,
  IssueApiKey,
  maxAdAccounts,
  maxApiKeys,
  maxOpenAdProposals,
  maxOpenAdProposalsLength,
  maxOpenConnectLinks,
  maxOpenInvitations,
  maxOpenReviewBatches,
  maxWebhookEndpoints,
  ProposeAdChange,
  RegisterWebhookEndpoint,
} from "@peal/domain";
import type { Actor } from "@peal/domain";
import {
  AdAccountId,
  AdChangeProposalId,
  ApiKeyId,
  ConnectLinkId,
  PostId,
  ReviewBatchId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { requireRoomInList } from "../src/runtime/WorkspaceLists.ts";

const workspaceId = WorkspaceId.make("ws_lists");
const userId = UserId.make("usr_lists");
const NOW = Date.UTC(2026, 11, 24);
const later = "2026-12-28T00:00:00.000Z";
const earlier = "2026-12-23T00:00:00.000Z";
const expiresAt = DateTime.makeUnsafe(later);

const owner = humanMember(workspaceId, userId, "owner");
const approver = humanMember(workspaceId, userId, "approver");

const proposal = (text: string) =>
  new ProposeAdChange({
    adAccountId: AdAccountId.make("ad_1"),
    campaignId: null,
    currentValue: "",
    estimatedDailySpendDeltaCents: 0,
    field: "status",
    kind: "pauseCampaign",
    linkedPostId: null,
    network: "meta",
    proposalId: AdChangeProposalId.make("entry_new"),
    proposedDailyBudgetCents: 0,
    proposedValue: "paused",
    rationale: text,
    targetRef: "cmp_1",
    workspaceId,
  });

type Command = Parameters<typeof requireRoomInList>[1];

interface Case {
  readonly command: Command;
  readonly list: string;
  readonly max: number;
  readonly open: Schema.Json;
  /** An entry that is there, and doesn't count any more. */
  readonly over?: Schema.Json;
}

const cases: readonly Case[] = [
  {
    command: new ConnectAdAccount({
      adAccountId: AdAccountId.make("entry_new"),
      defaultAttributionWindow: "7d_click",
      displayName: "Synthetic",
      externalAccountId: "act_1",
      network: "meta",
      vaultRef: "vault",
      workspaceId,
    }),
    list: "accounts",
    max: maxAdAccounts,
    // Disconnected a moment ago: it counts until the hourly cleanup.
    open: { currentMonthSpendCents: 0, displayName: "Synthetic", status: "disconnected" },
    over: {
      currentMonthSpendCents: 0,
      displayName: cleanedUpAdAccountName,
      status: "disconnected",
    },
  },
  {
    command: new CreateConnectLink({
      allowedAdNetworks: [],
      allowedPlatforms: ["x"],
      connectLinkId: ConnectLinkId.make("entry_new"),
      expiresAt,
      label: "Client",
      maxUses: 1,
      workspaceId,
    }),
    list: "connectLinks",
    max: maxOpenConnectLinks,
    open: { expiresAt: later, label: "Client", maxUses: 2, uses: 1 },
    over: { expiresAt: later, label: "Client", maxUses: 1, uses: 1 },
  },
  {
    command: new CreateReviewBatch({
      expiresAt,
      postIds: [PostId.make("post_1")],
      reviewBatchId: ReviewBatchId.make("entry_new"),
      title: "December",
      workspaceId,
    }),
    list: "batches",
    max: maxOpenReviewBatches,
    open: { decidedCount: 0, expiresAt: later, postCount: 1, status: "open", title: "December" },
    over: { decidedCount: 0, expiresAt: earlier, postCount: 1, status: "open", title: "December" },
  },
  {
    command: new InviteMember({
      email: "new@lists.example",
      invitationId: Schema.decodeSync(InviteMember.fields.invitationId)("entry_new"),
      role: "editor",
      workspaceId,
    }),
    list: "invitations",
    max: maxOpenInvitations,
    open: { email: "a@lists.example", invitedAt: earlier, role: "editor" },
    over: { email: "a@lists.example", invitedAt: "2026-12-01T00:00:00.000Z", role: "editor" },
  },
  {
    command: new IssueApiKey({
      apiKeyId: ApiKeyId.make("entry_new"),
      digest: Redacted.make("0".repeat(64)),
      label: "CI",
      prefix: "peal_test",
      scopes: ["workspace:read"],
      workspaceId,
    }),
    list: "apiKeys",
    max: maxApiKeys,
    open: { label: "CI", prefix: "peal_test", scopes: ["workspace:read"] },
  },
  {
    command: proposal("Short"),
    list: "proposals",
    max: maxOpenAdProposals,
    open: { rationale: "Short", status: "approved" },
    over: { rationale: "Short", status: "verified" },
  },
  {
    command: new RegisterWebhookEndpoint({
      endpointId: WebhookEndpointId.make("entry_new"),
      events: ["post.published"],
      secret: Redacted.make("whsec_synthetic_lists_0123456789"),
      url: "https://hooks.lists.example/peal",
      workspaceId,
    }),
    list: "endpoints",
    max: maxWebhookEndpoints,
    open: { createdAt: earlier, events: ["post.published"], url: "https://hooks.lists.example/a" },
  },
];

const entries = (count: number, entry: Schema.Json, prefix = "entry") =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`${prefix}_${String(index)}`, entry] as const),
  );

/** Whether `command` is refused when its view stores `state`. */
const refusalOf = (command: Command, state: Schema.Json, actor: Actor = owner) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const result = yield* requireRoomInList(
      () => Effect.succeed({ checkpoints: {}, generation: 0, seq: 0, state, version: 1 }),
      command,
    ).pipe(Effect.provideService(CurrentActor, actor), Effect.result);

    return Result.isFailure(result) ? result.failure.reason : null;
  });

describe("room for one more in a list of the workspace", () => {
  for (const { command, list, max, open, over } of cases) {
    it.effect(`${list}: refuses one past the limit, and counts only open ones`, () =>
      Effect.gen(function* () {
        const full = entries(max, open);
        const almost = {
          ...entries(max - 1, open),
          ...(over === undefined ? {} : entries(max, over, "over")),
        };

        const answers = {
          almost: yield* refusalOf(command, { [list]: almost }),
          empty: yield* refusalOf(command, null),
          full: (yield* refusalOf(command, { [list]: full })) !== null,
          // Someone who may not add to it isn't told: the command itself refuses them.
          outsider: yield* refusalOf(command, { [list]: full }, approver),
          // Sent again, it is there already.
          sentAgain: yield* refusalOf(command, { [list]: { ...full, entry_new: open } }),
        };

        expect(answers).toEqual({
          almost: null,
          empty: null,
          full: true,
          outsider: null,
          sentAgain: null,
        });
      }),
    );
  }

  it.effect("ad changes: refuses one that is too long for what the open ones leave", () =>
    Effect.gen(function* () {
      const long = { rationale: "x".repeat(maxOpenAdProposalsLength - 2000), status: "approved" };

      const short = yield* refusalOf(proposal("Short"), { proposals: { a: long } });
      const tooLong = yield* refusalOf(proposal("x".repeat(3000)), { proposals: { a: long } });

      expect(short).toBeNull();
      expect(tooLong).toEqual(expect.any(String));
    }),
  );

  it.effect("leaves every other command alone", () =>
    Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      const post = new CreatePost({
        idempotencyKey: `idem_${String(nowMs)}`,
        parts: [{ mediaIds: [], text: "Hello" }],
        postId: PostId.make("post_1"),
        targets: [],
        workspaceId,
      });
      const readView = () => Effect.die("read a view");
      // Neither reads a list: the first is no such command, the second has no caller.
      yield* requireRoomInList(readView, post).pipe(Effect.provideService(CurrentActor, owner));
      yield* requireRoomInList(readView, proposal("Short"));
    }),
  );
});
