import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { ConversationFacts } from "./ConversationFacts.context.ts";

/**
 * Reads, before a member's command about a conversation reaches it, what
 * the decision needs: the `ConversationStore`'s row by the command's
 * `conversationId`, the social accounts model's `Access` view and the server's
 * switch for the platform's messages (`sending`), the platform's length,
 * the inbox's `Switch` and `Consents` views; and provides them as
 * `ConversationFacts`. List it after `Session` and `Audited`. Only ids and
 * flags cross into the command.
 */
export class ConversationLookup extends RpcMiddleware.Service<
  ConversationLookup,
  { provides: ConversationFacts }
>()("Peal/Inbox/ConversationLookup") {}
