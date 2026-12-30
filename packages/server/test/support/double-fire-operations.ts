import {
  ConnectAdAccount,
  ConnectSocialAccount,
  RecordTargetOutcome,
  StartPostPublishing,
} from "@peal/domain";
import {
  AdAccountId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import { AuthService } from "../../src/auth/AuthService.ts";
import { PealBetterAuth, USER_CLEANUP_JOB_WORKSPACE_ID } from "../../src/auth/EnterpriseAuth.ts";
import { TokenVault } from "../../src/auth/TokenVault.ts";
import { signStripeWebhookPayload } from "../../src/billing/StripeWebhook.ts";
import { ServerConfig } from "../../src/config/ServerConfig.ts";
import type { ScheduledJobRecord } from "../../src/db/OperationalStore.ts";
import { PlatformStore } from "../../src/db/PlatformStore.ts";
import { signMetaSignedRequest } from "../../src/http/MetaDataDeletionRoutes.ts";
import { saveAccountChoice } from "../../src/http/oauth/accountChoice.ts";
import { runAccountBillingOnce } from "../../src/workers/AccountBillingWorker.ts";
import { runAccountLimitsOnce } from "../../src/workers/AccountLimitsWorker.ts";
import { runErasureOnce, runUserCleanupOnce } from "../../src/workers/ErasureWorker.ts";
import {
  liveVerificationJobId,
  publishJobId,
  scheduleMediaDeletion,
} from "../../src/workers/JobIds.ts";
import { runLiveVerificationOnce } from "../../src/workers/LiveVerificationWorker.ts";
import { runMediaDeletionOnce } from "../../src/workers/MediaDeletionWorker.ts";
import { runMetricsSyncAllWorkspacesOnce } from "../../src/workers/MetricsSyncWorker.ts";
import { runOverduePostsOnce } from "../../src/workers/OverduePostsWorker.ts";
import { runPostDispatchOnce } from "../../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../../src/workers/TokenHealthWorker.ts";
import { runWebhookDeliveryOnce } from "../../src/workers/WebhookDeliveryWorker.ts";
import {
  runWithdrawalEmailRetryOnce,
  scheduleWithdrawalEmailRetry,
} from "../../src/workers/WithdrawalEmailWorker.ts";
import type { PealWorkerName } from "../../src/workers/WorkerMetrics.ts";
import { runScheduledJobRetentionOnce } from "../../src/workers/WorkerSupervisor.ts";
import { syncIdleAdAccount } from "./adBudget.ts";
import type { DoubleFireServer, World } from "./double-fire-server.ts";
import {
  API_URL,
  RESEND_WEBHOOK_SECRET,
  STRIPE_WEBHOOK_SECRET,
  UNANSWERED_VALUE,
} from "./double-fire-server.ts";
import { inAWeek } from "./memory-server.ts";

export interface Answer {
  readonly body: string;
  readonly status: number;
}

/** Sends one operation once. Run twice at the same time, it is the double click. */
interface Fire {
  readonly send: Effect.Effect<Answer>;
}

export interface Operation {
  /** The commands, routes and workers this proves, as the source names them. */
  readonly covers: readonly string[];
  /** A request that is checked or answered, and leaves nothing behind. */
  readonly leavesNothing?: true;
  /** Both answers are right and say different things, such as which of the two was first. */
  readonly mayAnswerDifferently?: true;
  readonly name: string;
  /** Leaves a world where the operation can happen once, and answers how to send it. */
  readonly prepare: (server: DoubleFireServer, world: World) => Effect.Effect<Fire, unknown>;
}

type Json = Schema.Json;

const sendTo = (
  server: DoubleFireServer,
  request: {
    readonly body?: Json | string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly method?: string;
    readonly path: string;
    readonly token?: string;
  },
): Effect.Effect<Answer> =>
  Effect.promise(async () => {
    const { body, headers, method = "POST", path, token } = request;
    const response = await server.handler(
      new Request(`${API_URL}${path}`, {
        ...(body === undefined
          ? {}
          : { body: Predicate.isString(body) ? body : JSON.stringify(body) }),
        headers: {
          "content-type": "application/json",
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          ...headers,
        },
        method,
      }),
    );

    return { body: await response.text(), status: response.status };
  });

const orThrow = (label: string, sent: Effect.Effect<Answer>) =>
  Effect.filterOrElse(
    sent,
    ({ status }) => status < 400,
    ({ body, status }) => Effect.die(new Error(`${label} answered ${String(status)}: ${body}`)),
  );

const command = (
  server: DoubleFireServer,
  {
    commandId,
    input,
    name,
    token,
  }: {
    readonly commandId?: string | undefined;
    readonly input: Schema.JsonObject;
    readonly name: string;
    readonly token: string;
  },
) =>
  sendTo(server, {
    body: commandId === undefined ? { input } : { commandId, input },
    path: `/v1/${name}`,
    token,
  });

const field = (answer: Answer, name: string): string =>
  new RegExp(`"${name}":"([^"]+)"`, "u").exec(answer.body)?.[1] ?? "";

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("double-fire"),
);

// --- What an operation needs to exist first -------------------------------------------------

type Setup = (server: DoubleFireServer, world: World) => Effect.Effect<unknown, unknown>;

const run =
  (name: string, input: (world: World) => Schema.JsonObject): Setup =>
  (server, world) =>
    orThrow(
      `Setup ${name}`,
      command(server, {
        input: Object.assign({ workspaceId: world.workspaceId }, input(world)),
        name,
        token: world.owner,
      }),
    );

const accountOf = ({ tag }: World) => `soc_${tag}`;

const postOf = ({ tag }: World) => `post_${tag}`;

const adAccountOf = ({ tag }: World) => `ad_${tag}`;

const proposalOf = ({ tag }: World) => `prop_${tag}`;

const batchOf = ({ tag }: World) => `rvb_${tag}`;

const linkOf = ({ tag }: World) => `clk_${tag}`;

const mediaOf = ({ tag }: World) => `med_${tag}`;

const endpointOf = ({ tag }: World) => `wh_${tag}`;

const targetOf = ({ tag }: World) => `tgt_${tag}`;

const withWebhook = run("RegisterWebhookEndpoint", (world) => ({
  endpointId: endpointOf(world),
  events: [
    "post.scheduled",
    "post.published",
    "post.failed",
    "review.batch_created",
    "review.decision_recorded",
    "media.ready",
    "connection.connected",
    "connection.revoked",
    "social_account.connected",
    "social_account.disconnected",
    "ad_change.proposed",
    "ad_change.approved",
    "ad_change.rejected",
    "ad_change.verified",
    "ad_change.rolled_back",
  ],
  secret: `whsec_${btoa("double_fire_endpoint_secret_32by")}`,
  url: "https://hooks.example/peal",
}));

const connectSocialAccountInProcess = (
  server: DoubleFireServer,
  world: World,
  input: {
    readonly externalAccountId?: string;
    readonly platform: SocialPlatform;
    readonly socialAccountId?: string;
  },
) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const sysHeaders = yield* auth.internalSystemHeaders("double-fire-setup");
    const socialAccountId = input.socialAccountId ?? accountOf(world);
    yield* server.peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Synthetic",
        externalAccountId: input.externalAccountId ?? `ext_${world.tag}`,
        handle: "@synthetic",
        loginKind: null,
        platform: input.platform,
        socialAccountId: SocialAccountId.make(socialAccountId),
        tokenExpiresAt: null,
        vaultRef: `vault:${world.tag}`,
        workspaceId: WorkspaceId.make(world.workspaceId),
      }),
      { headers: sysHeaders },
    );
  }).pipe(Effect.provideContext(server.context));

const connectAdAccountInProcess: Setup = (server, world) =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const sysHeaders = yield* auth.internalSystemHeaders("double-fire-setup");
    yield* server.peal.ConnectAdAccount(
      new ConnectAdAccount({
        adAccountId: AdAccountId.make(adAccountOf(world)),
        currency: "USD",
        defaultAttributionWindow: "7d_click",
        displayName: "Ads",
        externalAccountId: `act_${world.tag}`,
        network: "meta",
        vaultRef: `vault_${world.tag}`,
        workspaceId: WorkspaceId.make(world.workspaceId),
      }),
      { headers: sysHeaders },
    );
  }).pipe(Effect.provideContext(server.context));

const withAccount =
  (platform: "linkedin" | "x" = "linkedin"): Setup =>
  (server, world) =>
    Effect.gen(function* () {
      yield* connectSocialAccountInProcess(server, world, { platform });
      const vault = yield* TokenVault;
      yield* vault.storeSocialCredential({
        accountRefId: accountOf(world),
        credentials: {
          accessToken: Redacted.make(`tok_${world.tag}`),
          externalAccountId: `ext_${world.tag}`,
          handle: "@synthetic",
        },
        expiresAtMs: null,
        platform,
        providerUserId: `meta_user_${world.tag}`,
        refreshToken: null,
        scopes: "",
        workspaceId: world.workspaceId,
        xAnalyticsOptIn: false,
      });
    }).pipe(Effect.provideContext(server.context));

const postInput = (world: World, text = "Copy") => ({
  parts: [{ mediaIds: [], text: `${text} ${world.tag}` }],
  postId: postOf(world),
  targets: [{ platform: "linkedin", socialAccountId: accountOf(world), targetId: targetOf(world) }],
});

const createPostInput = (world: World) => ({
  ...postInput(world),
  idempotencyKey: `idem_${world.tag}`,
});

const withPost = run("CreatePost", createPostInput);

const withFailedPost: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* withPost(server, world);
    yield* run("SchedulePost", () => ({
      postId: postOf(world),
      scheduledAt: "2099-01-01T00:00:00.000Z",
      timeZone: "UTC",
    }))(server, world);
    const options = { headers: yield* systemHeaders };
    const postId = PostId.make(postOf(world));
    const { workspaceId } = world;
    yield* server.peal.StartPostPublishing(
      new StartPostPublishing({ postId, workspaceId }),
      options,
    );
    yield* server.peal.RecordTargetOutcome(
      new RecordTargetOutcome({
        failureReason: "Synthetic failure",
        liveVerification: "verifiedPublic",
        permalink: null,
        platformPostId: null,
        postId,
        status: "failed",
        targetId: PostTargetId.make(targetOf(world)),
        workspaceId,
      }),
      options,
    );
  }).pipe(Effect.provideContext(server.context));

const reviewBatchInput = (world: World, postIds: readonly string[]) => ({
  expiresAt: inAWeek(),
  postIds: [...postIds],
  reviewBatchId: batchOf(world),
  title: "Review",
});

/** Two posts, so one answer leaves the batch open for the next. */
const withReviewBatch = run("CreateReviewBatch", (world) =>
  reviewBatchInput(world, [postOf(world), `${postOf(world)}_other`]),
);

const connectLinkInput = (world: World) => ({
  allowedAdNetworks: [],
  allowedPlatforms: ["linkedin", "x"],
  connectLinkId: linkOf(world),
  expiresAt: inAWeek(),
  label: "Client",
  maxUses: 5,
});

const objectKeyOf = (world: World) =>
  `workspaces/${world.workspaceId}/media/${mediaOf(world)}/a.png`;

const reserveInput = (world: World) => ({
  byteSize: 100,
  contentType: "image/png",
  fileName: "a.png",
  mediaId: mediaOf(world),
  storageKey: objectKeyOf(world),
});

const withMedia = run("ReserveMediaUpload", reserveInput);

const readyInput = (world: World) => ({
  byteSize: 100,
  durationMs: null,
  height: null,
  mediaId: mediaOf(world),
  sha256: "abc",
  width: null,
});

const withAdAccount: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* connectAdAccountInProcess(server, world);
    yield* run("ConfigureAdAccountWrites", () => ({
      adAccountId: adAccountOf(world),
      dailyBudgetCapCents: 20_000,
      enableWrites: true,
      monthlySpendCeilingCents: 1_000_000,
    }))(server, world);
    yield* syncIdleAdAccount(world.workspaceId, AdAccountId.make(adAccountOf(world))).pipe(
      Effect.provideContext(server.context),
    );
  });

const proposalInput = (world: World) => ({
  adAccountId: adAccountOf(world),
  campaignId: null,
  currentValue: "10000",
  estimatedDailySpendDeltaCents: -1000,
  field: "daily_budget",
  kind: "updateBudget",
  linkedPostId: null,
  network: "meta",
  proposalId: proposalOf(world),
  proposedDailyBudgetCents: 9000,
  proposedValue: "9000",
  rationale: "Synthetic",
  targetRef: `adset_${world.tag}`,
});

const approveInput = (world: World) => ({
  adAccountId: adAccountOf(world),
  expectedDailyBudgetCents: 9000,
  proposalId: proposalOf(world),
});

/** Waits until a read answers what the work behind an earlier step leaves. */
const waitUntil = (label: string, check: Effect.Effect<boolean>) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (yield* check) {
        return;
      }
      yield* Effect.sleep("50 millis");
    }

    return yield* Effect.die(new Error(`Never happened: ${label}`));
  });

const sheetSays = (server: DoubleFireServer, world: World, text: string) =>
  waitUntil(
    `change sheet with ${text}`,
    Effect.map(
      sendTo(server, {
        method: "GET",
        path: `/v1/ads/change-sheets/${proposalOf(world)}`,
        token: world.owner,
      }),
      ({ body }) => body.includes(text),
    ),
  );

const withProposal: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* withAdAccount(server, world);
    yield* run("ProposeAdChange", proposalInput)(server, world);
    yield* sheetSays(server, world, '"currentDailyBudgetMinorUnits":10000');
  });

const withVerifiedChange: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* withProposal(server, world);
    yield* run("ApproveAdChange", approveInput)(server, world);
    yield* sheetSays(server, world, '"status":"verified"');
  });

const withUnknownOutcome: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* withAdAccount(server, world);
    yield* run("ProposeAdChange", (proposer) => ({
      ...proposalInput(proposer),
      proposedValue: UNANSWERED_VALUE,
    }))(server, world);
    yield* sheetSays(server, world, '"currentDailyBudgetMinorUnits":10000');
    yield* run("ApproveAdChange", approveInput)(server, world);
    yield* sheetSays(server, world, '"status":"outcomeUnknown"');
  });

const subscriptionOf = ({ tag }: World) => `sub_${tag}`;

const customerOf = ({ tag }: World) => `cus_${tag}`;

/** A workspace that pays for Pro, in Stripe and in Peal. */
const withPlan: Setup = (server, world) =>
  Effect.gen(function* () {
    server.stripe.subscribe(subscriptionOf(world), {
      customer: customerOf(world),
      priceId: "price_pro",
    });
    yield* orThrow(
      "Setup subscription",
      stripeEvent(server, world, {
        id: `evt_setup_${world.tag}`,
        object: checkoutObject(world),
        type: "checkout.session.completed",
      }).pipe(Effect.flatMap(({ send }) => send)),
    );
  });

const checkoutObject = (world: World) => ({
  client_reference_id: world.workspaceId,
  customer: customerOf(world),
  customer_details: { email: world.email },
  id: `cs_paid_${world.tag}`,
  metadata: { planTier: "pro", workspaceId: world.workspaceId },
  object: "checkout.session",
  payment_status: "paid",
  subscription: subscriptionOf(world),
});

/** Signs an event the way Stripe does, and answers how to deliver those exact bytes. */
const stripeEvent = (
  server: DoubleFireServer,
  _world: World,
  event: { readonly id: string; readonly object: Schema.JsonObject; readonly type: string },
) =>
  Effect.gen(function* () {
    const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const rawBody = JSON.stringify({
      created: nowSec,
      data: { object: event.object },
      id: event.id,
      object: "event",
      type: event.type,
    });
    const signature = yield* signStripeWebhookPayload(rawBody, {
      secret: STRIPE_WEBHOOK_SECRET,
      timestampSeconds: nowSec,
    });

    return {
      send: sendTo(server, {
        body: rawBody,
        headers: { "stripe-signature": signature },
        path: "/webhooks/stripe",
      }),
    };
  });

// --- The operations ------------------------------------------------------------------------

const all =
  (...setups: readonly Setup[]): Setup =>
  (server, world) =>
    Effect.forEach(setups, (setup) => setup(server, world), { concurrency: 1, discard: true });

interface CommandCase {
  /** Two of these without a `commandId` are two wishes: a new workspace each, or a new sign-in. */
  readonly needsCommandId?: true;
  readonly token?: (world: World) => string;
}

const domainCommand = (
  name: string,
  input: (world: World) => Schema.JsonObject,
  setup: Setup = () => Effect.void,
  { needsCommandId, token = ({ owner }) => owner }: CommandCase = {},
): readonly Operation[] => {
  const operation = (label: string, commandId?: string): Operation => ({
    covers: [name],
    name: `${name}, ${label}`,
    prepare: (server, world) =>
      Effect.as(setup(server, world), {
        send: command(server, {
          commandId,
          input: Object.assign({ workspaceId: world.workspaceId }, input(world)),
          name,
          token: token(world),
        }),
      }),
  });
  const retried = operation("retried with its commandId", "same-id");

  return needsCommandId === true ? [retried] : [operation("clicked twice"), retried];
};

const invitationOf = ({ tag }: World) => `inv_${tag}`;

const guestIdOf = ({ tag }: World) => UserId.make(`guest_usr_${tag}`);

const guestEmail = ({ tag }: World) => `guest_${tag}@peal.example`;

const withInvitation = run("InviteMember", (world) => ({
  email: guestEmail(world),
  invitationId: invitationOf(world),
  role: "editor",
}));

const withGuest: Setup = (server, world) =>
  server.auth.registerSession({
    email: guestEmail(world),
    emailVerified: true,
    secondFactor: true,
    token: `guest_${world.tag}`,
    userId: guestIdOf(world),
  });

const withMember = all(withInvitation, withGuest, (server, world) =>
  orThrow(
    "Setup AcceptInvitation",
    command(server, {
      input: {
        email: guestEmail(world),
        invitationId: invitationOf(world),
        userId: guestIdOf(world),
        workspaceId: world.workspaceId,
      },
      name: "AcceptInvitation",
      token: `guest_${world.tag}`,
    }),
  ),
);

const issueKeyInput = ({ tag }: World) => ({
  apiKeyId: `issued_${tag}`,
  digest: `digest_${tag}`,
  label: "Issued",
  prefix: "peal_sk_is",
  scopes: ["workspace:read"],
});

const scheduleInput = (world: World) => ({
  postId: postOf(world),
  scheduledAt: "2099-01-01T00:00:00.000Z",
  timeZone: "UTC",
});

const slot = { dayOfWeek: 1, time: { hour: 9, minute: 0 } };

const commands: readonly Operation[] = [
  ...domainCommand(
    "CreateWorkspace",
    ({ tag, userId }) => ({
      name: `Second ${tag}`,
      ownerId: userId,
      slug: `second-${tag}`,
      timeZone: "UTC",
    }),
    undefined,
    { needsCommandId: true, token: ({ person }) => person },
  ),
  ...domainCommand("RenameWorkspace", () => ({ name: "Renamed", timeZone: "UTC" })),
  ...domainCommand("InviteMember", (world) => ({
    email: guestEmail(world),
    invitationId: invitationOf(world),
    role: "editor",
  })),
  ...domainCommand(
    "AcceptInvitation",
    (world) => ({
      email: guestEmail(world),
      invitationId: invitationOf(world),
      userId: guestIdOf(world),
    }),
    all(withInvitation, withGuest),
    { token: ({ tag }) => `guest_${tag}` },
  ),
  ...domainCommand(
    "RevokeInvitation",
    (world) => ({ invitationId: invitationOf(world) }),
    withInvitation,
  ),
  ...domainCommand(
    "ChangeMemberRole",
    (world) => ({ role: "approver", userId: guestIdOf(world) }),
    withMember,
  ),
  ...domainCommand("RemoveMember", (world) => ({ userId: guestIdOf(world) }), withMember),
  ...domainCommand("EraseWorkspace", () => ({})),
  ...domainCommand("IssueApiKey", issueKeyInput),
  ...domainCommand(
    "RevokeApiKey",
    ({ tag }) => ({ apiKeyId: `issued_${tag}` }),
    run("IssueApiKey", issueKeyInput),
  ),
  ...domainCommand(
    "DisconnectSocialAccount",
    (world) => ({ socialAccountId: accountOf(world) }),
    all(withWebhook, withAccount()),
  ),
  ...domainCommand(
    "ResumeSocialAccount",
    (world) => ({ socialAccountId: accountOf(world) }),
    withAccount(),
  ),
  ...domainCommand(
    "SetXAnalyticsOptIn",
    (world) => ({ enabled: true, socialAccountId: accountOf(world) }),
    withAccount("x"),
  ),
  ...domainCommand("CreateConnectLink", connectLinkInput),
  ...domainCommand(
    "RevokeConnectLink",
    (world) => ({ connectLinkId: linkOf(world) }),
    run("CreateConnectLink", connectLinkInput),
  ),
  ...domainCommand("CancelSubscription", () => ({ cancelImmediately: false }), withPlan),
  ...domainCommand(
    "RemovePaymentMethod",
    () => ({}),
    all(
      withPlan,
      run("CancelSubscription", () => ({ cancelImmediately: false })),
    ),
  ),
  ...domainCommand(
    "ConfigureXGuardrail",
    () => ({ mode: "byoApp", monthlyCapCents: 0 }),
    (server, world) => saveXApp(server, world),
  ),
  ...domainCommand("ReserveMediaUpload", reserveInput),
  ...domainCommand("MarkMediaReady", readyInput, all(withWebhook, withMedia)),
  ...domainCommand("DeleteMediaAsset", (world) => ({ mediaId: mediaOf(world) }), withMedia),
  ...domainCommand("CreatePost", createPostInput),
  ...domainCommand("UpdatePost", (world) => postInput(world, "Edited"), withPost),
  ...domainCommand("SubmitPostForReview", (world) => ({ postId: postOf(world) }), withPost),
  ...domainCommand(
    "ReviewPost",
    (world) => ({
      comment: null,
      decision: "approved",
      postId: postOf(world),
      reviewerName: "Owner",
      revision: 0,
    }),
    withPost,
  ),
  ...domainCommand("SchedulePost", scheduleInput, all(withWebhook, withPost)),
  ...domainCommand(
    "CancelPost",
    (world) => ({ postId: postOf(world) }),
    all(withPost, run("SchedulePost", scheduleInput)),
  ),
  ...domainCommand("ConfigureQueueSlots", () => ({ slots: [slot], timeZone: "UTC" })),
  ...domainCommand("RegisterWebhookEndpoint", (world) => ({
    endpointId: endpointOf(world),
    events: ["post.published"],
    secret: "whsec_synthetic_0123456789",
    url: "https://hooks.example/peal",
  })),
  ...domainCommand(
    "RevokeWebhookEndpoint",
    (world) => ({ endpointId: endpointOf(world) }),
    withWebhook,
  ),
  ...domainCommand(
    "CreateReviewBatch",
    (world) => reviewBatchInput(world, [postOf(world)]),
    all(withWebhook, withPost),
  ),
  ...domainCommand(
    "RecordReviewDecision",
    (world) => ({
      comment: null,
      decision: "approved",
      postId: postOf(world),
      reviewBatchId: batchOf(world),
      reviewerName: "Owner",
      revision: 0,
      tokenDigest: null,
    }),
    all(withWebhook, withPost, withReviewBatch),
  ),
  ...domainCommand(
    "RevokeReviewBatch",
    (world) => ({ reviewBatchId: batchOf(world) }),
    all(withPost, withReviewBatch),
  ),
  ...domainCommand(
    "ConfigureAdAccountWrites",
    (world) => ({
      adAccountId: adAccountOf(world),
      dailyBudgetCapCents: 5000,
      enableWrites: true,
      monthlySpendCeilingCents: 50_000,
    }),
    connectAdAccountInProcess,
  ),
  ...domainCommand(
    "DisconnectAdAccount",
    (world) => ({ adAccountId: adAccountOf(world) }),
    withAdAccount,
  ),
  ...domainCommand("ProposeAdChange", proposalInput, all(withWebhook, withAdAccount)),
  ...domainCommand("ApproveAdChange", approveInput, all(withWebhook, withProposal)),
  ...domainCommand(
    "RejectAdChange",
    (world) => ({ proposalId: proposalOf(world), reason: "No" }),
    all(withWebhook, withProposal),
  ),
  ...domainCommand(
    "ResolveAdChangeOutcome",
    (world) => ({ outcome: "applied", proposalId: proposalOf(world) }),
    all(withWebhook, withUnknownOutcome),
  ),
  ...domainCommand(
    "RollbackAdChange",
    (world) => ({ adAccountId: adAccountOf(world), proposalId: proposalOf(world) }),
    all(withWebhook, withVerifiedChange),
  ),
  {
    covers: ["ChangeQueueSlots", "POST /rpc"],
    name: "ChangeQueueSlots over /rpc, clicked twice",
    prepare: (server, world) =>
      Effect.succeed({
        send: sendTo(server, {
          body: `${JSON.stringify({
            _tag: "Request",
            headers: [],
            id: "1",
            payload: {
              input: { add: [slot], remove: [], timeZone: "UTC", workspaceId: world.workspaceId },
            },
            tag: "ChangeQueueSlots",
          })}\n`,
          path: "/rpc",
          token: world.owner,
        }),
      }),
  },
];

/** The customer's own X app, saved the way the settings page does. */
const saveXApp: Setup = (server, world) =>
  orThrow(
    "Setup X app",
    sendTo(server, {
      body: { clientId: `client_${world.tag}`, clientSecret: "synthetic-secret" },
      method: "PUT",
      path: `/api/oauth/${world.workspaceId}/social/x/byo-app`,
      token: world.owner,
    }),
  );

/** A request to a route, with the `Idempotency-Key` a client sends again when it retries. */
const route = (
  covers: string,
  request: (
    world: World,
    server: DoubleFireServer,
  ) => {
    readonly body?: Json | string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly path: string;
    readonly token?: string;
  },
  setup: Setup = () => Effect.void,
  {
    name = covers,
    ...rest
  }: Partial<Pick<Operation, "leavesNothing" | "mayAnswerDifferently" | "name">> = {},
): Operation => ({
  ...rest,
  covers: [covers],
  name,
  prepare: (server, world) =>
    Effect.map(setup(server, world), () => {
      const { body, headers, path, token = world.owner } = request(world, server);

      return {
        send: sendTo(server, {
          ...(body === undefined ? {} : { body }),
          headers: { "idempotency-key": `click-${world.tag}`, ...headers },
          method: covers.split(" ")[0] ?? "POST",
          path,
          token,
        }),
      };
    }),
});

const externalId = ({ tag }: World) => `customer_${tag}`;

const profileBody = (world: World) => ({ displayName: "Customer", externalId: externalId(world) });

/** Keeps what a setup step answered, for the request that follows it. */
const remembered = () => {
  const values = new Map<string, string>();

  return {
    get: ({ tag }: World) => values.get(tag) ?? "",
    keep: (world: World, value: string) =>
      Effect.sync(() => {
        values.set(world.tag, value);
      }),
  };
};

const profileId = remembered();

const withProfile: Setup = (server, world) =>
  orThrow(
    "Setup profile",
    sendTo(server, { body: profileBody(world), path: "/v1/profiles", token: world.apiKey }),
  ).pipe(Effect.flatMap((answer) => profileId.keep(world, field(answer, "id"))));

const sessionId = remembered();

const withConnectSession: Setup = all(withAccount(), withProfile, (server, world) =>
  orThrow(
    "Setup connect session",
    sendTo(server, {
      body: {
        platform: "linkedin",
        profileId: profileId.get(world),
        redirectUrl: "https://client.example/done",
      },
      path: "/v1/connect-sessions",
      token: world.apiKey,
    }),
  ).pipe(Effect.flatMap((answer) => sessionId.keep(world, field(answer, "id")))),
);

const uploadId = remembered();
const uploadBody = { byteSize: 100, fileName: "a.png", mimeType: "image/png" };

const withUpload: Setup = (server, world) =>
  orThrow(
    "Setup upload",
    sendTo(server, { body: uploadBody, path: "/v1/media/uploads", token: world.apiKey }),
  ).pipe(Effect.flatMap((answer) => uploadId.keep(world, field(answer, "mediaId"))));

const withMultipart: Setup = (server, world) =>
  orThrow(
    "Setup multipart upload",
    sendTo(server, {
      body: { ...uploadBody, multipart: true },
      path: "/v1/media/uploads",
      token: world.apiKey,
    }),
  ).pipe(Effect.flatMap((answer) => uploadId.keep(world, field(answer, "mediaId"))));

const withQuarantinedDelivery: Setup = (server, world) =>
  Effect.gen(function* () {
    const platform = yield* PlatformStore;
    yield* platform.quarantineWebhookDelivery({
      attempts: 5,
      deliveryId: `whd_${world.tag}`,
      endpointId: endpointOf(world),
      endpointUrl: "https://hooks.example/peal",
      eventId: `evt_${world.tag}`,
      eventType: "post.published",
      lastError: "Synthetic",
      lastStatusCode: 500,
      payloadJson: "{}",
      workspaceId: world.workspaceId,
    });
  }).pipe(Effect.provideContext(server.context));

const sheetBody = (world: World) => ({
  adAccountId: adAccountOf(world),
  currency: "USD",
  currentDailyBudgetMinorUnits: 10_000,
  currentValue: "10000",
  field: "daily_budget",
  kind: "updateBudget",
  network: "meta",
  proposedDailyBudgetMinorUnits: 9000,
  proposedValue: "9000",
  rationale: "Synthetic",
  targetRef: `adset_${world.tag}`,
});

const rest: readonly Operation[] = [
  route("POST /v1/profiles", (world) => ({
    body: profileBody(world),
    path: "/v1/profiles",
    token: world.apiKey,
  })),
  route(
    "POST /v1/profiles",
    (world) => ({
      body: profileBody(world),
      headers: { "idempotency-key": "" },
      path: "/v1/profiles",
      token: world.apiKey,
    }),
    undefined,
    { name: "POST /v1/profiles without a key" },
  ),
  route(
    "PUT /v1/profiles/by-external/:externalId",
    (world) => ({
      body: { displayName: "Customer" },
      path: `/v1/profiles/by-external/${externalId(world)}`,
      token: world.apiKey,
    }),
    undefined,
    // One says it created the profile, the other that it was there.
    { mayAnswerDifferently: true },
  ),
  route(
    "POST /v1/connect-sessions",
    (world) => ({
      body: {
        platform: "linkedin",
        profileId: profileId.get(world),
        redirectUrl: "https://client.example/done",
      },
      path: "/v1/connect-sessions",
      token: world.apiKey,
    }),
    withProfile,
  ),
  route(
    "POST /v1/connect-sessions/:sessionId/finalize",
    (world) => ({
      body: { selectedAccountIds: [accountOf(world)] },
      path: `/v1/connect-sessions/${sessionId.get(world)}/finalize`,
      token: world.apiKey,
    }),
    withConnectSession,
  ),
  route(
    "POST /v1/connections/bluesky/app-password",
    ({ apiKey, tag }) => ({
      body: {
        appPassword: "abcd-efgh-ijkl-mnop",
        identifier: `${tag}.example`,
        serviceUrl: "https://pds.example",
      },
      path: "/v1/connections/bluesky/app-password",
      token: apiKey,
    }),
    withWebhook,
  ),
  route("POST /v1/media/uploads", ({ apiKey }) => ({
    body: uploadBody,
    path: "/v1/media/uploads",
    token: apiKey,
  })),
  route(
    "POST /v1/media/uploads/:mediaId/parts/resign",
    (world) => ({
      body: { partNumbers: [1] },
      path: `/v1/media/uploads/${uploadId.get(world)}/parts/resign`,
      token: world.apiKey,
    }),
    withMultipart,
    { leavesNothing: true },
  ),
  route(
    "POST /v1/media/uploads/:mediaId/complete",
    (world) => ({
      body: {},
      path: `/v1/media/uploads/${uploadId.get(world)}/complete`,
      token: world.apiKey,
    }),
    all(withWebhook, withUpload),
  ),
  route(
    "DELETE /v1/media/uploads/:mediaId",
    (world) => ({ path: `/v1/media/uploads/${uploadId.get(world)}`, token: world.apiKey }),
    withUpload,
  ),
  route(
    "POST /v1/media/from-url",
    ({ apiKey }) => ({
      body: { fileName: "a.gif", sourceUrl: "https://files.example/a.gif" },
      path: "/v1/media/from-url",
      token: apiKey,
    }),
    withWebhook,
  ),
  route(
    "POST /v1/posts/validate",
    ({ apiKey }) => ({
      body: { parts: [{ text: "Copy" }], targets: [{ platform: "linkedin", targetId: "t" }] },
      path: "/v1/posts/validate",
      token: apiKey,
    }),
    undefined,
    { leavesNothing: true },
  ),
  route(
    "POST /v1/posts/:postId/targets/:targetId/retry",
    (world) => ({
      path: `/v1/posts/${postOf(world)}/targets/${targetOf(world)}/retry`,
      token: world.apiKey,
    }),
    all(withWebhook, withFailedPost),
  ),
  route(
    "POST /v1/posts/:postId/approve",
    (world) => ({ body: { revision: 0 }, path: `/v1/posts/${postOf(world)}/approve` }),
    withPost,
  ),
  route(
    "POST /v1/webhooks/endpoints/:endpointId/test",
    (world) => ({
      body: {},
      path: `/v1/webhooks/endpoints/${endpointOf(world)}/test`,
      token: world.apiKey,
    }),
    withWebhook,
  ),
  route(
    "POST /v1/webhooks/endpoints/:endpointId/deliveries/:deliveryId/replay",
    (world) => ({
      path: `/v1/webhooks/endpoints/${endpointOf(world)}/deliveries/whd_${world.tag}/replay`,
      token: world.apiKey,
    }),
    all(withWebhook, withQuarantinedDelivery),
  ),
  route("POST /v1/ads/connections/sessions", () => ({
    body: { network: "meta", redirectUrl: "https://client.example/done" },
    path: "/v1/ads/connections/sessions",
  })),
  route(
    "DELETE /v1/ads/connections/:connectionId",
    (world) => ({ path: `/v1/ads/connections/${adAccountOf(world)}` }),
    withAdAccount,
  ),
  route(
    "PATCH /v1/ads/accounts/:adAccountId",
    (world) => ({
      body: {
        currency: "USD",
        dailyBudgetCapMinorUnits: 5000,
        enableWrites: true,
        monthlySpendCeilingMinorUnits: 50_000,
      },
      path: `/v1/ads/accounts/${adAccountOf(world)}`,
    }),
    withAdAccount,
  ),
  route(
    "POST /v1/ads/change-sheets",
    (world) => ({ body: sheetBody(world), path: "/v1/ads/change-sheets", token: world.apiKey }),
    all(withWebhook, withAdAccount),
  ),
  route(
    "POST /v1/ads/change-sheets/:changeSheetId/approve",
    (world) => ({
      body: { expectedDailyBudgetMinorUnits: 9000 },
      path: `/v1/ads/change-sheets/${proposalOf(world)}/approve`,
    }),
    all(withWebhook, withProposal),
  ),
  route(
    "POST /v1/ads/change-sheets/:changeSheetId/reject",
    (world) => ({ body: {}, path: `/v1/ads/change-sheets/${proposalOf(world)}/reject` }),
    all(withWebhook, withProposal),
  ),
  route(
    "POST /v1/ads/change-sheets/:changeSheetId/rollback",
    (world) => ({ path: `/v1/ads/change-sheets/${proposalOf(world)}/rollback` }),
    all(withWebhook, withVerifiedChange),
  ),
];

const enterprise = ({ workspaceId }: World, path: string) =>
  `/api/enterprise/${workspaceId}${path}`;

const samlBody = ({ tag }: World) => ({ domain: `${tag}.example`, enabled: false });

const withDomain: Setup = (server, world) =>
  orThrow(
    "Setup SAML",
    sendTo(server, {
      body: samlBody(world),
      method: "PUT",
      path: enterprise(world, "/saml"),
      token: world.owner,
    }),
  ).pipe(
    Effect.map((answer) => {
      server.dnsTxt.set(`_peal-sso-verify.${world.tag}.example`, [
        [field(answer, "verificationToken")],
      ]);
    }),
  );

const withVerifiedDomain = all(withDomain, (server, world) =>
  orThrow(
    "Setup domain check",
    sendTo(server, {
      body: {},
      path: enterprise(world, "/saml/verify-domain"),
      token: world.owner,
    }),
  ),
);

const oauthAppId = remembered();

const oauthAppBody = {
  name: "Synthetic app",
  redirectUri: "https://client.example/callback",
  scopes: ["workspace:read"],
};

const withOAuthApp: Setup = (server, world) =>
  orThrow(
    "Setup OAuth app",
    sendTo(server, {
      body: oauthAppBody,
      path: enterprise(world, "/oauth-apps"),
      token: world.owner,
    }),
  ).pipe(
    Effect.flatMap((answer) =>
      oauthAppId.keep(world, /"(oapp_[0-9a-f]+)"/u.exec(answer.body)?.[1] ?? ""),
    ),
  );

const scimToken = remembered();

const withScim = all(withVerifiedDomain, (server, world) =>
  orThrow(
    "Setup SCIM",
    sendTo(server, {
      body: {},
      path: enterprise(world, "/scim/rotate-token"),
      token: world.owner,
    }),
  ).pipe(Effect.flatMap((answer) => scimToken.keep(world, field(answer, "token")))),
);

const presigned = remembered();

const withPresigned: Setup = (server, world) =>
  orThrow(
    "Setup presign",
    sendTo(server, {
      body: {
        byteSize: 15,
        filename: "a.png",
        mimeType: "image/png",
        workspaceId: world.workspaceId,
      },
      path: "/api/media/presign",
      token: world.owner,
    }),
  ).pipe(Effect.flatMap((answer) => presigned.keep(world, field(answer, "uploadUrl"))));

const linkToken = remembered();

const withVisitorLink: Setup = (server, world) =>
  orThrow(
    "Setup connect link",
    sendTo(server, {
      body: {
        allowedAdNetworks: ["meta"],
        allowedPlatforms: ["x"],
        connectLinkId: linkOf(world),
        label: "Client",
      },
      path: `/api/workspaces/${world.workspaceId}/connect-links`,
      token: world.owner,
    }),
  ).pipe(Effect.flatMap((answer) => linkToken.keep(world, field(answer, "token"))));

const reviewDigest = remembered();

const withVisitorReview = all(
  withPost,
  run("CreatePost", (world) => ({ ...createPostInput(world), postId: `${postOf(world)}_other` })),
  (server, world) =>
    Effect.gen(function* () {
      const created = yield* orThrow(
        "Setup review batch",
        sendTo(server, {
          body: {
            postIds: [postOf(world), `${postOf(world)}_other`],
            reviewBatchId: batchOf(world),
            title: "Review",
          },
          path: `/api/workspaces/${world.workspaceId}/review-batches`,
          token: world.owner,
        }),
      );
      yield* linkToken.keep(world, field(created, "token"));
      const page = yield* orThrow(
        "Setup review page",
        sendTo(server, { method: "GET", path: `/api/public/review/${linkToken.get(world)}` }),
      );
      yield* reviewDigest.keep(world, field(page, "contentDigest"));
    }),
);

const oauthState = remembered();

const withStartedLogin: Setup = (server, world) =>
  orThrow(
    "Setup X login",
    sendTo(server, {
      body: {},
      path: `/api/oauth/${world.workspaceId}/social/x/start`,
      token: world.owner,
    }),
  ).pipe(Effect.flatMap((answer) => oauthState.keep(world, field(answer, "state"))));

const withStartedAdLogin: Setup = (server, world) =>
  orThrow(
    "Setup Meta login",
    sendTo(server, {
      body: {},
      path: `/api/oauth/${world.workspaceId}/ads/meta/start`,
      token: world.owner,
    }),
  ).pipe(Effect.flatMap((answer) => oauthState.keep(world, field(answer, "state"))));

const withMetaAccount: Setup = (server, world) =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    yield* server.peal.ConnectAdAccount(
      new ConnectAdAccount({
        adAccountId: AdAccountId.make(adAccountOf(world)),
        currency: "USD",
        defaultAttributionWindow: "7d_click",
        displayName: "Ads",
        externalAccountId: `act_${world.tag}`,
        network: "meta",
        vaultRef: `vault_${world.tag}`,
        workspaceId: world.workspaceId,
      }),
      { headers: yield* systemHeaders },
    );
    yield* vault.storeAdCredential({
      accountRefId: adAccountOf(world),
      credentials: {
        accessToken: Redacted.make(`meta_${world.tag}`),
        externalAccountId: `act_${world.tag}`,
      },
      expiresAtMs: null,
      network: "meta",
      providerUserId: `meta_user_${world.tag}`,
      refreshToken: null,
      workspaceId: world.workspaceId,
    });
  }).pipe(Effect.provideContext(server.context));

/** An app this person let into their workspace on the consent page. */
const consentId = remembered();

const withConsent: Setup = (server, world) =>
  Effect.gen(function* () {
    const { auth, registerOAuthApp } = yield* PealBetterAuth;
    const { clientId } = yield* registerOAuthApp({
      name: "Agent",
      redirectUri: "https://client.example/callback",
      scopes: ["workspace:read"],
    });
    const consent = yield* Effect.promise(async () => {
      const { adapter } = await auth.$context;
      const grantedAt = new Date();
      await adapter.create({
        data: {
          createdAt: grantedAt,
          email: world.email,
          emailVerified: true,
          id: world.userId,
          name: "Owner",
          updatedAt: grantedAt,
        },
        forceAllowId: true,
        model: "user",
      });

      return await adapter.create({
        data: {
          clientId,
          createdAt: grantedAt,
          referenceId: world.workspaceId,
          scopes: ["workspace:read"],
          updatedAt: grantedAt,
          userId: world.userId,
        },
        model: "oauthConsent",
      });
    });
    yield* consentId.keep(world, String(consent["id"]));
  }).pipe(Effect.provideContext(server.context));

/** A sign-in that reached two Pages, waiting for the person to pick one. */
const choiceState = remembered();

const withOpenChoice: Setup = (server, world) =>
  Effect.gen(function* () {
    const { encryptionKey } = yield* ServerConfig;
    const nowMs = yield* Clock.currentTimeMillis;
    const candidate = (name: string) => ({
      displayName: name,
      externalAccountId: `${name}_${world.tag}`,
      handle: name,
    });
    const state = yield* saveAccountChoice(
      { encryptionKey, store: server.store },
      {
        pending: {
          candidates: [candidate("page_a"), candidate("page_b")],
          grant: {
            accessToken: "synthetic",
            expiresAtMs: null,
            isLongLivedMetaToken: true,
            loginKind: null,
            oauthClientId: null,
            refreshToken: null,
            scopes: "",
          },
          kind: "social",
          provider: "facebook",
        },
        signIn: {
          codeVerifier: "",
          connectTokenHash: null,
          expiresAtMs: nowMs + 60_000,
          initiatedByUserId: world.userId,
          kind: "social",
          provider: "facebook",
          redirectAfter: "https://app.peal.example/done",
          state: `ost_${world.tag}`,
          workspaceId: world.workspaceId,
        },
      },
    );
    yield* choiceState.keep(world, state);
  }).pipe(Effect.provideContext(server.context));

const app: readonly Operation[] = [
  route(
    "DELETE /api/oauth-grants/:grantId",
    (world) => ({ path: `/api/oauth-grants/${consentId.get(world)}` }),
    withConsent,
  ),
  route(
    "DELETE /api/enterprise/:workspaceId/oauth-grants/:grantId",
    (world) => ({ path: enterprise(world, `/oauth-grants/${consentId.get(world)}`) }),
    withConsent,
  ),
  route(
    "POST /api/oauth/choice",
    (world) => ({
      body: { externalAccountId: `page_a_${world.tag}` },
      headers: { cookie: `peal_oauth_state=${choiceState.get(world)}` },
      path: "/api/oauth/choice",
    }),
    all(withWebhook, withOpenChoice),
  ),
  route("POST /api/workspaces/bootstrap", ({ person, tag }) => ({
    body: { name: `Fresh ${tag}`, slug: `fresh-${tag}` },
    path: "/api/workspaces/bootstrap",
    token: person,
  })),
  route(
    "POST /api/workspaces/:workspaceId/review-batches",
    (world) => ({
      body: { postIds: [postOf(world)], recipientEmail: guestEmail(world), title: "Review" },
      path: `/api/workspaces/${world.workspaceId}/review-batches`,
    }),
    all(withWebhook, withPost),
  ),
  route("POST /api/workspaces/:workspaceId/connect-links", (world) => ({
    body: { allowedAdNetworks: [], allowedPlatforms: ["x"], label: "Client" },
    path: `/api/workspaces/${world.workspaceId}/connect-links`,
  })),
  route(
    "POST /api/public/review/:token/decisions",
    (world) => ({
      body: {
        contentDigest: reviewDigest.get(world),
        decision: "approved",
        postId: postOf(world),
        reviewerName: "Client",
      },
      path: `/api/public/review/${linkToken.get(world)}/decisions`,
    }),
    all(withWebhook, withVisitorReview),
  ),
  route(
    "POST /api/public/connect/:token/social/:platform/start",
    (world) => ({
      body: {},
      path: `/api/public/connect/${linkToken.get(world)}/social/x/start`,
    }),
    withVisitorLink,
  ),
  route(
    "POST /api/public/connect/:token/ads/:network/start",
    (world) => ({ path: `/api/public/connect/${linkToken.get(world)}/ads/meta/start` }),
    withVisitorLink,
  ),
  route("PUT /api/enterprise/:workspaceId/saml", (world) => ({
    body: samlBody(world),
    path: enterprise(world, "/saml"),
  })),
  route(
    "POST /api/enterprise/:workspaceId/saml/verify-domain",
    (world) => ({ body: {}, path: enterprise(world, "/saml/verify-domain") }),
    withDomain,
  ),
  route(
    "POST /api/enterprise/:workspaceId/scim/toggle",
    (world) => ({ body: { enabled: true }, path: enterprise(world, "/scim/toggle") }),
    withVerifiedDomain,
  ),
  route(
    "POST /api/enterprise/:workspaceId/scim/rotate-token",
    (world) => ({ body: {}, path: enterprise(world, "/scim/rotate-token") }),
    withVerifiedDomain,
  ),
  route("POST /api/enterprise/:workspaceId/oauth-apps", (world) => ({
    body: oauthAppBody,
    path: enterprise(world, "/oauth-apps"),
  })),
  route(
    "POST /api/enterprise/:workspaceId/oauth-apps/:appId/revoke",
    (world) => ({ path: enterprise(world, `/oauth-apps/${oauthAppId.get(world)}/revoke`) }),
    withOAuthApp,
  ),
  route(
    "DELETE /api/enterprise/:workspaceId/oauth-apps/:appId",
    (world) => ({ path: enterprise(world, `/oauth-apps/${oauthAppId.get(world)}`) }),
    withOAuthApp,
  ),
  route("POST /api/enterprise/:workspaceId/api-keys", (world) => ({
    body: { name: "Synthetic key", scopes: ["workspace:read"] },
    path: enterprise(world, "/api-keys"),
  })),
  route("DELETE /api/enterprise/:workspaceId/api-keys/:keyId", (world) => ({
    path: enterprise(world, `/api-keys/key_${world.tag}`),
  })),
  route("POST /api/media/presign", ({ workspaceId }) => ({
    body: { byteSize: 15, filename: "a.png", mimeType: "image/png", workspaceId },
    path: "/api/media/presign",
  })),
  route(
    "PUT /api/media/local/:workspaceId/:assetId",
    (world) => ({
      body: "synthetic-image",
      headers: { "content-type": "image/png" },
      path: presigned.get(world),
    }),
    withPresigned,
  ),
  route("POST /api/billing/:workspaceId/checkout", ({ workspaceId }) => ({
    body: { tier: "pro" },
    path: `/api/billing/${workspaceId}/checkout`,
  })),
  route("POST /api/billing/:workspaceId/keep-accounts", (world) => ({
    body: { accountIds: [accountOf(world)] },
    path: `/api/billing/${world.workspaceId}/keep-accounts`,
  })),
  route(
    "POST /api/billing/:workspaceId/portal",
    ({ workspaceId }) => ({ body: {}, path: `/api/billing/${workspaceId}/portal` }),
    withPlan,
  ),
  route(
    "POST /api/billing/:workspaceId/withdraw",
    ({ email, workspaceId }) => ({
      body: { consumerEmail: email, consumerName: "Synthetic Person" },
      path: `/api/billing/${workspaceId}/withdraw`,
    }),
    withPlan,
  ),
  route("POST /api/oauth/:workspaceId/social/:platform/start", ({ workspaceId }) => ({
    body: {},
    path: `/api/oauth/${workspaceId}/social/x/start`,
  })),
  route("POST /api/oauth/:workspaceId/ads/:network/start", ({ workspaceId }) => ({
    body: {},
    path: `/api/oauth/${workspaceId}/ads/meta/start`,
  })),
  route(
    "GET /api/oauth/social/:platform/callback",
    (world) => ({
      headers: { cookie: `peal_oauth_state=${oauthState.get(world)}` },
      path: `/api/oauth/social/x/callback?code=${world.tag}&state=${oauthState.get(world)}`,
    }),
    all(withWebhook, withStartedLogin),
  ),
  route(
    "GET /api/oauth/ads/:network/callback",
    (world) => ({
      headers: { cookie: `peal_oauth_state=${oauthState.get(world)}` },
      path: `/api/oauth/ads/meta/callback?code=${world.tag}&state=${oauthState.get(world)}`,
    }),
    withStartedAdLogin,
  ),
  route(
    "POST /api/oauth/:workspaceId/social/bluesky/connect",
    ({ tag, workspaceId }) => ({
      body: {
        appPassword: "abcd-efgh-ijkl-mnop",
        identifier: `${tag}.example`,
        serviceUrl: "https://pds.example",
      },
      path: `/api/oauth/${workspaceId}/social/bluesky/connect`,
    }),
    withWebhook,
  ),
  route("PUT /api/oauth/:workspaceId/social/x/byo-app", ({ tag, workspaceId }) => ({
    body: { clientId: `client_${tag}`, clientSecret: "synthetic-secret" },
    path: `/api/oauth/${workspaceId}/social/x/byo-app`,
  })),
  route(
    "DELETE /api/oauth/:workspaceId/social/x/byo-app",
    ({ workspaceId }) => ({ path: `/api/oauth/${workspaceId}/social/x/byo-app` }),
    saveXApp,
  ),
  {
    covers: ["* /api/auth/*"],
    name: "POST /api/auth/sign-up/email",
    prepare: (server, { tag }) =>
      Effect.succeed({
        send: sendTo(server, {
          body: {
            email: `new_${tag}@peal.example`,
            name: "New Person",
            password: "SyntheticPassword!2026",
          },
          headers: { origin: "https://app.peal.example" },
          path: "/api/auth/sign-up/email",
        }),
      }),
  },
  {
    covers: ["* /api/auth/*"],
    name: "POST /api/auth/scim/v2/Users",
    prepare: (server, world) =>
      Effect.map(withScim(server, world), () => ({
        send: sendTo(server, {
          body: {
            emails: [{ primary: true, value: `staff@${world.tag}.example` }],
            externalId: `staff_${world.tag}`,
            name: { formatted: "Staff Person" },
            schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
            userName: `staff@${world.tag}.example`,
          },
          headers: { "content-type": "application/scim+json" },
          path: "/api/auth/scim/v2/Users",
          token: scimToken.get(world),
        }),
      })),
  },
];

/** The same change without a key: these keep one state, whoever sends them how often. */
const unkeyed = ({ prepare, ...operation }: Operation): Operation => ({
  ...operation,
  name: `${operation.name} without a key`,
  prepare: (server, world) => prepare(withoutKeys(server), world),
});

const withoutKeys = (server: DoubleFireServer): DoubleFireServer => ({
  ...server,
  handler: (request) => {
    request.headers.delete("idempotency-key");

    return server.handler(request);
  },
});

const settledByState: ReadonlySet<string> = new Set([
  "DELETE /api/enterprise/:workspaceId/api-keys/:keyId",
  "DELETE /api/enterprise/:workspaceId/oauth-apps/:appId",
  "POST /api/enterprise/:workspaceId/oauth-apps/:appId/revoke",
  "POST /api/enterprise/:workspaceId/saml/verify-domain",
  "POST /api/enterprise/:workspaceId/scim/toggle",
  "PUT /api/enterprise/:workspaceId/saml",
]);

/** Signs an event the way Resend does, and answers how to deliver those exact bytes. */
const resendEvent = (server: DoubleFireServer, { tag }: World) =>
  Effect.gen(function* () {
    const timestamp = String(Math.floor((yield* Clock.currentTimeMillis) / 1000));
    const id = `msg_${tag}`;
    const body = JSON.stringify({
      created_at: "2026-12-28T00:00:00.000Z",
      data: { bounce: { subType: "General", type: "Permanent" }, email_id: `mail_${tag}` },
      type: "email.bounced",
    });
    const key = yield* Effect.promise(() =>
      crypto.subtle.importKey(
        "raw",
        Uint8Array.from(atob(RESEND_WEBHOOK_SECRET.slice(6)), (char) => char.charCodeAt(0)),
        { hash: "SHA-256", name: "HMAC" },
        false,
        ["sign"],
      ),
    );
    const mac = yield* Effect.promise(() =>
      crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)),
    );

    return {
      send: sendTo(server, {
        body,
        headers: {
          "svix-id": id,
          "svix-signature": `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`,
          "svix-timestamp": timestamp,
        },
        path: "/api/webhooks/resend",
      }),
    };
  });

const stripeWebhook = (
  type: string,
  object: (world: World) => Schema.JsonObject,
  setup: Setup,
): Operation => ({
  covers: ["POST /webhooks/stripe"],
  // Stripe only reads the status. The second answer says the event was known.
  mayAnswerDifferently: true,
  name: `Stripe ${type}, delivered twice`,
  prepare: (server, world) =>
    Effect.andThen(
      setup(server, world),
      Effect.suspend(() =>
        stripeEvent(server, world, { id: `evt_${world.tag}`, object: object(world), type }),
      ),
    ),
});

const metaCallback = (path: string, setup: Setup): Operation => ({
  covers: [`POST ${path}`],
  name: `Meta callback ${path}, delivered twice`,
  prepare: (server, world) =>
    Effect.gen(function* () {
      yield* setup(server, world);
      const secret = path.includes("threads") ? "threads_double_secret" : "meta_claims_secret";
      const signed = yield* signMetaSignedRequest(
        { issued_at: 1_797_000_200, user_id: `meta_user_${world.tag}` },
        secret,
      );

      return { send: sendTo(server, { body: { signed_request: signed }, path }) };
    }),
});

const withThreadsAccount: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* connectSocialAccountInProcess(server, world, { platform: "threads" });
    const vault = yield* TokenVault;
    yield* vault.storeSocialCredential({
      accountRefId: accountOf(world),
      credentials: {
        accessToken: Redacted.make(`tok_${world.tag}`),
        externalAccountId: `ext_${world.tag}`,
        handle: "@synthetic",
      },
      expiresAtMs: null,
      platform: "threads",
      providerUserId: `meta_user_${world.tag}`,
      refreshToken: null,
      scopes: "",
      workspaceId: world.workspaceId,
      xAnalyticsOptIn: false,
    });
  }).pipe(Effect.provideContext(server.context));

const subscriptionObject = (world: World, status: string) => ({
  cancel_at_period_end: false,
  customer: customerOf(world),
  id: subscriptionOf(world),
  items: { data: [{ id: "si_1", price: { id: "price_pro" } }] },
  metadata: { planTier: "pro", workspaceId: world.workspaceId },
  object: "subscription",
  status,
});

const invoiceObject = (world: World) => ({
  amount_due: 2900,
  attempt_count: 1,
  currency: "usd",
  customer: customerOf(world),
  id: `in_${world.tag}`,
  object: "invoice",
  subscription: subscriptionOf(world),
});

const webhooks: readonly Operation[] = [
  stripeWebhook("checkout.session.completed", checkoutObject, (server, world) =>
    Effect.sync(() => {
      server.stripe.subscribe(subscriptionOf(world), {
        customer: customerOf(world),
        priceId: "price_pro",
      });
    }),
  ),
  stripeWebhook(
    "customer.subscription.created",
    (world) => subscriptionObject(world, "active"),
    (server, world) =>
      Effect.sync(() => {
        server.stripe.subscribe(subscriptionOf(world), {
          customer: customerOf(world),
          priceId: "price_pro",
        });
      }),
  ),
  stripeWebhook(
    "customer.subscription.updated",
    (world) => ({ ...subscriptionObject(world, "active"), cancel_at_period_end: true }),
    withPlan,
  ),
  stripeWebhook(
    "customer.subscription.deleted",
    (world) => subscriptionObject(world, "canceled"),
    withPlan,
  ),
  stripeWebhook("invoice.paid", invoiceObject, withPlan),
  stripeWebhook("invoice.payment_failed", invoiceObject, withPlan),
  stripeWebhook(
    "charge.refunded",
    (world) => ({
      amount_refunded: 2900,
      currency: "usd",
      customer: customerOf(world),
      id: `ch_${world.tag}`,
      object: "charge",
    }),
    withPlan,
  ),
  stripeWebhook(
    "payment_method.detached",
    (world) => ({ customer: customerOf(world), id: `pm_${world.tag}`, object: "payment_method" }),
    withPlan,
  ),
  {
    covers: ["POST /api/webhooks/resend"],
    // It only counts and logs the event.
    leavesNothing: true,
    name: "Resend email.bounced, delivered twice",
    prepare: resendEvent,
  },
  metaCallback("/api/data-deletion/facebook", withMetaAccount),
  metaCallback("/api/data-deletion/facebook/deauthorize", withMetaAccount),
  metaCallback("/api/data-deletion/threads", withThreadsAccount),
  metaCallback("/api/data-deletion/threads/deauthorize", withThreadsAccount),
];

type ServerServices =
  DoubleFireServer["context"] extends Context.Context<infer Services> ? Services : never;

/** A worker cycle, as two servers run it while one replaces the other. */
const worker = (
  name: PealWorkerName,
  cycle: Effect.Effect<unknown, never, ServerServices>,
  setup: Setup,
): Operation => ({
  covers: [`worker ${name}`],
  name: `Worker ${name}, two cycles at once`,
  prepare: (server, world) =>
    Effect.gen(function* () {
      const runCycle = cycle.pipe(
        Effect.as({ body: "", status: 200 }),
        Effect.provideContext(server.context),
      );
      // What earlier cases left to do would count as work of this one.
      yield* runCycle;
      yield* setup(server, world);
      let started = 0;

      // Two servers never read the same time, so nothing may be named by it.
      const send = Effect.suspend(() => {
        started += 1;

        return Effect.delay(runCycle, Duration.millis(started * 2));
      });

      return { send };
    }),
});

const withDuePost = all(withWebhook, withAccount(), withPost, (server, world) =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* run("SchedulePost", () => ({
      ...scheduleInput(world),
      scheduledAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - 1000)),
    }))(server, world);
    yield* waitUntil(
      "publish job",
      server.store.getJob(publishJobId(world.workspaceId, postOf(world)).id).pipe(
        Effect.map((job) => job !== null),
        Effect.orDie,
      ),
    );
  }),
);

const withQueuedDelivery = all(withWebhook, (server, world) =>
  orThrow(
    "Setup test webhook",
    sendTo(server, {
      body: {},
      path: `/v1/webhooks/endpoints/${endpointOf(world)}/test`,
      token: world.apiKey,
    }),
  ),
);

/** A login that ends within the hour, so the next cycle trades its refresh token for a new one. */
const withExpiringLogin: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* connectSocialAccountInProcess(server, world, { platform: "x" });
    const nowMs = yield* Clock.currentTimeMillis;
    const vault = yield* TokenVault;
    yield* vault.storeSocialCredential({
      accountRefId: accountOf(world),
      credentials: {
        accessToken: Redacted.make(`tok_${world.tag}`),
        externalAccountId: `ext_${world.tag}`,
        handle: "@synthetic",
      },
      expiresAtMs: nowMs + 60_000,
      oauthClientId: "x_peal_client",
      platform: "x",
      refreshToken: Redacted.make(`ref_${world.tag}`),
      scopes: "tweet.read",
      workspaceId: world.workspaceId,
      xAnalyticsOptIn: false,
    });
  }).pipe(Effect.provideContext(server.context));

const connectFourAccounts: Setup = (server, world) =>
  Effect.forEach(
    ["_a", "_b", "_c", "_d"],
    (suffix) =>
      Effect.gen(function* () {
        const accountRefId = `${accountOf(world)}${suffix}`;
        yield* connectSocialAccountInProcess(server, world, {
          externalAccountId: `ext_${world.tag}${suffix}`,
          platform: "linkedin",
          socialAccountId: accountRefId,
        });
        const vault = yield* TokenVault;
        yield* vault.storeSocialCredential({
          accountRefId,
          credentials: {
            accessToken: Redacted.make(`tok_${accountRefId}`),
            externalAccountId: `ext_${world.tag}${suffix}`,
            handle: "@synthetic",
          },
          expiresAtMs: null,
          platform: "linkedin",
          refreshToken: null,
          scopes: "",
          workspaceId: world.workspaceId,
          xAnalyticsOptIn: false,
        });
      }).pipe(Effect.provideContext(server.context)),
    { concurrency: 1, discard: true },
  );

/** An account on a Bluesky server someone else runs, with a login about to end. */
const withIndependentAccount: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* connectSocialAccountInProcess(server, world, { platform: "bluesky" });
    const nowMs = yield* Clock.currentTimeMillis;
    const vault = yield* TokenVault;
    yield* vault.storeSocialCredential({
      accountRefId: accountOf(world),
      credentials: {
        accessToken: Redacted.make(`tok_${world.tag}`),
        externalAccountId: `ext_${world.tag}`,
        handle: "@synthetic",
        serviceUrl: "https://pds.example",
      },
      expiresAtMs: nowMs + 60_000,
      platform: "bluesky",
      refreshToken: Redacted.make(`ext_${world.tag}`),
      scopes: "atproto.app-password",
      workspaceId: world.workspaceId,
      xAnalyticsOptIn: false,
    });
  }).pipe(Effect.provideContext(server.context));

/** One account more than the Free plan has room for. */
const withTooManyAccounts = all(withPlan, connectFourAccounts, (server, world) =>
  server.store.upsertWorkspaceBilling({
    billingEnabled: true,
    byoXAppConfigured: false,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    tier: "free",
    workspaceId: world.workspaceId,
  }),
);

const enqueueNow = (
  server: DoubleFireServer,
  job: Pick<ScheduledJobRecord, "id" | "kind" | "payloadJson" | "targetRef" | "workspaceId">,
) =>
  Effect.flatMap(Clock.currentTimeMillis, (nowMs) =>
    server.store.enqueueJob({ ...job, fingerprint: null, maxAttempts: 3, runAtMs: nowMs - 1 }),
  );

/** A published post whose network said nothing yet about who can see it. */
const withUnverifiedPost: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* withAccount()(server, world);
    yield* withPost(server, world);
    yield* run("SchedulePost", scheduleInput)(server, world);
    const options = { headers: yield* systemHeaders };
    const postId = PostId.make(postOf(world));
    const { workspaceId } = world;
    yield* server.peal.StartPostPublishing(
      new StartPostPublishing({ postId, workspaceId }),
      options,
    );
    yield* server.peal.RecordTargetOutcome(
      new RecordTargetOutcome({
        failureReason: null,
        liveVerification: "pending",
        permalink: "https://social.example/post",
        platformPostId: `ext_post_${world.tag}`,
        postId,
        status: "published",
        targetId: PostTargetId.make(targetOf(world)),
        workspaceId,
      }),
      options,
    );
    const { id } = liveVerificationJobId({
      postId: postOf(world),
      targetId: targetOf(world),
      workspaceId,
    });
    yield* waitUntil(
      "live verification job",
      server.store.getJob(id).pipe(
        Effect.map((job) => job !== null),
        Effect.orDie,
      ),
    );
    yield* enqueueNow(server, {
      id,
      kind: "liveVerification",
      payloadJson: JSON.stringify({
        externalPostId: `ext_post_${world.tag}`,
        platform: "linkedin",
        postId: postOf(world),
        socialAccountId: accountOf(world),
        targetId: targetOf(world),
        workspaceId,
      }),
      targetRef: targetOf(world),
      workspaceId,
    });
  }).pipe(Effect.provideContext(server.context));

/** An erasure that a server stopped in the middle of, with everything still there. */
const withUnfinishedErasure = all(withPost, (server, world) =>
  enqueueNow(server, {
    id: `erase:${world.workspaceId}`,
    kind: "erasure",
    payloadJson: JSON.stringify({ workspaceId: world.workspaceId }),
    targetRef: world.workspaceId,
    workspaceId: world.workspaceId,
  }),
);

/** A Scale plan still billed for the accounts the workspace had before. */
const withOutdatedQuantity: Setup = (server, world) =>
  Effect.gen(function* () {
    yield* withPlan(server, world);
    server.stripe.subscribe(subscriptionOf(world), {
      customer: customerOf(world),
      priceId: "price_scale",
      quantity: 150,
    });
    yield* server.store.upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: customerOf(world),
      stripeSubscriptionId: subscriptionOf(world),
      tier: "scale",
      workspaceId: world.workspaceId,
    });
  });

const withExpiredSignIn: Setup = (server, world) =>
  server.store.saveOAuthState({
    codeVerifier: "synthetic",
    connectTokenHash: null,
    expiresAtMs: 1,
    initiatedByUserId: world.userId,
    kind: "social",
    provider: "x",
    redirectAfter: "https://app.peal.example",
    state: `ost_expired_${world.tag}`,
    workspaceId: world.workspaceId,
  });

const withDeletedUser: Setup = (server, world) =>
  enqueueNow(server, {
    id: `user_cleanup_${world.userId}`,
    kind: "userCleanup",
    payloadJson: JSON.stringify({ userId: world.userId }),
    targetRef: world.userId,
    workspaceId: USER_CLEANUP_JOB_WORKSPACE_ID,
  });

const workers: readonly Operation[] = [
  worker("post-dispatch", runPostDispatchOnce(), withDuePost),
  // It only counts and logs.
  { ...worker("overdue-posts", runOverduePostsOnce, withDuePost), leavesNothing: true },
  worker("webhook-delivery", runWebhookDeliveryOnce(), withQueuedDelivery),
  worker("live-verification", runLiveVerificationOnce(), withUnverifiedPost),
  worker("token-health", runTokenHealthOnce({ servers: "platforms" }), withExpiringLogin),
  worker(
    "token-health-independent",
    runTokenHealthOnce({ servers: "independent" }),
    withIndependentAccount,
  ),
  worker("metrics-sync", runMetricsSyncAllWorkspacesOnce(["platforms"]), withAccount()),
  worker("metrics-sync-ads", runMetricsSyncAllWorkspacesOnce(["ads"]), withMetaAccount),
  worker(
    "metrics-sync-independent",
    runMetricsSyncAllWorkspacesOnce(["independentServers"]),
    withIndependentAccount,
  ),
  worker("erasure", runErasureOnce(), withUnfinishedErasure),
  worker("user-cleanup", runUserCleanupOnce(), withDeletedUser),
  worker(
    "media-deletion",
    runMediaDeletionOnce(),
    all(withMedia, (server, world) =>
      scheduleMediaDeletion(server.store, {
        mediaId: mediaOf(world),
        workspaceId: world.workspaceId,
      }),
    ),
  ),
  worker("account-limits", runAccountLimitsOnce, withTooManyAccounts),
  worker("account-billing", runAccountBillingOnce, withOutdatedQuantity),
  worker("withdrawal-email", runWithdrawalEmailRetryOnce(), (server, world) =>
    scheduleWithdrawalEmailRetry(server.store, {
      consumerEmail: world.email,
      consumerName: "Synthetic Person",
      delayMs: 0,
      idempotencyKey: `withdraw-ack:${world.workspaceId}`,
      planTier: "pro",
      referenceId: `wdr_${world.tag}`,
      refundedAmount: "$29.00",
      settingsUrl: "https://app.peal.example",
      subscriptionId: subscriptionOf(world),
      userId: world.userId,
      withdrawnAtIso: "2026-12-28T00:00:00.000Z",
      workspaceId: world.workspaceId,
      workspaceName: "Synthetic",
    }),
  ),
  worker("scheduled-job-prune", runScheduledJobRetentionOnce(), withExpiredSignIn),
];

/** Every write, in the groups that each run on a server of their own. */
export const operationGroups = {
  "app routes": [
    ...app,
    ...pipe(
      app,
      Array.filter(({ name }) => settledByState.has(name)),
      Array.map(unkeyed),
    ),
  ],
  "domain commands": commands,
  "public API": rest,
  webhooks,
  workers,
} satisfies Readonly<Record<string, readonly Operation[]>>;
