import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Accounts } from "../src/AdAccount/Accounts.query.ts";
import { AdAccountDisconnected } from "../src/AdAccount/DisconnectAdAccount.command.ts";
import { AccountFactsRecorded } from "../src/AdAccount/RecordAccountFacts.command.ts";
import { BoostFailed } from "../src/Boost/BoostFailed.event.ts";
import { Boosts, InvalidCursor } from "../src/Boost/Boosts.query.ts";
import { BoostStopped } from "../src/Boost/StopBoost.command.ts";
import { BoostStarted } from "../src/Placement/EndCall.command.ts";
import {
  adAccount,
  adAccountId,
  as,
  boost,
  boostId,
  connected,
  connectionId,
  editorPermissions,
  metaAccount,
  now,
  otherWs,
  request,
  requested,
  story,
  ws,
} from "./fixtures.ts";

const elsewhere = { _tag: "Session", secondFactor: false } as const;

describe("a workspace lists its ad accounts", () => {
  it.effect(
    "a member with ads:read lists the connected accounts, as the network last named them",
    () =>
      story(
        Story.clock(now),
        Story.given(
          adAccount,
          connected(),
          AccountFactsRecorded.make({ name: "Synthetic ads renamed", status: "active" }),
        ),
        as(editorPermissions),
        Story.query(Accounts, {}, [
          {
            adAccountId,
            workspaceId: ws,
            networkAccountId: metaAccount,
            connectionId,
            name: "Synthetic ads renamed",
            connected: true,
            // Not read from its network yet.
            spendCap: null,
            amountSpent: null,
            readAt: null,
          },
        ]),
      ),
  );

  it.effect("another workspace sees none of them, and a disconnected account leaves the list", () =>
    story(
      Story.clock(now),
      Story.given(adAccount, connected()),
      as(editorPermissions, elsewhere, otherWs),
      Story.query(Accounts, {}, []),
      Story.given(adAccount, AdAccountDisconnected.make({ workspaceId: ws })),
      as(editorPermissions),
      Story.query(Accounts, {}, []),
    ),
  );

  it.effect("a member without ads:read is refused", () =>
    story(
      Story.clock(now),
      as([]),
      Story.query(Accounts, {}),
      Story.rejected(MissingPermission.make({ permission: "ads:read" })),
    ),
  );
});

describe("a workspace lists its boosts", () => {
  it.effect("newest first, each with where it stands and what it still commits", () =>
    story(
      Story.clock(now),
      Story.given(adAccount, connected()),
      Story.given(boost(1), requested(request(1, 2_000), 2_000), BoostStarted.make()),
      Story.advance("1 minute"),
      Story.given(
        boost(2),
        requested(request(2, 3_000), 3_000),
        BoostFailed.make({ reason: "refused", code: "100" }),
      ),
      Story.advance("1 minute"),
      Story.given(
        boost(3),
        requested(request(3, 4_000), 4_000),
        BoostStarted.make(),
        BoostStopped.make({ committed: 1000 }),
      ),
      as(editorPermissions),
      Story.query(Boosts, {}, [
        { boostId: boostId(3), status: "Stopped", committed: 1_000 },
        { boostId: boostId(2), status: "Failed", committed: 0 },
        { boostId: boostId(1), status: "Active", committed: 2_000, adAccountId },
      ]),
    ),
  );

  it.effect("a page at a time, by the cursor the list gave", () =>
    story(
      Story.clock(now),
      Story.given(boost(1), requested(request(1, 2_000), 2_000)),
      Story.advance("1 minute"),
      Story.given(boost(2), requested(request(2, 2_000), 2_000)),
      as(editorPermissions),
      Story.query(
        Boosts,
        { adAccountId },
        (page) => {
          if (
            page.entries.length !== 1 ||
            page.entries[0]?.boostId !== boostId(2) ||
            page.cursor === null
          ) {
            throw new Error("the first page holds the newest boost and a cursor");
          }
        },
        { take: 1 },
      ),
      Story.query(Boosts, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(InvalidCursor.make()),
    ),
  );

  it.effect("another workspace sees none, and a member without ads:read is refused", () =>
    story(
      Story.clock(now),
      Story.given(boost(1), requested(request(1, 2_000), 2_000)),
      as(editorPermissions, elsewhere, otherWs),
      Story.query(Boosts, {}, []),
      as([]),
      Story.query(Boosts, {}),
      Story.rejected(MissingPermission.make({ permission: "ads:read" })),
    ),
  );
});
