import {
  Bell,
  Bot,
  Building,
  CreditCard,
  Gauge,
  Layers,
  Link,
  ListOrdered,
  LockKeyhole,
  Mail,
  MessageSquare,
  MessagesSquare,
  PenLine,
  Repeat,
  Reply,
  Rss,
  ScrollText,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Tag,
  User,
  Users,
} from "lucide";
import type { IconNode } from "lucide";
import type { Page } from "#shell/navigation.ts";

/**
 * Each settings page's icon in the settings sidebar, one per page and
 * meaning first (DESIGN.md, Settings sidebar, which lists them).
 */
export const settingsPageIcons: Partial<Readonly<Record<Page, IconNode>>> = {
  account: User,
  accountSecurity: Shield,
  agentSettings: Bot,
  assistant: Sparkles,
  auditLog: ScrollText,
  billing: CreditCard,
  channelSets: Layers,
  commentRules: MessagesSquare,
  feeds: Rss,
  followUps: Reply,
  general: Building,
  members: Users,
  messages: MessageSquare,
  notificationSettings: Mail,
  notifications: Bell,
  preferences: SlidersHorizontal,
  queues: ListOrdered,
  recycling: Repeat,
  security: LockKeyhole,
  shortLinks: Link,
  signatures: PenLine,
  tags: Tag,
  usage: Gauge,
};
