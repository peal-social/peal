import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ContactId } from "../src/Contact/Contact.id.ts";
import { CustomFieldId } from "../src/Contact/CustomField.id.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import { Conversations } from "../src/Conversation/Conversations.query.ts";
import {
  ForgetSocialAccount,
  SocialAccountGone,
} from "../src/SocialAccount/ForgetSocialAccount.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { as, at, makeStory, otherWs, ws } from "./fixtures.ts";

const noon = "2026-12-05T12:00:00Z";
const igAccount = SocialAccountId.make("social-account-crm-ig");
const otherAccount = SocialAccountId.make("social-account-crm-other");

describe("contacts CRM: conversation tag filter, account departure, and workspace erasure", () => {
  it.effect(
    "filters Conversations query by linked contact tags, removes account channels on departure, and wipes contacts & custom fields on EraseWorkspace",
    () => {
      const { story, memory } = makeStory();
      const vipContactId = ContactId.make("cnt-vip-1");
      const regularContactId = ContactId.make("cnt-reg-2");
      const otherContactId = ContactId.make("cnt-other-3");
      const fieldId = CustomFieldId.make("fld-tier");

      memory.contacts.contacts.set(vipContactId, {
        contactId: vipContactId,
        workspaceId: ws,
        displayName: "Claire VIP",
        email: "claire@example.test",
        phone: null,
        notes: null,
        tags: ["vip", "enterprise"],
        isSubscribed: true,
        channels: [
          {
            platform: "instagram",
            platformUserId: "ig-user-vip",
            socialAccountId: igAccount,
            handle: "@claire_vip",
            displayName: "Claire VIP",
            linkedAt: at(noon),
          },
        ],
        fields: { tier: "gold" },
        lastInteractionAt: at(noon),
        createdAt: at(noon),
        updatedAt: at(noon),
      });
      memory.contacts.contacts.set(regularContactId, {
        contactId: regularContactId,
        workspaceId: ws,
        displayName: "Hugo Regular",
        email: null,
        phone: null,
        notes: null,
        tags: ["newsletter"],
        isSubscribed: false,
        channels: [
          {
            platform: "instagram",
            platformUserId: "ig-user-reg",
            socialAccountId: igAccount,
            handle: "@hugo_reg",
            displayName: "Hugo Regular",
            linkedAt: at(noon),
          },
        ],
        fields: {},
        lastInteractionAt: at(noon),
        createdAt: at(noon),
        updatedAt: at(noon),
      });
      memory.contacts.contacts.set(otherContactId, {
        contactId: otherContactId,
        workspaceId: otherWs,
        displayName: "Other Workspace Contact",
        email: null,
        phone: null,
        notes: null,
        tags: ["vip"],
        isSubscribed: true,
        channels: [],
        fields: {},
        lastInteractionAt: at(noon),
        createdAt: at(noon),
        updatedAt: at(noon),
      });
      memory.contacts.customFields.set(fieldId, {
        fieldId,
        workspaceId: ws,
        name: "Tier",
        slug: "tier",
        type: "select",
        description: null,
        options: ["silver", "gold"],
        createdAt: at(noon),
        updatedAt: at(noon),
      });

      const vipConvId = ConversationId.make(`${igAccount}/conv-vip`);
      const regConvId = ConversationId.make(`${igAccount}/conv-reg`);
      memory.conversations.conversations.set(vipConvId, {
        conversationId: vipConvId,
        workspaceId: ws,
        socialAccountId: igAccount,
        platform: "instagram",
        platformConversationId: "conv-vip",
        participants: [{ platformId: "ig-user-vip", handle: "@claire_vip", displayName: "Claire" }],
        request: false,
        revision: "r1",
        lastMessageAt: at(noon),
        lastFromOthersAt: at(noon),
        unlistedAt: null,
      });
      memory.conversations.conversations.set(regConvId, {
        conversationId: regConvId,
        workspaceId: ws,
        socialAccountId: igAccount,
        platform: "instagram",
        platformConversationId: "conv-reg",
        participants: [{ platformId: "ig-user-reg", handle: "@hugo_reg", displayName: "Hugo" }],
        request: false,
        revision: "r2",
        lastMessageAt: at(noon),
        lastFromOthersAt: at(noon),
        unlistedAt: null,
      });

      return story(
        Story.clock(noon),
        as(["messages:read"]),
        Story.query(Conversations, { tags: ["VIP"] }, (page) => {
          expect(page.entries.map((c) => c.conversationId)).toEqual([vipConvId]);
        }),
        Story.query(Conversations, { tags: ["nonexistent"] }, (page) => {
          expect(page.entries).toEqual([]);
        }),
        Story.when(ForgetSocialAccount.make({ socialAccountId: igAccount })),
        Story.then(
          SocialAccount.ref(igAccount),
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
            expect(memory.contactCalls).toContain(`forgetSocialAccount:${igAccount}`);
            expect(memory.contactCalls).toContain(`removeWorkspace:${ws}`);
            expect([...memory.contacts.contacts.keys()]).toEqual([otherContactId]);
            expect(memory.contacts.customFields.size).toBe(0);
            expect(otherAccount).toBeDefined();
          }),
        ),
      );
    },
  );
});
