import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MentionId } from "../src/Mention/Mention.id.ts";
import type { MentionFact } from "../src/Mention/MentionStore.ts";
import {
  ForgetSocialAccount,
  SocialAccountGone,
} from "../src/SocialAccount/ForgetSocialAccount.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { at, makeStory, otherWs, ws } from "./fixtures.ts";

const noon = "2026-12-05T12:00:00Z";
const igAccount = SocialAccountId.make("social-account-ig");
const fbAccount = SocialAccountId.make("social-account-fb");
const otherAccount = SocialAccountId.make("social-account-other");

const mentionFact = (overrides: Partial<MentionFact> = {}): MentionFact => ({
  mentionId: MentionId.make(`${igAccount}/media-1`),
  workspaceId: ws,
  socialAccountId: igAccount,
  platform: "instagram",
  platformMentionId: "media-1",
  kind: "media",
  mediaId: "media-1",
  commentId: null,
  author: { platformId: "author-1", handle: "@synthetic_creator", displayName: null },
  text: "Shoutout to @peal!",
  permalink: "https://instagram.test/p/media-1",
  mentionedAt: at(noon),
  receivedAt: at(noon),
  repliedAt: null,
  lastReplyId: null,
  ...overrides,
});

describe("mentions: social account departure and workspace erasure", () => {
  it.effect(
    "forgetting a social account removes only that account's mentions, while EraseWorkspace wipes every workspace mention",
    () => {
      const { story, memory } = makeStory();
      const igMention = mentionFact();
      const fbMention = mentionFact({
        mentionId: MentionId.make(`${fbAccount}/post-1`),
        socialAccountId: fbAccount,
        platform: "facebook",
        platformMentionId: "post-1",
        kind: "post",
        mediaId: "post-1",
      });
      const otherMention = mentionFact({
        mentionId: MentionId.make(`${otherAccount}/media-other`),
        workspaceId: otherWs,
        socialAccountId: otherAccount,
        platformMentionId: "media-other",
        mediaId: "media-other",
      });
      memory.mentions.set(igMention.mentionId, igMention);
      memory.mentions.set(fbMention.mentionId, fbMention);
      memory.mentions.set(otherMention.mentionId, otherMention);

      return story(
        Story.clock(noon),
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
            expect(memory.mentionCalls).toContain(`forgetSocialAccount:${igAccount}`);
            expect(memory.mentionCalls).toContain(`removeWorkspace:${ws}`);
            expect([...memory.mentions.keys()]).toEqual([otherMention.mentionId]);
          }),
        ),
      );
    },
  );
});
