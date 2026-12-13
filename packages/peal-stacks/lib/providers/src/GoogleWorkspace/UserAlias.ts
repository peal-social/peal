import * as Directory from "@distilled.cloud/gcp/admin_directory_v1";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Providers } from "./Providers.ts";

export interface UserAliasProps {
  /**
   * The Google Workspace user's primary email address or unique user ID
   * (e.g. `maxime@peal.social`). Changing it replaces the alias.
   */
  readonly userKey: string;
  /**
   * The email alias to attach to the user (e.g. `hello@peal.social`).
   * Changing it replaces the alias.
   */
  readonly alias: string;
}

export interface UserAliasAttributes {
  readonly userKey: string;
  readonly alias: string;
  readonly primaryEmail: string | undefined;
}

/**
 * A Google Workspace user email alias, through `@distilled.cloud/gcp/admin_directory_v1`
 * (`insertUsersAliases`, `listUsersAliases`, `deleteUsersAliases`).
 *
 * Workspace aliases have no labels or metadata: an alias of the same address
 * found without state is reported as `Unowned` until `--adopt` is passed.
 *
 * @example Add `hello@peal.social` as an alias on `maxime@peal.social`
 * ```typescript
 * yield* GoogleWorkspace.UserAlias("Alias-hello", {
 *   userKey: "maxime@peal.social",
 *   alias: "hello@peal.social",
 * });
 * ```
 */
export type UserAlias = Resource<
  "GoogleWorkspace.UserAlias",
  UserAliasProps,
  UserAliasAttributes,
  never,
  Providers
>;
export const UserAlias = Resource<UserAlias>("GoogleWorkspace.UserAlias");

const AliasEntrySchema = Schema.Struct({
  alias: Schema.String,
  primaryEmail: Schema.optional(Schema.String),
});

const decodeAliasEntry = Schema.decodeUnknownOption(AliasEntrySchema);

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const findAlias = (userKey: string, alias: string) =>
  Directory.listUsersAliases({ userKey }).pipe(
    Effect.map((response) => {
      for (const raw of response.aliases ?? []) {
        const parsed = decodeAliasEntry(raw);
        if (parsed._tag === "Some" && sameEmail(parsed.value.alias, alias)) {
          return parsed.value;
        }
      }
      return undefined;
    }),
    Effect.catchTag("NotFound", () => Effect.undefined),
  );

const toAttributes = (
  userKey: string,
  alias: string,
  primaryEmail: string | undefined,
): UserAliasAttributes => ({
  userKey,
  alias,
  primaryEmail,
});

export const UserAliasProvider = () =>
  Provider.succeed(UserAlias, {
    stables: ["userKey", "alias"],

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news)) return undefined;
      if (
        output !== undefined &&
        (!sameEmail(news.userKey, output.userKey) || !sameEmail(news.alias, output.alias))
      ) {
        return { action: "replace", deleteFirst: true } as const;
      }
      return { action: "noop" } as const;
    }),

    read: Effect.fn(function* ({ olds, output }) {
      const userKey = output?.userKey ?? olds.userKey;
      const alias = output?.alias ?? olds.alias;
      const found = yield* findAlias(userKey, alias);

      if (found === undefined) return undefined;
      const attrs = toAttributes(userKey, found.alias, found.primaryEmail);
      return output === undefined ? Unowned(attrs) : attrs;
    }),

    reconcile: Effect.fn(function* ({ news }) {
      const existing = yield* findAlias(news.userKey, news.alias);
      if (existing !== undefined) {
        return toAttributes(news.userKey, existing.alias, existing.primaryEmail);
      }
      const created = yield* Directory.insertUsersAliases({
        userKey: news.userKey,
        alias: news.alias,
      });
      // Google's POST /aliases response can omit primaryEmail even though
      // GET /aliases returns it; read back so state matches subsequent drift checks.
      const observed =
        created.primaryEmail === undefined ? yield* findAlias(news.userKey, news.alias) : undefined;

      return toAttributes(
        news.userKey,
        observed?.alias ?? created.alias ?? news.alias,
        observed?.primaryEmail ?? created.primaryEmail,
      );
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Directory.deleteUsersAliases({
        userKey: output.userKey,
        alias: output.alias,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
