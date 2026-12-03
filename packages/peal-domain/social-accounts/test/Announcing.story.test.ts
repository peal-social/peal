import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MemoryAccountIndex } from "../src/Account/AccountIndex.ts";
import { AccountDisabled, DisableAccount } from "../src/Account/DisableAccount.command.ts";
import { Allowance } from "../src/Allowance.external.ts";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { SocialAccounts, SocialAccountsHandlers } from "../src/SocialAccounts.model.ts";
import { RejectToken, TokenRejected } from "../src/Token/RejectToken.command.ts";
import { Tokens } from "../src/Tokens.external.ts";
import { a1, account1, as, claim1, connectNow, connector, ws } from "./fixtures.ts";

// What the other models hear of a social account's life, through the
// `Announcements` port, recorded as the server would send it. Synthetic ids only.

const recording = () => {
  const told: Array<Fact> = [];
  const story = Story.make(SocialAccounts, {
    layer: SocialAccountsHandlers.pipe(
      Layer.provide(MemoryAccountIndex),
      Layer.provide(
        Layer.succeed(
          Announcements,
          Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
        ),
      ),
    ),
    stub: [Allowance, Tokens],
  });
  return { told, story };
};

describe("a social account's life, told to the models that hear of it", () => {
  it.effect(
    "connected, refused by its platform, then turned off: each fact told once, keyed by its event",
    () => {
      const { told, story } = recording();
      return story(
        ...connectNow(),
        Story.when(
          RejectToken.make({ accountId: a1, generation: 1, cause: "tokenRefused", issuedAt: null }),
        ),
        Story.then(
          account1,
          TokenRejected.make({
            workspaceId: ws,
            platform: "mastodon",
            generation: 1,
            cause: "tokenRefused",
            disabled: false,
          }),
        ),
        // The same report again records nothing, so nothing more is told.
        Story.when(
          RejectToken.make({ accountId: a1, generation: 1, cause: "tokenRefused", issuedAt: null }),
        ),
        Story.then(account1),
        as(ws, [...connector, "social-accounts:manage"]),
        Story.when(DisableAccount.make({ accountId: a1 })),
        Story.then(account1, AccountDisabled.make({ workspaceId: ws, platform: "mastodon" })),
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assert.deepStrictEqual(
              told.map((fact) => fact._tag),
              ["Connected", "ReconnectNeeded", "Disabled"],
            );
            const [connected, refused] = told;
            assert.strictEqual(connected?._tag === "Connected" && connected.claim, claim1);
            assert.strictEqual(connected?._tag === "Connected" && connected.reconnected, false);
            assert.strictEqual(
              refused?._tag === "ReconnectNeeded" && refused.cause,
              "tokenRefused",
            );
            assert.ok(told.every((fact) => fact.workspaceId === ws && fact.socialAccountId === a1));
            assert.strictEqual(new Set(told.map((fact) => fact.eventId)).size, 3);
            assert.ok(told.every((fact) => fact.eventId.startsWith(`Account/${a1}:`)));
          }),
        ),
      );
    },
  );
});
