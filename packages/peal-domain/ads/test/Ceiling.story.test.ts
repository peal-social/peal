import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdAccount } from "../src/AdAccount/AdAccount.aggregate.ts";
import { adAccountIdOf } from "../src/AdAccount/AdAccount.id.ts";
import { AdAccountNotFound } from "../src/AdAccount/AdAccountNotFound.rejection.ts";
import { AdsUnavailable, ConnectAdAccount } from "../src/AdAccount/ConnectAdAccount.command.ts";
import {
  AdAccountDisconnected,
  DisconnectAdAccount,
} from "../src/AdAccount/DisconnectAdAccount.command.ts";
import {
  AccountFactsRecorded,
  RecordAccountFacts,
} from "../src/AdAccount/RecordAccountFacts.command.ts";
import { AdjustCommitment } from "../src/Ceiling/AdjustCommitment.command.ts";
import {
  AllowSpending,
  CeilingEmpty,
  HeldElsewhere,
} from "../src/Ceiling/AllowSpending.command.ts";
import { BoostsRunning } from "../src/Ceiling/BoostsRunning.rejection.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { SpendingStopped } from "../src/Ceiling/SpendingStopped.event.ts";
import { StopSpending } from "../src/Ceiling/StopSpending.command.ts";
import { CurrencyMismatch } from "../src/CurrencyMismatch.rejection.ts";
import { NetworkAccountId } from "../src/Network.ts";
import { SpendingUnavailable } from "../src/SpendingUnavailable.rejection.ts";
import {
  adAccount,
  adAccountId,
  adminPermissions,
  allowed,
  as,
  boostId,
  ceiling,
  committed,
  connected,
  connectionId,
  eur,
  euros,
  metaAccount,
  modes,
  otherAdAccount,
  otherAdAccountId,
  otherWs,
  owner,
  ownerPermissions,
  paris,
  story,
  usd,
} from "./fixtures.ts";

const googleAccountId = adAccountIdOf(
  WorkspaceId.make("ws-1"),
  NetworkAccountId.make("google:2002"),
);

const connect = (adAccount = adAccountId) =>
  ConnectAdAccount.make({
    adAccountId: adAccount,
    connectionId,
    connectedBy: owner,
    name: "Synthetic ads",
    currency: eur,
    timeZone: paris,
    status: "active",
  });

describe("an ad account is connected from what its network listed", () => {
  it.effect(
    "connecting records it with its currency, zone and status; connecting it again records nothing",
    () =>
      story(
        modes(),
        Story.when(connect()),
        Story.then(adAccount, connected()),
        Story.when(connect()),
        Story.then(adAccount),
      ),
  );

  it.effect("a network the operator left off is refused; a read-only network connects", () =>
    story(
      modes({ meta: "off", google: "read" }),
      Story.when(connect()),
      Story.rejected(AdsUnavailable.make({ network: "meta" })),
      Story.when(connect(googleAccountId)),
      Story.then(AdAccount.ref(googleAccountId), connected()),
    ),
  );

  it.effect("what the network says of it later is recorded only when it changed", () =>
    story(
      Story.given(adAccount, connected()),
      Story.when(RecordAccountFacts.make({ adAccountId, name: "Synthetic ads", status: "active" })),
      Story.then(adAccount),
      Story.when(
        RecordAccountFacts.make({ adAccountId, name: "Synthetic ads", status: "disabled" }),
      ),
      Story.then(
        adAccount,
        AccountFactsRecorded.make({ name: "Synthetic ads", status: "disabled" }),
      ),
    ),
  );
});

describe("an owner allows an account to spend, up to a monthly ceiling", () => {
  it.effect(
    "an owner in person allows it, then lowers the ceiling, even under running boosts",
    () =>
      story(
        Story.given(adAccount, connected()),
        as(ownerPermissions),
        modes(),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(10000) })),
        Story.then(ceiling, allowed(10_000)),
        Story.replied({ ceiling: euros(10_000) }),
        Story.given(ceiling, committed(1, 8_000)),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(5000) })),
        Story.then(ceiling, allowed(5_000)),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(5000) })),
        Story.then(ceiling),
        Story.replied({ ceiling: euros(5_000) }),
      ),
  );

  it.effect(
    "only an owner, and only in person: not an admin, a key or staff acting as the owner",
    () =>
      story(
        Story.given(adAccount, connected()),
        as(adminPermissions),
        modes(),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(10000) })),
        Story.rejected(MissingPermission.make({ permission: "ads:authorize" })),
        as(ownerPermissions, { _tag: "ApiKey", keyId: "key-synthetic" }),
        modes(),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(10000) })),
        Story.rejected(PersonRequired.make()),
        as(ownerPermissions, {
          _tag: "Session",
          secondFactor: false,
          impersonatedBy: UserId.make("staff-1"),
        }),
        modes(),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(10000) })),
        Story.rejected(PersonRequired.make()),
        Story.then(ceiling),
      ),
  );

  it.effect("a ceiling in another currency than the account's is refused, never converted", () =>
    story(
      Story.given(adAccount, connected()),
      as(ownerPermissions),
      modes(),
      Story.when(AllowSpending.make({ adAccountId, ceiling: { amount: 10000, currency: usd } })),
      Story.rejected(CurrencyMismatch.make({ expected: eur, given: usd })),
    ),
  );

  it.effect("a ceiling of nothing is refused: stopping spending says that", () =>
    story(
      Story.given(adAccount, connected()),
      as(ownerPermissions),
      modes(),
      Story.when(AllowSpending.make({ adAccountId, ceiling: euros(0) })),
      Story.rejected(CeilingEmpty.make()),
    ),
  );

  it.effect(
    "on a server that does not spend on the network, or an account not connected, it is refused",
    () =>
      story(
        Story.given(adAccount, connected()),
        as(ownerPermissions),
        modes({ meta: "read", google: "read" }),
        Story.when(AllowSpending.make({ adAccountId, ceiling: euros(10000) })),
        Story.rejected(SpendingUnavailable.make({ network: "meta" })),
        as(ownerPermissions, { _tag: "Session", secondFactor: false }, otherWs),
        modes(),
        Story.when(AllowSpending.make({ adAccountId: otherAdAccountId, ceiling: euros(10000) })),
        Story.rejected(AdAccountNotFound.make({ adAccountId: otherAdAccountId })),
      ),
  );

  it.effect(
    "one ceiling per network account: a second workspace connecting the same account cannot set its own",
    () =>
      story(
        Story.given(adAccount, connected()),
        Story.given(otherAdAccount, connected(otherWs)),
        Story.given(ceiling, allowed(10_000)),
        as(ownerPermissions, { _tag: "Session", secondFactor: false }, otherWs),
        modes(),
        Story.when(AllowSpending.make({ adAccountId: otherAdAccountId, ceiling: euros(50000) })),
        Story.rejected(HeldElsewhere.make()),
        Story.then(ceiling),
      ),
  );
});

describe("spending stops", () => {
  it.effect("an owner stops it once no boost spends or may", () =>
    story(
      Story.given(adAccount, connected()),
      Story.given(ceiling, allowed(10_000), committed(1, 4_000)),
      as(ownerPermissions),
      Story.when(StopSpending.make({ adAccountId })),
      Story.rejected(BoostsRunning.make()),
      Story.given(
        ceiling,
        CommitmentAdjusted.make({ boostId: boostId(1), committed: 4000, standing: "paused" }),
      ),
      Story.when(StopSpending.make({ adAccountId })),
      Story.then(ceiling, SpendingStopped.make({ cause: "owner" })),
      Story.when(StopSpending.make({ adAccountId })),
      Story.then(ceiling),
    ),
  );

  it.effect("only an owner in person stops it", () =>
    story(
      Story.given(adAccount, connected()),
      Story.given(ceiling, allowed(10_000)),
      as(adminPermissions),
      Story.when(StopSpending.make({ adAccountId })),
      Story.rejected(MissingPermission.make({ permission: "ads:authorize" })),
      as(ownerPermissions, { _tag: "ApiKey", keyId: "key-synthetic" }),
      Story.when(StopSpending.make({ adAccountId })),
      Story.rejected(PersonRequired.make()),
    ),
  );
});

describe("an account is disconnected", () => {
  it.effect(
    "refused while a boost of the workspace runs, may run or is paused; then spending stops with it, and what was committed stays",
    () =>
      story(
        Story.given(adAccount, connected()),
        Story.given(ceiling, allowed(10_000), committed(1, 4_000)),
        as(adminPermissions),
        Story.when(DisconnectAdAccount.make({ adAccountId })),
        Story.rejected(BoostsRunning.make()),
        Story.given(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 4000, standing: "paused" }),
        ),
        Story.when(DisconnectAdAccount.make({ adAccountId })),
        Story.rejected(BoostsRunning.make()),
        Story.given(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 4000, standing: "closed" }),
        ),
        Story.when(DisconnectAdAccount.make({ adAccountId })),
        Story.then(adAccount, AdAccountDisconnected.make({ workspaceId: connected().workspaceId })),
        Story.then(ceiling, SpendingStopped.make({ cause: "disconnected" })),
        Story.state(
          ceiling,
          (s) => s.commitments.length === 1 && s.commitments[0]?.committed === 4_000,
        ),
      ),
  );

  it.effect(
    "another workspace's boosts on the same network account do not hold this workspace's disconnection",
    () =>
      story(
        Story.given(adAccount, connected()),
        Story.given(ceiling, allowed(10_000, otherWs), committed(1, 4_000, ["2026-12"], otherWs)),
        as(adminPermissions),
        Story.when(DisconnectAdAccount.make({ adAccountId })),
        Story.then(adAccount, AdAccountDisconnected.make({ workspaceId: connected().workspaceId })),
        Story.then(ceiling),
      ),
  );

  it.effect("needs ads:manage, and a connected account", () =>
    story(
      Story.given(adAccount, connected()),
      as(["ads:read"]),
      Story.when(DisconnectAdAccount.make({ adAccountId })),
      Story.rejected(MissingPermission.make({ permission: "ads:manage" })),
      as(adminPermissions, { _tag: "Session", secondFactor: false }, otherWs),
      Story.when(DisconnectAdAccount.make({ adAccountId: otherAdAccountId })),
      Story.rejected(AdAccountNotFound.make({ adAccountId: otherAdAccountId })),
    ),
  );
});

describe("a commitment follows its boost", () => {
  it.effect("it only goes down, and a closed one never reopens", () =>
    story(
      Story.given(ceiling, allowed(10_000), committed(1, 4_000)),
      Story.when(
        AdjustCommitment.make({
          networkAccountId: metaAccount,
          boostId: boostId(1),
          committed: 9000,
          standing: "open",
        }),
      ),
      Story.then(ceiling),
      Story.when(
        AdjustCommitment.make({
          networkAccountId: metaAccount,
          boostId: boostId(1),
          committed: 1000,
          standing: "closed",
        }),
      ),
      Story.then(
        ceiling,
        CommitmentAdjusted.make({ boostId: boostId(1), committed: 1000, standing: "closed" }),
      ),
      Story.when(
        AdjustCommitment.make({
          networkAccountId: metaAccount,
          boostId: boostId(1),
          committed: 0,
          standing: "open",
        }),
      ),
      Story.then(ceiling),
      Story.when(
        AdjustCommitment.make({
          networkAccountId: metaAccount,
          boostId: boostId(2),
          committed: 0,
          standing: "closed",
        }),
      ),
      Story.then(ceiling),
    ),
  );
});
