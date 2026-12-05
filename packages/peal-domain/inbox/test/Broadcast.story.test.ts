import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { BroadcastId } from "../src/Broadcast/Broadcast.id.ts";
import { ContactId } from "../src/Contact/Contact.id.ts";
import {
  ForgetSocialAccount,
  SocialAccountGone,
} from "../src/SocialAccount/ForgetSocialAccount.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { at, makeStory, otherWs, ws } from "./fixtures.ts";

const noon = "2026-12-05T12:00:00Z";
const waAccount = SocialAccountId.make("social-account-bc-wa");
const igAccount = SocialAccountId.make("social-account-bc-ig");
const otherAccount = SocialAccountId.make("social-account-bc-other");

describe("broadcasts: account departure and workspace erasure", () => {
  it.effect(
    "forgets broadcasts of a departing social account and wipes all broadcasts and recipients on EraseWorkspace",
    () => {
      const { story, memory } = makeStory();
      const waBroadcastId = BroadcastId.make("bc-wa-1");
      const igBroadcastId = BroadcastId.make("bc-ig-2");
      const otherBroadcastId = BroadcastId.make("bc-other-3");
      const contactA = ContactId.make("cnt-bc-a");
      const contactB = ContactId.make("cnt-bc-b");

      memory.broadcasts.broadcasts.set(waBroadcastId, {
        broadcastId: waBroadcastId,
        workspaceId: ws,
        socialAccountId: waAccount,
        platform: "whatsapp",
        name: "WA Launch",
        text: "Hello from WA",
        tags: [],
        status: "draft",
        scheduledAt: null,
        startedAt: null,
        completedAt: null,
        createdAt: at(noon),
        updatedAt: at(noon),
      });
      memory.broadcasts.recipients.set(`${waBroadcastId}\u0000${contactA}`, {
        broadcastId: waBroadcastId,
        workspaceId: ws,
        contactId: contactA,
        platformUserId: "wa-user-a",
        status: "pending",
        failureReason: null,
        platformMessageId: null,
        sentAt: null,
        createdAt: at(noon),
        updatedAt: at(noon),
      });

      memory.broadcasts.broadcasts.set(igBroadcastId, {
        broadcastId: igBroadcastId,
        workspaceId: ws,
        socialAccountId: igAccount,
        platform: "instagram",
        name: "IG Update",
        text: "Hello from IG",
        tags: [],
        status: "scheduled",
        scheduledAt: at("2026-12-06T12:00:00Z"),
        startedAt: null,
        completedAt: null,
        createdAt: at(noon),
        updatedAt: at(noon),
      });
      memory.broadcasts.recipients.set(`${igBroadcastId}\u0000${contactB}`, {
        broadcastId: igBroadcastId,
        workspaceId: ws,
        contactId: contactB,
        platformUserId: "ig-user-b",
        status: "pending",
        failureReason: null,
        platformMessageId: null,
        sentAt: null,
        createdAt: at(noon),
        updatedAt: at(noon),
      });

      memory.broadcasts.broadcasts.set(otherBroadcastId, {
        broadcastId: otherBroadcastId,
        workspaceId: otherWs,
        socialAccountId: otherAccount,
        platform: "whatsapp",
        name: "Other WS Broadcast",
        text: "Untouched",
        tags: [],
        status: "draft",
        scheduledAt: null,
        startedAt: null,
        completedAt: null,
        createdAt: at(noon),
        updatedAt: at(noon),
      });

      return story(
        Story.clock(noon),
        Story.when(ForgetSocialAccount.make({ socialAccountId: waAccount })),
        Story.then(
          SocialAccount.ref(waAccount),
          SocialAccountGone.make({ platform: null, threads: [], automations: [] }),
        ),
        Story.when(EraseWorkspace.make({ workspaceId: ws })),
        Story.then(
          Workspace.ref(ws),
          WorkspaceErased.make({ socialAccounts: [], automations: [] }),
        ),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            expect(memory.broadcastCalls).toContain(`forgetSocialAccount:${waAccount}`);
            expect(memory.broadcastCalls).toContain(`removeWorkspace:${ws}`);
            expect([...memory.broadcasts.broadcasts.keys()]).toEqual([otherBroadcastId]);
            expect(memory.broadcasts.recipients.size).toBe(0);
          }),
        ),
      );
    },
  );
});
