import { describe, expect, it } from "@effect/vitest";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { unreadNow } from "#inbox/unread.ts";

import { at, conversation } from "./fixtures.ts";

const outboxReadAt = (readAt: string | null) => ({
  _tag: "Known" as const,
  lastActivityAt: at("2026-11-10T09:00:00Z"),
  messages: [],
  readAt: readAt === null ? null : at(readAt),
  socialAccountId: SocialAccountId.make(conversation.socialAccountId),
  workspaceId: WorkspaceId.make("ws-1"),
});

describe("whether an open conversation is unread", () => {
  it("is read once its outbox says a member read it after others last wrote, before the list catches up", () => {
    expect([
      unreadNow(conversation, outboxReadAt("2026-11-10T08:05:00Z")),
      unreadNow(conversation, outboxReadAt("2026-11-10T07:00:00Z")),
      unreadNow(conversation, outboxReadAt(null)),
      unreadNow(conversation, { _tag: "Absent" }),
      unreadNow(conversation, null),
      unreadNow({ ...conversation, unread: false }, outboxReadAt(null)),
    ]).toStrictEqual([false, true, true, true, true, false]);
  });
});
