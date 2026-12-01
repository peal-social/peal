import { Schema } from "effect";
import { maxKeywords } from "peal-domain-inbox/Automation/Keywords";
import type { Scope } from "peal-domain-inbox/Automation/Trigger";
import {
  automationSupport,
  Platform as InboxPlatform,
} from "peal-domain-inbox/Platform";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import type { Channel } from "#channels/accounts.ts";

// A comment rule, as the form writes it and the inbox model takes it: an
// automation on one channel's posts (`Scope`'s `SocialAccount`), its
// keywords and its public reply. The model has no private message in a
// rule.

/** What the form holds while a member writes a rule. */
export interface CommentRuleDraft {
  readonly channelId: string;
  /** Comma-separated, as a member types them. */
  readonly keywords: string;
  readonly reply: string;
}

export const freshCommentRule: CommentRuleDraft = {
  channelId: "",
  keywords: "",
  reply: "",
};

/** What `StartAutomation` is sent, but for its ids. */
export interface AutomationRequest {
  readonly scope: Scope;
  readonly keywords: readonly string[];
  readonly reply: string;
}

const isInboxPlatform = Schema.is(InboxPlatform);

/** What the inbox model says of rules on a platform: they answer, the platform has no comments Peal reads, or its rules forbid it. */
export const ruleSupportOn = (
  platform: string
): "available" | "noApi" | "notAllowed" =>
  isInboxPlatform(platform) ? automationSupport[platform] : "noApi";

/** The platforms where rules answer, in the model's order. */
export const answeringPlatforms = (): readonly InboxPlatform[] =>
  InboxPlatform.literals.filter(
    (platform) => automationSupport[platform] === "available"
  );

/**
 * The channels a rule may start on: those that are on and connected, on
 * a platform where rules answer. The model still says when one cannot.
 */
export const ruleChannelsOf = <C extends Pick<Channel, "platform" | "status">>(
  channels: readonly C[]
): readonly C[] =>
  channels.filter(
    ({ platform, status }) =>
      status === "active" && ruleSupportOn(platform) === "available"
  );

/** A channel a rule could answer on but for its state, and its fix. */
export interface HeldChannel<C> {
  readonly channel: C;
  /** Turned off (`off`: turn it back on), or to connect again. */
  readonly fix: "off" | "reconnect";
}

/**
 * The channels on a platform where rules answer that `ruleChannelsOf`
 * leaves out for their state alone, each with what brings it back.
 */
export const heldChannelsOf = <C extends Pick<Channel, "platform" | "status">>(
  channels: readonly C[]
): readonly HeldChannel<C>[] =>
  channels.flatMap((channel) => {
    if (
      ruleSupportOn(channel.platform) !== "available" ||
      channel.status === "active" ||
      channel.status === "pending"
    ) {
      return [];
    }

    return [
      {
        channel,
        fix: channel.status === "disabled" ? "off" : "reconnect",
      } as const,
    ];
  });

/** The keywords a member typed, comma-separated, each trimmed. */
export const keywordsTyped = (typed: string): readonly string[] =>
  typed.split(",").flatMap((keyword) => {
    const kept = keyword.trim();

    return kept.length > 0 ? [kept] : [];
  });

/** The request the form sends, or what it still lacks. */
export type RuleRequest =
  | { readonly _tag: "Ready"; readonly request: AutomationRequest }
  | {
      readonly _tag: "Missing";
      readonly field: "channel" | "keywords" | "reply";
    };

/**
 * The request the form sends, or why not: no channel (`channel`), no
 * keyword or too many (`keywords`), no reply (`reply`). The model checks
 * the rest.
 */
export const commentRuleRequestOf = (draft: CommentRuleDraft): RuleRequest => {
  const keywords = keywordsTyped(draft.keywords);

  if (draft.channelId.length === 0) {
    return { _tag: "Missing", field: "channel" };
  }

  if (keywords.length === 0 || keywords.length > maxKeywords) {
    return { _tag: "Missing", field: "keywords" };
  }

  if (draft.reply.trim().length === 0) {
    return { _tag: "Missing", field: "reply" };
  }

  return {
    _tag: "Ready",
    request: {
      keywords,
      reply: draft.reply.trim(),
      scope: {
        _tag: "SocialAccount",
        socialAccountId: SocialAccountId.make(draft.channelId),
      },
    },
  };
};
