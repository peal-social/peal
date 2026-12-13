import * as Resend from "@distilled.cloud/resend";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import type { Providers } from "./Providers.ts";

export interface ApiKeyProps {
  /** The key's name in Resend's screens. Renamed in place. */
  readonly name: string;
  /**
   * `sending_access` (the default: it can send email and nothing else) or
   * `full_access`. Fixed at creation: changing it replaces the key.
   */
  readonly permission?: Resend.CreateApiKeyRequestPermission;
  /**
   * The one domain a sending key may send from (a `Domain`'s `domainId`).
   * Fixed at creation: changing it replaces the key.
   */
  readonly domainId?: string;
}

export interface ApiKeyAttributes {
  readonly apiKeyId: string;
  readonly name: string;
  readonly permission: Resend.CreateApiKeyRequestPermission;
  readonly domainId: string | undefined;
  /** The key itself: Resend shows it once, at creation, and it lives in the stack's state from then on. */
  readonly token: Redacted.Redacted<string>;
}

/**
 * A Resend API key, through `@distilled.cloud/resend` (`createApiKey`,
 * `listApiKeys`, `updateApiKey`, `deleteApiKey`). The server's key is
 * sending only, and only from its domain: the least a server that sends
 * email needs.
 *
 * Resend answers a key's token once, when it is made, and has no call
 * that reads one key: a key is observed in the account's list by its id.
 * A key whose state was lost cannot give its token again, so a deploy
 * without state makes a new one, and the old one stays in the account
 * until removed by hand (`list` shows it).
 *
 * @example The server's key
 * ```typescript
 * const domain = yield* Resend.Domain("Sending", { name: "peal.social" });
 * const key = yield* Resend.ApiKey("Server", {
 *   name: "peal-server production",
 *   permission: "sending_access",
 *   domainId: domain.domainId,
 * });
 * // key.token: RESEND_API_KEY for the server
 * ```
 */
export type ApiKey = Resource<"Resend.ApiKey", ApiKeyProps, ApiKeyAttributes, never, Providers>;
export const ApiKey = Resource<ApiKey>("Resend.ApiKey");

const allKeys = Resend.listApiKeys.items({}).pipe(Stream.runCollect);

const findById = (apiKeyId: string) =>
  allKeys.pipe(Effect.map((keys) => Array.from(keys).find((key) => key.id === apiKeyId)));

const tokenOf = (token: string | Redacted.Redacted<string>) =>
  Redacted.isRedacted(token) ? token : Redacted.make(token);

export const ApiKeyProvider = () =>
  Provider.succeed(ApiKey, {
    stables: ["permission"],

    // The tokens are gone: what nuke needs is the id, the rest says so.
    list: Effect.fn(function* () {
      const keys = yield* allKeys;

      return Array.from(keys, (key) => ({
        apiKeyId: key.id,
        name: key.name,
        permission: "sending_access" as const,
        domainId: undefined,
        token: Redacted.make(""),
      }));
    }),

    diff: Effect.fn(function* ({ news, olds }) {
      if (!isResolved(news)) return undefined;
      if (
        (news.permission ?? "sending_access") !== (olds.permission ?? "sending_access") ||
        news.domainId !== olds.domainId
      ) {
        return { action: "replace" } as const;
      }
      return undefined;
    }),

    read: Effect.fn(function* ({ output }) {
      // Without state there is no token to give back: nothing to adopt.
      if (output === undefined) return undefined;
      const live = yield* findById(output.apiKeyId);

      return live === undefined ? undefined : { ...output, name: live.name };
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const permission = news.permission ?? "sending_access";

      // Observe: in the account's list, by the id in state.
      const live = output === undefined ? undefined : yield* findById(output.apiKeyId);

      // A key cannot change its permission or domain. When the domain is
      // replaced, its new id is unknown at plan time, so the change shows
      // here: a new key is made and the old one deleted.
      const fixedChanged =
        output !== undefined &&
        (output.permission !== permission || output.domainId !== news.domainId);

      if (live === undefined || output === undefined || fixedChanged) {
        // Ensure: a new key, its token kept from the only answer that has it.
        const created = yield* Resend.createApiKey({
          name: news.name,
          permission,
          ...(news.domainId === undefined ? {} : { domain_id: news.domainId }),
        });
        if (live !== undefined && fixedChanged) {
          yield* Resend.deleteApiKey({ api_key_id: live.id }).pipe(
            Effect.catchTag("ApiKeyNotFound", () => Effect.void),
          );
        }
        return {
          apiKeyId: created.id,
          name: news.name,
          permission,
          domainId: news.domainId,
          token: tokenOf(created.token),
        };
      }

      // Sync: the name is all that changes in place.
      if (live.name !== news.name) {
        yield* Resend.updateApiKey({ api_key_id: live.id, name: news.name });
      }

      return { ...output, name: news.name };
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Resend.deleteApiKey({ api_key_id: output.apiKeyId }).pipe(
        Effect.catchTag("ApiKeyNotFound", () => Effect.void),
      );
    }),
  });
