import {
  createIGUserPassThreadControl,
  createIGUserTakeThreadControl,
  createPageMessages,
  createPagePassThreadControl,
  createPageTakeThreadControl,
  getComment,
  getUnifiedThread,
  listPageConversations,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { DmButton, DmRichPayload } from "peal-domain-inbox/Automation/Actions";
import type { FailureReason } from "peal-domain-inbox/Comment/Reply";
import type {
  InboundAttachment,
  MessageAttachmentType,
  MessageButton,
  MessageCard,
  QuickReply,
} from "peal-domain-inbox/Conversation/RichPayload";
import {
  InboxRefused,
  type MessagesRead,
  type PutOff,
  type ReadConversation,
  type ResolvedOutgoingAttachment,
  type Sending,
  type MessageCalls,
  type PrivateReplyCalls,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { form } from "../Exchange.ts";
import type { QuotaLedger } from "../Google/Quota.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import {
  addProof,
  type As,
  decoded,
  exchange,
  type Failed,
  graph,
  type GraphUsage,
  graphVersion,
  IdText,
  instantOf,
  nextCursor,
  Paging,
  refusalOf,
  usageWatch,
  versioned,
} from "./Graph.ts";

// What Facebook Pages' and Instagram's inboxes share: the refusals the
// inbox records, the lookup of a reply a run may have sent, and the
// direct messages (Messenger and Instagram's, through either of
// Instagram's ways in), from Meta's pages read by the old server
// (`engagement/infrastructure/platforms/meta/meta-messages.ts` and
// `meta-private-replies.ts`): the Conversations API lists `/me/conversations`
// (the Page, or the Instagram account, its token says which) and reads a
// conversation's latest messages back; the Send API answers a person with
// `messaging_type: RESPONSE` inside the window their last message opened;
// a private reply answers a comment's author once (`recipient.comment_id`).
// Meta takes no idempotency key: nothing here sends again. A lookup finds
// the account's own message or reply by its text since the call began,
// exactly once, else the outcome stays unconfirmed for a person.

// --- Meta's usage ceilings and pace ------------------------------------------

/**
 * The share of Meta's rate limits (its usage headers, `GraphUsage`) past
 * which an inbox read stops for the run, as the old server's did: a Page's
 * or an account's calls are shared with its publishing, which keeps the
 * rest. A read that stops before it read anything is put off for half an
 * hour, or as long as Meta said; one that read some keeps it, not complete.
 */
export const commentsUsageCeiling = 50;
const usageWait = Duration.minutes(30);

/** One read's watch over Meta's usage headers. */
export const inboxUsage = () => {
  const watch = usageWatch();
  return {
    observe: watch.observe,
    /** Whether the calls so far passed the ceiling. */
    past: () => (watch.seen()?.percent ?? 0) >= commentsUsageCeiling,
    /** The read put off until Meta's limits come back. */
    putOff: Effect.map(DateTime.now, (now): PutOff => {
      const wait = watch.seen()?.waitMillis ?? null;
      return {
        _tag: "PutOff",
        until: DateTime.addDuration(now, wait === null ? usageWait : Duration.millis(wait)),
      };
    }),
  };
};

/** The Conversations API takes "2 calls per second per Facebook Page", and per Instagram account: two calls this far apart. */
export const conversationsPace = Duration.millis(500);

/** The real clock, whatever clock the caller's fiber runs on (a test's). */
const wallClock = Clock.Clock.defaultValue();

/**
 * Keeps an account's calls `pace` apart, in this process: each waits for
 * its account's next slot. The account's calls already run one at a time
 * in its gate; this spaces them.
 */
export const accountPace = (pace: Duration.Duration) => {
  const next = new Map<string, number>();
  // Meta's limit is in wall-clock time, whatever clock the caller's fiber runs on: real time, read and waited.
  return (account: string) =>
    Effect.suspend(() => {
      if (Duration.isZero(pace)) return Effect.void;
      const now = wallClock.currentTimeMillisUnsafe();
      const slot = Math.max(now, next.get(account) ?? 0);
      next.set(account, slot + Duration.toMillis(pace));
      return slot > now ? wallClock.sleep(Duration.millis(slot - now)) : Effect.void;
    });
};

/**
 * Keeps an account's Conversations API calls within Meta's two a second
 * across every runner of a cluster: each call spends one of its second's
 * two on the server's quota ledger (`Google/Quota.ts`, the bucket
 * `meta.conversations:<account>`, the day the second since the epoch),
 * and waits for the next second when both are spent. A ledger that does
 * not answer spends nothing, so the call waits, a few seconds at most,
 * then goes: Meta's own limit answers it then.
 */
export const ledgerPace =
  (ledger: QuotaLedger["Service"], perSecond = 2) =>
  (account: string) =>
    Effect.gen(function* () {
      for (let tries = 0; tries < 5; tries += 1) {
        // Meta's limit is in wall-clock time, whatever clock the caller's fiber runs on: real time, read and waited.
        const now = yield* wallClock.currentTimeMillis;
        const second = String(Math.floor(now / 1000)).padStart(12, "0");
        if (
          yield* ledger.spend({
            bucket: `${conversationsBucket}${account}`,
            day: second,
            units: 1,
            allowance: perSecond,
          })
        )
          return;
        yield* wallClock.sleep(Duration.millis(1000 - (now % 1000)));
      }
    });

/** A reaction's `payload`, as JSON: the message, and the emoji when one is added. */
const ReactionPayload = Schema.fromJsonString(
  Schema.Struct({ message_id: Schema.String, reaction: Schema.optionalKey(Schema.String) }),
);

/** The ledger's buckets of the Conversations API's pace, one an account. */
export const conversationsBucket = "meta.conversations:";

const metaButtonOf = (button: DmButton) =>
  button.type === "url"
    ? { type: "web_url", title: button.title, url: button.url }
    : { type: "postback", title: button.title, payload: button.payload };

/**
 * Builds the Meta Send API `message` payload for plain text, URL/postback
 * buttons (`button` template), generic carousel cards (`generic` template),
 * and quick-reply chips (`quick_replies`).
 */
export const buildMetaMessagePayload = (text: string, dmPayload?: DmRichPayload) => {
  const quickReplies =
    dmPayload?.quickReplies !== undefined && dmPayload.quickReplies.length > 0
      ? {
          quick_replies: dmPayload.quickReplies.map((qr) => ({
            content_type: "text",
            title: qr.title,
            payload: qr.payload,
          })),
        }
      : {};

  if (dmPayload?.cards !== undefined && dmPayload.cards.length > 0) {
    return {
      attachment: {
        type: "template",
        payload: {
          template_type: "generic",
          elements: dmPayload.cards.map((card) => ({
            title: card.title,
            ...(card.subtitle !== undefined && card.subtitle !== null
              ? { subtitle: card.subtitle }
              : {}),
            ...(card.imageUrl !== undefined && card.imageUrl !== null
              ? { image_url: card.imageUrl }
              : {}),
            ...(card.defaultUrl !== undefined && card.defaultUrl !== null
              ? { default_action: { type: "web_url", url: card.defaultUrl } }
              : {}),
            ...(card.buttons !== undefined && card.buttons.length > 0
              ? { buttons: card.buttons.map(metaButtonOf) }
              : {}),
          })),
        },
      },
      ...quickReplies,
    };
  }

  if (dmPayload?.buttons !== undefined && dmPayload.buttons.length > 0) {
    return {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text,
          buttons: dmPayload.buttons.map(metaButtonOf),
        },
      },
      ...quickReplies,
    };
  }

  return { text, ...quickReplies };
};

/** Whether the operator may tag a person's late answer `HUMAN_AGENT` (`PEAL_META_HUMAN_AGENT`), and the pace of the Conversations API. */
export interface MessagingSettings {
  readonly humanAgent: boolean;
  /** How far apart one process keeps an account's calls, where no `pacer` is given (tests). */
  readonly pace?: Duration.Duration;
  /** The pace across a cluster (`ledgerPace`): what the server's registry gives. */
  readonly pacer?: (account: string) => Effect.Effect<void>;
}

/** How long after a person's last message Meta takes an answer: 24 hours as a response, 7 days tagged `HUMAN_AGENT`. */
const responseWindow = Duration.hours(24);
const humanAgentWindow = Duration.days(7);

/**
 * Why Meta refused an answer tagged `HUMAN_AGENT`, where the tag is the
 * cause, as the old server read them (integrators' reports, not on Meta's
 * error codes page): `100`/`2018276` on Messenger and `10`/`2534044` on
 * Instagram, the feature not granted (nothing sent); `613`/`2018338`,
 * Meta's warning that tag use is bothersome, which may follow a message
 * that went out: never taken for not sent.
 */
const tagRefusal = (code: number, subcode: number): "notGranted" | "restricted" | null => {
  if ((code === 100 && subcode === 2_018_276) || (code === 10 && subcode === 2_534_044)) {
    return "notGranted";
  }
  if (code === 613 && subcode === 2_018_338) return "restricted";
  return null;
};

/** Why a call refused by Meta changed nothing, as the inbox records it. */
export const refusedAs = (failed: Failed): InboxRefused => {
  if (failed._tag !== "Answered") return InboxRefused.make({ reason: "platformUnavailable" });
  const refusal = refusalOf(failed);
  let reason: FailureReason = "refused";
  if (refusal._tag === "token") {
    reason = refusal.permission ? "refused" : "reconnectNeeded";
  } else if (refusal._tag === "rateLimited") {
    reason = "rateLimited";
  } else if (refusal._tag === "unavailable") {
    reason = "platformUnavailable";
  } else if (refusal._tag === "gone") {
    reason = "commentGone";
  }
  return InboxRefused.make({ reason });
};

/** A read Meta put off (a limit, an outage, no answer), or refused (the token's, a permission's). */
export const readFailed = (failed: Failed): Effect.Effect<PutOff, InboxRefused> => {
  if (failed._tag !== "Answered") return Effect.succeed({ _tag: "PutOff", until: null });
  const refusal = refusalOf(failed);
  if (refusal._tag === "rateLimited" || refusal._tag === "unavailable") {
    return Effect.map(DateTime.now, (now): PutOff => ({
      _tag: "PutOff",
      until:
        refusal._tag === "rateLimited" && refusal.retryAfterMillis !== null
          ? DateTime.addDuration(now, Duration.millis(refusal.retryAfterMillis))
          : null,
    }));
  }
  return Effect.fail(refusedAs(failed));
};

/** The answer to a send Meta refused: what its error codes say left nothing, else unconfirmed. */
export const sendFailed = (
  failed: Failed,
  codes: (code: number, subcode: number) => FailureReason | null,
): Effect.Effect<Sending, InboxRefused> => {
  if (failed._tag === "NoAnswer") {
    return failed.noAnswer.sent === "unsent"
      ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
      : Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  if (failed._tag === "Unreadable")
    return Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" });
  const refusal = refusalOf(failed);
  if (refusal._tag === "token" && !refusal.permission)
    return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
  const reason = codes(failed.code ?? 0, failed.subcode ?? 0);
  if (reason !== null) return Effect.fail(InboxRefused.make({ reason }));
  // Meta's own failures (1, 2) follow messages that went out: "the messages are all sent successfully, but the endpoint returns an error".
  return refusal._tag === "unavailable" || refusal._tag === "refused"
    ? Effect.succeed({ _tag: "Unconfirmed", reason: "noResponse" })
    : Effect.fail(refusedAs(failed));
};

/** A comment reply's refusals that left nothing: the comment gone, a limit, a permission; anything else may have gone. */
export const replyCodes = (code: number, subcode: number): FailureReason | null => {
  if (code === 100 && subcode === 33) return "commentGone";
  if (code === 4 || code === 17 || code === 32 || code === 613) return "rateLimited";
  if (code === 10 || (code >= 200 && code <= 299) || code === 100) return "refused";
  return null;
};

/** A message's refusals that left nothing (the Messenger Platform's error codes page). */
export const messageCodes = (code: number, subcode: number): FailureReason | null => {
  if (code === 10 && (subcode === 2_018_278 || subcode === 2_534_022 || subcode === 2_018_065))
    return "windowClosed";
  if (code === 100 && subcode === 2_534_014) return "conversationGone";
  if (code === 613 || code === 4) return "rateLimited";
  if (
    code === 551 ||
    code === 10 ||
    code === 100 ||
    code === 368 ||
    code === 2022 ||
    (code >= 200 && code <= 299)
  )
    return "refused";
  return null;
};

/** A private reply's refusals that left nothing. */
export const privateReplyCodes = (code: number, subcode: number): FailureReason | null => {
  if (code === 100 && subcode === 2_534_025) return "commentGone";
  if (code === 10_900) return "alreadyAnswered";
  if (code === 10_903 || code === 10_904) return "refused";
  return messageCodes(code, subcode);
};

/**
 * A state set on someone's comment (hidden, shown, deleted), safe to ask
 * twice: done when Meta answers `{ success: true }`; a delete of a comment
 * Meta no longer has is done, a hide of one `commentGone`; no answer is
 * Meta unavailable, and the inbox asks again.
 */
export const moderated = (
  action: "hide" | "unhide" | "delete",
  call: Effect.Effect<unknown, Failed>,
): Effect.Effect<void, InboxRefused> =>
  call.pipe(
    Effect.flatMap(decoded(Schema.Struct({ success: Schema.Boolean }))),
    Effect.matchEffect({
      onSuccess: ({ success }) =>
        success ? Effect.void : Effect.fail(InboxRefused.make({ reason: "refused" })),
      onFailure: (failed) => {
        if (failed._tag === "Answered" && refusalOf(failed)._tag === "gone") {
          return action === "delete"
            ? Effect.void
            : Effect.fail(InboxRefused.make({ reason: "commentGone" }));
        }
        return Effect.fail(refusedAs(failed));
      },
    }),
  );

/** One reply listed under a comment, for a lookup. */
export interface Listed {
  readonly id: string;
  readonly fromAccount: boolean;
  readonly text: string;
  readonly at: Date | null;
}

const clockSlack = 60_000;

/** The account's own reply with the call's text, written since it began, when exactly one is. */
export const foundAmong = (
  listed: ReadonlyArray<Listed>,
  text: string,
  startedAt: DateTime.Utc,
): Sending => {
  const since = DateTime.toEpochMillis(startedAt) - clockSlack;
  const found = listed.filter(
    (each) =>
      each.fromAccount &&
      each.text.trim() === text.trim() &&
      (each.at === null || each.at.getTime() >= since),
  );
  const only = found[0];
  return found.length === 1 && only !== undefined
    ? { _tag: "Sent", platformReplyId: only.id, permalink: null }
    : { _tag: "Unconfirmed", reason: "interrupted" };
};

const Conversations = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      updated_time: Schema.optional(Schema.String),
      participants: Schema.optional(
        Schema.Struct({
          data: Schema.Array(
            Schema.Struct({
              id: IdText,
              name: Schema.optional(Schema.String),
              username: Schema.optional(Schema.String),
            }),
          ),
        }),
      ),
    }),
  ),
  paging: Paging,
});

const RawAttachment = Schema.Struct({
  id: Schema.optional(Schema.String),
  mime_type: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Finite),
  file_url: Schema.optional(Schema.String),
  image_data: Schema.optional(Schema.Struct({ url: Schema.optional(Schema.String) })),
  video_data: Schema.optional(Schema.Struct({ url: Schema.optional(Schema.String) })),
  audio_data: Schema.optional(Schema.Struct({ url: Schema.optional(Schema.String) })),
});

const Messages = Schema.Struct({
  messages: Schema.optional(
    Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          created_time: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
          from: Schema.optional(Schema.Struct({ id: IdText })),
          message: Schema.optional(Schema.String),
          attachments: Schema.optional(Schema.Struct({ data: Schema.Array(RawAttachment) })),
          story: Schema.optional(
            Schema.Struct({
              reply_to: Schema.optional(Schema.Unknown),
              mention: Schema.optional(Schema.Unknown),
            }),
          ),
        }),
      ),
    }),
  ),
  participants: Schema.optional(
    Schema.Struct({ data: Schema.Array(Schema.Struct({ id: IdText })) }),
  ),
});

const SingleMessageAttachments = Schema.Struct({
  attachments: Schema.optional(Schema.Struct({ data: Schema.Array(RawAttachment) })),
});

const attachmentTypeOf = (raw: typeof RawAttachment.Type): MessageAttachmentType => {
  if (raw.image_data !== undefined || raw.mime_type?.startsWith("image/")) return "image";
  if (raw.video_data !== undefined || raw.mime_type?.startsWith("video/")) return "video";
  if (raw.audio_data !== undefined || raw.mime_type?.startsWith("audio/")) return "audio";
  return "file";
};

const parseAttachments = (
  items: ReadonlyArray<typeof RawAttachment.Type> | undefined,
): ReadonlyArray<InboundAttachment> =>
  (items ?? []).map((raw, index) => ({
    index,
    type: attachmentTypeOf(raw),
    platformAttachmentId: raw.id ?? null,
    url: raw.image_data?.url ?? raw.video_data?.url ?? raw.audio_data?.url ?? raw.file_url ?? null,
    mimeType: raw.mime_type ?? null,
    filename: raw.name ?? null,
    size: Predicate.isNumber(raw.size) && Number.isFinite(raw.size) ? Math.trunc(raw.size) : null,
  }));

const messageButtonToMeta = (button: MessageButton) =>
  Match.value(button).pipe(
    Match.discriminatorsExhaustive("type")({
      url: (b) => ({ type: "web_url", title: b.title, url: b.url }),
      postback: (b) => ({ type: "postback", title: b.title, payload: b.payload }),
      phone: (b) => ({ type: "phone_number", title: b.title, payload: b.phoneNumber }),
    }),
  );

const buildMetaMessageBody = (
  text: string,
  rich?: {
    readonly attachments?: ReadonlyArray<ResolvedOutgoingAttachment>;
    readonly buttons?: ReadonlyArray<MessageButton>;
    readonly quickReplies?: ReadonlyArray<QuickReply>;
    readonly cards?: ReadonlyArray<MessageCard>;
  },
) => {
  const quickReplies =
    rich?.quickReplies !== undefined && rich.quickReplies.length > 0
      ? {
          quick_replies: rich.quickReplies.map((qr) => ({
            content_type: "text",
            title: qr.title,
            payload: qr.payload,
            ...(qr.imageUrl === undefined ? {} : { image_url: qr.imageUrl }),
          })),
        }
      : {};

  if (rich?.cards !== undefined && rich.cards.length > 0) {
    return {
      attachment: {
        type: "template",
        payload: {
          template_type: "generic",
          elements: rich.cards.map((card) => ({
            title: card.title,
            ...(card.subtitle === undefined ? {} : { subtitle: card.subtitle }),
            ...(card.imageUrl === undefined ? {} : { image_url: card.imageUrl }),
            ...(card.defaultActionUrl === undefined
              ? {}
              : {
                  default_action: {
                    type: "web_url",
                    url: card.defaultActionUrl,
                  },
                }),
            ...(card.buttons === undefined || card.buttons.length === 0
              ? {}
              : { buttons: card.buttons.map(messageButtonToMeta) }),
          })),
        },
      },
      ...quickReplies,
    };
  }

  if (rich?.buttons !== undefined && rich.buttons.length > 0) {
    return {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text,
          buttons: rich.buttons.map(messageButtonToMeta),
        },
      },
      ...quickReplies,
    };
  }

  const firstAttachment = rich?.attachments?.[0];
  if (firstAttachment !== undefined) {
    return {
      attachment: {
        type: firstAttachment.type,
        payload: {
          url: firstAttachment.url,
          is_reusable: true,
        },
      },
      ...quickReplies,
    };
  }

  return { text, ...quickReplies };
};

const Sent = Schema.Struct({
  message_id: Schema.optional(Schema.String),
  recipient_id: Schema.optional(IdText),
});
const Author = Schema.Struct({ from: Schema.optional(Schema.Struct({ id: IdText })) });

// Fifty conversations a page, five pages: 250 a read, past which the listing is not whole.
const conversationsPage = 50;
const conversationPages = 5;

/** An instant as the Conversations API writes it: ISO 8601, or seconds or milliseconds. */
const sentAtOf = (written: string | number | undefined): DateTime.Utc => {
  if (Predicate.isNumber(written))
    return DateTime.makeUnsafe(written < 100_000_000_000 ? written * 1000 : written);
  const parsed = instantOf(written);
  return DateTime.makeUnsafe(parsed === null ? 0 : parsed.getTime());
};

export interface MetaMessages {
  readonly messages: MessageCalls;
  readonly privateReplies: PrivateReplyCalls;
}

/**
 * The direct messages of a Page or an Instagram account, as `as(secret)`
 * reaches it (`platform`: `messenger` or `instagram` in the Conversations
 * API's words); `granted(secret)` says whether its token holds the
 * messaging permission. Nothing is read without it: `Ungranted`.
 */
export const metaMessages = (
  http: PlatformHttp["Service"],
  as: (secret: Secret) => As,
  platform: "messenger" | "instagram",
  granted: (secret: Secret) => boolean,
  messaging: MessagingSettings = { humanAgent: false },
): MetaMessages => {
  const paced = messaging.pacer ?? accountPace(messaging.pace ?? conversationsPace);
  const accountIdOf = (secret: Secret) => secret.account?.id ?? "";

  const on = <A, E extends { readonly _tag: string }>(
    secret: Secret,
    effect: Effect.Effect<A, E, MetaBusinessOpContext>,
    observe?: (usage: GraphUsage) => void,
  ) => graph(as(secret), {}, observe)(effect);

  /** A Conversations API call, at its pace for the account. */
  const conversing = <A, E extends { readonly _tag: string }>(
    secret: Secret,
    effect: Effect.Effect<A, E, MetaBusinessOpContext>,
    observe?: (usage: GraphUsage) => void,
  ) => Effect.andThen(paced(accountIdOf(secret)), on(secret, effect, observe));

  /** One conversation's latest messages (Meta details its twenty latest), and its other people. */
  const readBack = (
    secret: Secret,
    conversationId: string,
    observe?: (usage: GraphUsage) => void,
  ) =>
    conversing(
      secret,
      getUnifiedThread({
        unified_thread_id: conversationId,
        fields: [
          "participants",
          platform === "instagram"
            ? "messages{id,created_time,from,message,attachments{id,mime_type,name,size,file_url,image_data,video_data},story}"
            : "messages{id,created_time,from,message,attachments{id,mime_type,name,size,file_url,image_data,video_data}}",
        ],
      }),
      observe,
    ).pipe(Effect.flatMap(decoded(Messages)));

  const readMessages = ({ secret, revisions }: Parameters<MessageCalls["read"]>[0]) =>
    Effect.gen(function* () {
      if (!granted(secret)) return { _tag: "Ungranted" } satisfies MessagesRead;
      const own = accountIdOf(secret);
      const usage = inboxUsage();
      const conversations: Array<ReadConversation> = [];
      let after: string | null = null;
      let whole = false;
      for (let page = 0; page < conversationPages; page += 1) {
        const listed = yield* conversing(
          secret,
          listPageConversations({
            page_id: "me",
            platform,
            fields: ["id", "updated_time", "participants"],
            limit: conversationsPage,
            ...(after === null ? {} : { after }),
          }),
          usage.observe,
        ).pipe(Effect.flatMap(decoded(Conversations)));
        for (const conversation of listed.data) {
          // Meta's limits near: what was read is kept, the rest waits for the next run.
          if (usage.past())
            return conversations.length === 0
              ? yield* usage.putOff
              : ({ _tag: "Read", listedWhole: false, conversations } satisfies MessagesRead);
          const revision = conversation.updated_time ?? null;
          const known = revisions.get(conversation.id);
          if (known !== undefined && known === revision && revision !== null) continue;
          const read = yield* readBack(secret, conversation.id, usage.observe);
          const people = conversation.participants?.data ?? [];
          conversations.push({
            platformConversationId: conversation.id,
            participants: people
              .filter((each) => String(each.id) !== own)
              .map((each) => ({
                platformId: String(each.id),
                handle: each.username === undefined ? "" : `@${each.username}`,
                displayName: each.name ?? null,
              })),
            request: false,
            revision,
            complete: true,
            messages: (read.messages?.data ?? []).map((message) => {
              let triggerKind: "story_reply" | "story_mention" | undefined;
              if (message.story?.reply_to !== undefined) triggerKind = "story_reply";
              else if (message.story?.mention !== undefined) triggerKind = "story_mention";
              const attachments = parseAttachments(message.attachments?.data);
              return {
                platformMessageId: message.id,
                fromSocialAccount: message.from !== undefined && String(message.from.id) === own,
                senderId: message.from === undefined ? null : String(message.from.id),
                text: message.message ?? "",
                sentAt: sentAtOf(message.created_time),
                files: attachments.length,
                ...(attachments.length === 0 ? {} : { attachments }),
                ...(triggerKind === undefined ? {} : { triggerKind }),
              };
            }),
            deleted: [],
          });
        }
        after = nextCursor(listed.paging);
        if (after === null) {
          whole = true;
          break;
        }
        if (usage.past()) break;
      }

      return { _tag: "Read", listedWhole: whole, conversations } satisfies MessagesRead;
    }).pipe(
      Effect.catch((failed) => {
        if (failed._tag === "Answered") {
          const refusal = refusalOf(failed);
          if (refusal._tag === "token" && refusal.permission)
            return Effect.succeed<MessagesRead>({ _tag: "Ungranted" });
        }
        return readFailed(failed);
      }),
    );

  /** The person a conversation answers (its other participant), and when they last wrote. */
  const recipientOf = (secret: Secret, conversationId: string) =>
    readBack(secret, conversationId).pipe(
      Effect.map((read) => {
        const own = accountIdOf(secret);
        const recipient =
          (read.participants?.data ?? []).map((each) => String(each.id)).find((id) => id !== own) ??
          null;
        const theirs = (read.messages?.data ?? []).filter(
          (message) => message.from !== undefined && String(message.from.id) !== own,
        );
        const lastWrote = theirs.reduce<DateTime.Utc | null>((latest, message) => {
          const at = sentAtOf(message.created_time);
          return latest === null || DateTime.isGreaterThan(at, latest) ? at : latest;
        }, null);
        return { recipient, lastWrote };
      }),
    );

  type MetaMessageBody =
    | ReturnType<typeof buildMetaMessagePayload>
    | ReturnType<typeof buildMetaMessageBody>;

  /**
   * `POST /me/messages` with `messaging_type: MESSAGE_TAG` and
   * `tag: HUMAN_AGENT`, over `PlatformHttp`: `meta-business` types the
   * Send API's `tag` as an object, where Meta takes the tag's name. The
   * token in the header, the main app's proof in the query where it has one.
   */
  const taggedSend = (secret: Secret, recipientId: string, messageBody: MetaMessageBody) => {
    const reached = as(secret);
    const url = versioned(reached.origin, graphVersion, "/me/messages");
    const body = form({
      recipient: JSON.stringify({ id: recipientId }),
      message: JSON.stringify(messageBody),
      messaging_type: "MESSAGE_TAG",
      tag: "HUMAN_AGENT",
    });
    return addProof(url, reached.token, reached.proofOf).pipe(
      Effect.andThen(
        exchange(
          {
            url,
            method: "POST",
            headers: { ...body.headers, authorization: `Bearer ${reached.token}` },
            body: body.body,
          },
          Schema.Unknown,
        ),
      ),
    );
  };

  /**
   * `tagged`: a person's late answer under Meta's Human Agent tag
   * (`messaging_type: MESSAGE_TAG`, `tag: HUMAN_AGENT`), else a response
   * inside the 24 hours (`RESPONSE`); a private reply carries neither.
   */
  const send = (
    secret: Secret,
    recipient: { readonly id: string } | { readonly comment_id: string },
    messageBody: MetaMessageBody,
    codes: typeof messageCodes,
    tagged = false,
  ) =>
    (tagged && "id" in recipient
      ? taggedSend(secret, recipient.id, messageBody)
      : on(
          secret,
          createPageMessages({
            page_id: "me",
            recipient,
            message: messageBody,
            ...("id" in recipient ? { messaging_type: "RESPONSE" } : {}),
          }),
        )
    ).pipe(
      Effect.flatMap(decoded(Sent)),
      Effect.matchEffect({
        onFailure: (failed) => {
          const byTag =
            tagged && failed._tag === "Answered"
              ? tagRefusal(failed.code ?? 0, failed.subcode ?? 0)
              : null;
          if (byTag === "notGranted")
            return Effect.fail(InboxRefused.make({ reason: "windowClosed" }));
          if (byTag === "restricted")
            return Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
          return sendFailed(failed, codes);
        },
        onSuccess: ({ message_id }) =>
          Effect.succeed<Sending>(
            message_id === undefined
              ? { _tag: "Unconfirmed", reason: "noResponse" }
              : { _tag: "Sent", platformReplyId: message_id, permalink: null },
          ),
      }),
    );

  /**
   * A member's answer in a conversation. Inside the 24 hours the person's
   * last message opened it goes as a response. Past them, where Meta's App
   * Review granted the operator's app the Human Agent feature
   * (`PEAL_META_HUMAN_AGENT=true`), a member answering in person may answer
   * for 7 days, under the `HUMAN_AGENT` tag, the only tag Instagram takes;
   * past those, or without the feature, the window is closed and nothing
   * is sent. A conversation's messages are a member's own answers (the
   * inbox's automations answer comments, never conversations), which is
   * what the tag is for.
   */
  const sendMessage = ({
    secret,
    platformConversationId,
    text,
    humanAgent = false,
    dmPayload,
    attachments,
    buttons,
    quickReplies,
    cards,
  }: Parameters<MessageCalls["send"]>[0]) =>
    Effect.gen(function* () {
      const { recipient, lastWrote } = yield* recipientOf(secret, platformConversationId).pipe(
        Effect.mapError(refusedAs),
      );
      if (recipient === null) return yield* InboxRefused.make({ reason: "conversationGone" });
      let late = false;
      if (lastWrote !== null) {
        const now = yield* DateTime.now;
        const since = DateTime.distance(lastWrote, now);
        late = Duration.isGreaterThan(since, responseWindow);
        // Checked again at delivery: past the 24 hours, only a message the model let go under the tag goes.
        if (
          late &&
          (!messaging.humanAgent || !humanAgent || Duration.isGreaterThan(since, humanAgentWindow))
        ) {
          return yield* InboxRefused.make({ reason: "windowClosed" });
        }
      }
      const messageBody =
        dmPayload !== undefined
          ? buildMetaMessagePayload(text, dmPayload)
          : buildMetaMessageBody(text, {
              ...(attachments === undefined ? {} : { attachments }),
              ...(buttons === undefined ? {} : { buttons }),
              ...(quickReplies === undefined ? {} : { quickReplies }),
              ...(cards === undefined ? {} : { cards }),
            });
      return yield* send(secret, { id: recipient }, messageBody, messageCodes, late);
    });

  /** Sends a typing indicator (`TYPING_ON` / `TYPING_OFF`) to the conversation's recipient. */
  const sendTyping = ({
    secret,
    platformConversationId,
    active,
  }: Parameters<NonNullable<MessageCalls["sendTyping"]>>[0]) =>
    Effect.gen(function* () {
      const { recipient } = yield* recipientOf(secret, platformConversationId).pipe(
        Effect.mapError(refusedAs),
      );
      if (recipient === null) return yield* InboxRefused.make({ reason: "conversationGone" });
      yield* on(
        secret,
        createPageMessages({
          page_id: "me",
          recipient: { id: recipient },
          sender_action: active ? "TYPING_ON" : "TYPING_OFF",
        }),
      ).pipe(Effect.mapError(refusedAs));
    });

  /** Reacts or unreacts to a direct message via Meta Send API `REACT` / `UNREACT`. */
  const react = ({
    secret,
    platformConversationId,
    platformMessageId,
    action,
    emoji,
  }: Parameters<NonNullable<MessageCalls["react"]>>[0]) =>
    Effect.gen(function* () {
      const { recipient } = yield* recipientOf(secret, platformConversationId).pipe(
        Effect.mapError(refusedAs),
      );
      if (recipient === null) return yield* InboxRefused.make({ reason: "conversationGone" });
      yield* on(
        secret,
        createPageMessages({
          page_id: "me",
          recipient: { id: recipient },
          sender_action: action === "add" ? "REACT" : "UNREACT",
          payload: yield* Schema.encodeEffect(ReactionPayload)(
            action === "add"
              ? { message_id: platformMessageId, reaction: emoji ?? "❤️" }
              : { message_id: platformMessageId },
          ).pipe(Effect.orDie),
        }),
      ).pipe(Effect.mapError(refusedAs));
    });

  /** Passes or takes thread control via Meta Handover Protocol. */
  const threadControl = ({
    secret,
    platformConversationId,
    action,
    targetAppId,
    metadata,
  }: Parameters<NonNullable<MessageCalls["threadControl"]>>[0]) =>
    Effect.gen(function* () {
      const { recipient } = yield* recipientOf(secret, platformConversationId).pipe(
        Effect.mapError(refusedAs),
      );
      if (recipient === null) return yield* InboxRefused.make({ reason: "conversationGone" });
      if (platform === "instagram") {
        if (action === "pass") {
          yield* on(
            secret,
            createIGUserPassThreadControl({
              ig_user_id: "me",
              recipient: { id: recipient },
              ...(targetAppId === undefined ? {} : { target_app_id: targetAppId }),
              ...(metadata === undefined ? {} : { metadata }),
            }),
          ).pipe(Effect.mapError(refusedAs));
        } else {
          yield* on(
            secret,
            createIGUserTakeThreadControl({
              ig_user_id: "me",
              recipient: { id: recipient },
              ...(metadata === undefined ? {} : { metadata }),
            }),
          ).pipe(Effect.mapError(refusedAs));
        }
        return;
      }
      if (action === "pass") {
        yield* on(
          secret,
          createPagePassThreadControl({
            page_id: "me",
            recipient: { id: recipient },
            ...(targetAppId === undefined ? {} : { target_app_id: targetAppId }),
            ...(metadata === undefined ? {} : { metadata }),
          }),
        ).pipe(Effect.mapError(refusedAs));
      } else {
        yield* on(
          secret,
          createPageTakeThreadControl({
            page_id: "me",
            recipient: { id: recipient },
            ...(metadata === undefined ? {} : { metadata }),
          }),
        ).pipe(Effect.mapError(refusedAs));
      }
    });

  /** Resolves one inbound message's attachment metadata & download URL on demand. */
  const getAttachment = ({
    secret,
    platformMessageId,
    index,
  }: Parameters<NonNullable<MessageCalls["getAttachment"]>>[0]) => {
    const reached = as(secret);
    const url = versioned(
      reached.origin,
      graphVersion,
      `/${encodeURIComponent(platformMessageId)}`,
    );
    url.searchParams.set(
      "fields",
      "attachments{id,mime_type,name,size,file_url,image_data,video_data}",
    );
    return addProof(url, reached.token, reached.proofOf).pipe(
      Effect.andThen(
        exchange(
          {
            url,
            method: "GET",
            headers: { authorization: `Bearer ${reached.token}` },
          },
          Schema.Unknown,
        ),
      ),
      Effect.flatMap(decoded(SingleMessageAttachments)),
      Effect.mapBoth({
        onFailure: refusedAs,
        onSuccess: (res) => parseAttachments(res.attachments?.data)[index] ?? null,
      }),
    );
  };

  /** The account's own message among the conversation's latest, by its text since the call began. */
  const findIn = (secret: Secret, conversationId: string, text: string, startedAt: DateTime.Utc) =>
    readBack(secret, conversationId).pipe(
      Effect.map((read) =>
        foundAmong(
          (read.messages?.data ?? []).map((message) => ({
            id: message.id,
            fromAccount:
              message.from !== undefined && String(message.from.id) === accountIdOf(secret),
            text: message.message ?? "",
            at: DateTime.toDateUtc(sentAtOf(message.created_time)),
          })),
          text,
          startedAt,
        ),
      ),
      Effect.orElseSucceed((): Sending => ({ _tag: "Unconfirmed", reason: "interrupted" })),
    );

  const findMessage = ({
    secret,
    platformConversationId,
    text,
    startedAt,
  }: Parameters<MessageCalls["find"]>[0]) =>
    findIn(secret, platformConversationId, text, startedAt);

  const replyPrivately = ({
    secret,
    platformCommentId,
    text,
    dmPayload,
  }: Parameters<PrivateReplyCalls["send"]>[0]) =>
    send(
      secret,
      { comment_id: platformCommentId },
      buildMetaMessagePayload(text, dmPayload),
      privateReplyCodes,
    );

  /** A private reply lands in the commenter's conversation with the account: looked for there, never sent again. */
  const findPrivateReply = ({
    secret,
    platformCommentId,
    text,
    startedAt,
  }: Parameters<PrivateReplyCalls["find"]>[0]) =>
    Effect.gen(function* () {
      const author = yield* on(
        secret,
        getComment({ comment_id: platformCommentId, fields: ["from"] }),
      ).pipe(Effect.flatMap(decoded(Author)), Effect.option);
      const person = author._tag === "Some" ? author.value.from?.id : undefined;
      if (person === undefined)
        return { _tag: "Unconfirmed", reason: "interrupted" } satisfies Sending;
      const listed = yield* conversing(
        secret,
        listPageConversations({ page_id: "me", platform, user_id: String(person), fields: ["id"] }),
      ).pipe(Effect.flatMap(decoded(Conversations)), Effect.option);
      const conversation = listed._tag === "Some" ? listed.value.data[0] : undefined;
      if (conversation === undefined)
        return { _tag: "Unconfirmed", reason: "interrupted" } satisfies Sending;
      return yield* findIn(secret, conversation.id, text, startedAt);
    });

  const provided =
    <Args extends ReadonlyArray<unknown>, A, E>(
      run: (...args: Args) => Effect.Effect<A, E, PlatformHttp>,
    ) =>
    (...args: Args) =>
      run(...args).pipe(Effect.provideService(PlatformHttp, http));

  return {
    messages: {
      read: provided(readMessages),
      send: provided(sendMessage),
      find: provided(findMessage),
      getAttachment: provided(getAttachment),
      sendTyping: provided(sendTyping),
      react: provided(react),
      threadControl: provided(threadControl),
    },
    privateReplies: { send: provided(replyPrivately), find: provided(findPrivateReply) },
  };
};
