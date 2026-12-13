import * as Effect from "effect/Effect";
import type { PlatformAdapter } from "../Adapter.ts";
import {
  facebookAdapter,
  facebookCommentScopes,
  facebookMessageScopes,
} from "../Facebook/FacebookAdapter.ts";
import { instagramAdapter } from "../Instagram/InstagramAdapter.ts";
import {
  threadsAdapter,
  threadsInsightsScope,
  threadsReadRepliesScope,
} from "../Threads/ThreadsAdapter.ts";
import type { MetaSettings } from "./MetaSettings.ts";

/**
 * The publishing adapters of Meta's platforms whose apps are set: Facebook
 * Pages with the main app, Instagram with the Instagram app or the main
 * app (or both: two ways in), Threads with the Threads app.
 */
export const metaAdapters = (settings: MetaSettings) =>
  Effect.gen(function* () {
    const adapters: Array<PlatformAdapter> = [];
    const { hosts } = settings;
    if (settings.meta !== null) {
      adapters.push(
        yield* facebookAdapter({
          app: settings.meta,
          hosts,
          optionalScopes: [
            "read_insights",
            ...(settings.comments.has("facebook") ? facebookCommentScopes : []),
            ...(settings.messages.has("facebook") ? facebookMessageScopes : []),
          ],
          // Meta signs an event when a comment or message comes, which hastens the inbox's read.
          subscribedFields: [
            ...(settings.comments.has("facebook") ? ["feed"] : []),
            ...(settings.messages.has("facebook") ? ["messages", "message_echoes"] : []),
          ],
        }),
      );
    }
    if (settings.meta !== null || settings.instagram !== null) {
      adapters.push(
        yield* instagramAdapter({
          metaApp: settings.meta,
          instagramApp: settings.instagram,
          hosts,
          comments: settings.comments.has("instagram"),
          messages: settings.messages.has("instagram"),
          configId: settings.instagramConfigId,
        }),
      );
    }
    if (settings.threads !== null) {
      adapters.push(
        yield* threadsAdapter({
          app: settings.threads,
          hosts,
          optionalScopes: [
            threadsInsightsScope,
            ...(settings.comments.has("threads") ? [threadsReadRepliesScope] : []),
          ],
        }),
      );
    }

    return adapters;
  });
