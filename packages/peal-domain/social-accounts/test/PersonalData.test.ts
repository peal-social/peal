import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Entry } from "../src/Account/Roster.view.ts";
import { type AccountCopy, memoryPersonalData, PersonalData } from "../src/PersonalData.ts";

// The social accounts' part of a person's copy of their data: the accounts
// of the workspaces they alone belong to, never a token. Synthetic.

const alone = WorkspaceId.make("ws-alone");
const shared = WorkspaceId.make("ws-shared");

const account = (id: string, workspaceId: WorkspaceId): AccountCopy => ({
  workspaceId,
  socialAccountId: SocialAccountId.make(id),
  account: Schema.decodeUnknownSync(Entry)({
    platform: "mastodon",
    login: null,
    handle: `@${id}@fake.invalid`,
    displayName: null,
    avatarUrl: null,
    label: null,
    status: "active",
    reconnectNeeded: false,
    tokenExpiresAt: null,
    tokenRenews: true,
    connectedAt: null,
  }),
});

describe("the social accounts' part of a person's copy", () => {
  it.effect("the accounts of their own workspace, none of a shared one", () =>
    Effect.gen(function* () {
      const port = yield* PersonalData;
      const { accounts } = yield* port.of({
        userId: UserId.make("user-copy"),
        workspaces: [
          { workspaceId: alone, alone: true },
          { workspaceId: shared, alone: false },
        ],
      });
      assert.deepStrictEqual(
        accounts.map(({ socialAccountId }) => socialAccountId),
        ["mine"],
      );
    }).pipe(Effect.provide(memoryPersonalData([account("mine", alone), account("teams", shared)]))),
  );
});
