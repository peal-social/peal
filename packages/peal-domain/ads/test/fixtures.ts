import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import type { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryAccountIndex } from "../src/AdAccount/AccountIndex.ts";
import { AdAccount } from "../src/AdAccount/AdAccount.aggregate.ts";
import { adAccountIdOf } from "../src/AdAccount/AdAccount.id.ts";
import { AdAccountConnected } from "../src/AdAccount/ConnectAdAccount.command.ts";
import { ConnectionId } from "../src/AdAccount/Connection.id.ts";
import { Ads, AdsHandlers } from "../src/Ads.model.ts";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { Boost } from "../src/Boost/Boost.aggregate.ts";
import { BoostId } from "../src/Boost/Boost.id.ts";
import { MemoryBoostIndex } from "../src/Boost/BoostIndex.ts";
import type { Order } from "../src/Boost/BoostState.ts";
import type { Budget } from "../src/Boost/Budget.ts";
import { type Allowance, CurrentAllowance } from "../src/Boost/CurrentAllowance.context.ts";
import { BoostRequested, RequestBoost, SpendCommitted } from "../src/Boost/RequestBoost.command.ts";
import { SpendingAllowed } from "../src/Ceiling/AllowSpending.command.ts";
import { Ceiling } from "../src/Ceiling/Ceiling.aggregate.ts";
import { Month } from "../src/Ceiling/Month.ts";
import { CurrentModes } from "../src/CurrentModes.context.ts";
import { type Modes, modesOf } from "../src/Mode.ts";
import { Currency } from "../src/Money.ts";
import { NetworkAccountId } from "../src/Network.ts";
import { type Gate, MemoryGate } from "../src/Placement/Gate.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { Posts, PostsUnavailable } from "../src/Placement/Posts.external.ts";
import { fixedSettings } from "../src/Placement/Settings.ts";
import { MemoryInsights } from "../src/Reads/Insights.ts";
import { TimeZone } from "../src/TimeZone.ts";

// Synthetic ids and amounts only.

/** The ads' port, recording what it is told in `told`. */
export const announcing = (told: Array<Fact>) =>
  Layer.succeed(
    Announcements,
    Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
  );

export const spendMeta: Modes = modesOf({ meta: "spend", google: "read" });

/** The story runner, on a server that spends on Meta, with the network and publishing answered by each story. */
export const storyWith = (
  modes: Partial<Modes> = spendMeta,
  told: Array<Fact> = [],
  gate: Layer.Layer<Gate> = MemoryGate,
) =>
  Story.make(Ads, {
    layer: AdsHandlers.pipe(
      Layer.provide(
        Layer.mergeAll(
          gate,
          fixedSettings(modesOf(modes)),
          MemoryInsights,
          MemoryAccountIndex,
          MemoryBoostIndex,
          announcing(told),
        ),
      ),
    ),
    stub: [Network, Posts],
  });
export const story = storyWith();

export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const owner = UserId.make("user-owner");

export const metaAccount = NetworkAccountId.make("meta:1001");
export const adAccountId = adAccountIdOf(ws, metaAccount);
export const otherAdAccountId = adAccountIdOf(otherWs, metaAccount);
export const adAccount = AdAccount.ref(adAccountId);
export const otherAdAccount = AdAccount.ref(otherAdAccountId);
export const ceiling = Ceiling.ref(metaAccount);
export const connectionId = ConnectionId.make("connection-1");

export const eur = Currency.make("EUR");
export const usd = Currency.make("USD");
export const paris = TimeZone.make("Europe/Paris");
export const euros = (amount: number) => ({ amount, currency: eur });

export const at = (iso: string) => DateTime.makeUnsafe(iso);
export const month = (m: string) => Month.make(m);

export const ownerPermissions = ["ads:read", "ads:manage", "ads:spend", "ads:authorize"];
export const adminPermissions = ["ads:read", "ads:manage", "ads:spend"];
export const editorPermissions = ["ads:read"];

const session: Credential = { _tag: "Session", secondFactor: false };

/** A member of `ws` (or `workspace`) in their own session, unless another credential is named. */
export const as = (
  permissions: ReadonlyArray<string>,
  via: Credential = session,
  workspace: string = ws,
  userId: string = owner,
) => Story.provide(CurrentActor, member(workspace, permissions, userId, via));

/** What the operator turned on, for the commands that follow. */
export const modes = (value: Partial<Modes> = spendMeta) =>
  Story.provide(CurrentModes, modesOf(value));

/** Where billing has the workspace's managed ads, for the boosts that follow: room left, unless told. */
export const allowance = (value: Allowance = { paused: null }) =>
  Story.provide(CurrentAllowance, value);

export const connected = (workspaceId = ws, currency = eur) =>
  AdAccountConnected.make({
    workspaceId,
    connectionId,
    connectedBy: owner,
    name: "Synthetic ads",
    currency,
    timeZone: paris,
    status: "active",
  });

export const allowed = (amount: number, workspaceId = ws) =>
  SpendingAllowed.make({ workspaceId, ceiling: euros(amount), by: owner });

export const boostId = (n: number) => BoostId.make(`boost-${n}`);
export const boost = (n: number) => Boost.ref(boostId(n));
export const postId = PostId.make("post-1");
export const targetId = PostTargetId.make("target-1");

const france = { countries: ["FR"], ageMin: 18, ageMax: 65 };
const canada = { countries: ["CA"], ageMin: 18, ageMax: 65 };

/** A boost of the post, lifetime budget `amount`, from `from` to `to`, to people in Canada. */
export const request = (
  n: number,
  amount: number,
  from = "2026-12-01T09:00:00Z",
  to = "2026-12-08T09:00:00Z",
  budget: Budget = { _tag: "Lifetime", amount },
) =>
  RequestBoost.make({
    boostId: boostId(n),
    adAccountId,
    postId,
    targetId,
    budget,
    currency: eur,
    startsAt: at(from),
    endsAt: at(to),
    targeting: canada,
    specialAdCategory: "none",
    beneficiary: null,
    payer: null,
  });

export const toFrance = (command: RequestBoost, beneficiary: string | null, payer: string | null) =>
  RequestBoost.make({
    boostId: command.boostId,
    adAccountId: command.adAccountId,
    postId: command.postId,
    targetId: command.targetId,
    budget: command.budget,
    currency: command.currency,
    startsAt: command.startsAt,
    endsAt: command.endsAt,
    targeting: france,
    specialAdCategory: command.specialAdCategory,
    beneficiary,
    payer,
  });

export const orderOf = (
  command: RequestBoost,
  months: ReadonlyArray<string>,
  startsAt = command.startsAt,
): Order => ({
  workspaceId: ws,
  adAccountId: command.adAccountId,
  postId: command.postId,
  targetId: command.targetId,
  budget: command.budget,
  currency: command.currency,
  startsAt: startsAt ?? at("2026-12-01T09:00:00Z"),
  endsAt: command.endsAt,
  months: months.map(month),
  targeting: command.targeting,
  beneficiary: command.beneficiary,
  payer: command.payer,
  requestedBy: `user:${owner}`,
  timeZone: paris,
});

/** What a boost's request records on the boost. */
export const requested = (
  command: RequestBoost,
  committed: number,
  months: ReadonlyArray<string> = ["2026-12"],
) => BoostRequested.make({ order: orderOf(command, months), committed });

/** What a boost's request records on the ceiling. */
export const committed = (
  n: number,
  amount: number,
  months: ReadonlyArray<string> = ["2026-12"],
  workspaceId = ws,
) =>
  SpendCommitted.make({
    boostId: boostId(n),
    workspaceId,
    months: months.map(month),
    committed: amount,
  });

/** Publishing could not answer the placement's hold: the placement waits a minute, and the story moves on. */
export const holdPutOff = (n = 1) =>
  [
    Story.call(Posts.hold, { boostId: boostId(n) }),
    Story.fail(Posts.hold, PostsUnavailable.make()),
  ] as const;

/** Now, as stories begin: a day before December's boosts. */
export const now = "2026-11-30T09:00:00Z";
