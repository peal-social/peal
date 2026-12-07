import * as Gmail from "@distilled.cloud/gcp/gmail_v1";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import type { Providers } from "./Providers.ts";

/**
 * A Gmail filter, through `@distilled.cloud/gcp/gmail_v1`
 * (`createUsersSettingsFilters`, `getUsersSettingsFilters`,
 * `listUsersSettingsFilters`, `deleteUsersSettingsFilters`).
 *
 * Gmail filters are immutable: any change to `criteria` or `action` replaces
 * the filter.
 */
type GmailFilter = Resource<
  "GoogleWorkspace.GmailFilter",
  {
    /** Mailbox email or `"me"`. Changing it replaces the filter. */
    readonly userId: string;
    readonly criteria: {
      readonly to?: string;
      readonly from?: string;
      readonly subject?: string;
      readonly query?: string;
      readonly negatedQuery?: string;
      readonly hasAttachment?: boolean;
      readonly excludeChats?: boolean;
    };
    readonly action: {
      readonly addLabelIds?: ReadonlyArray<string>;
      readonly removeLabelIds?: ReadonlyArray<string>;
      readonly forward?: string;
    };
  },
  {
    readonly filterId: string;
    readonly userId: string;
    readonly criteria: Readonly<
      Pick<
        Gmail.FilterCriteria,
        "to" | "from" | "subject" | "query" | "negatedQuery" | "hasAttachment" | "excludeChats"
      >
    >;
    readonly action: Readonly<
      Pick<Gmail.FilterAction, "addLabelIds" | "removeLabelIds" | "forward">
    >;
  },
  never,
  Providers
>;
export const GmailFilter = Resource<GmailFilter>("GoogleWorkspace.GmailFilter");

type GmailFilterCriteria = GmailFilter["Props"]["criteria"];
type GmailFilterAction = GmailFilter["Props"]["action"];
type GmailFilterAttributes = GmailFilter["Attributes"];

const sameStrings = (
  a: ReadonlyArray<string> | undefined,
  b: ReadonlyArray<string> | undefined,
) => {
  const left = [...(a ?? [])].toSorted();
  const right = [...(b ?? [])].toSorted();
  return left.length === right.length && left.every((value, index) => value === right[index]);
};

const sameCriteria = (
  a: GmailFilterCriteria | Gmail.FilterCriteria | undefined,
  b: GmailFilterCriteria | Gmail.FilterCriteria | undefined,
) =>
  (a?.to ?? undefined) === (b?.to ?? undefined) &&
  (a?.from ?? undefined) === (b?.from ?? undefined) &&
  (a?.subject ?? undefined) === (b?.subject ?? undefined) &&
  (a?.query ?? undefined) === (b?.query ?? undefined) &&
  (a?.negatedQuery ?? undefined) === (b?.negatedQuery ?? undefined) &&
  (a?.hasAttachment ?? undefined) === (b?.hasAttachment ?? undefined) &&
  (a?.excludeChats ?? undefined) === (b?.excludeChats ?? undefined);

const sameAction = (
  a: GmailFilterAction | Gmail.FilterAction | undefined,
  b: GmailFilterAction | Gmail.FilterAction | undefined,
) =>
  sameStrings(a?.addLabelIds, b?.addLabelIds) &&
  sameStrings(a?.removeLabelIds, b?.removeLabelIds) &&
  (a?.forward ?? undefined) === (b?.forward ?? undefined);

const toAttributes = (userId: string, filter: Gmail.Filter): GmailFilterAttributes => ({
  filterId: filter.id ?? "",
  userId,
  criteria: {
    ...(filter.criteria?.to === undefined ? {} : { to: filter.criteria.to }),
    ...(filter.criteria?.from === undefined ? {} : { from: filter.criteria.from }),
    ...(filter.criteria?.subject === undefined ? {} : { subject: filter.criteria.subject }),
    ...(filter.criteria?.query === undefined ? {} : { query: filter.criteria.query }),
    ...(filter.criteria?.negatedQuery === undefined
      ? {}
      : { negatedQuery: filter.criteria.negatedQuery }),
    ...(filter.criteria?.hasAttachment === undefined
      ? {}
      : { hasAttachment: filter.criteria.hasAttachment }),
    ...(filter.criteria?.excludeChats === undefined
      ? {}
      : { excludeChats: filter.criteria.excludeChats }),
  },
  action: {
    ...(filter.action?.addLabelIds === undefined
      ? {}
      : { addLabelIds: [...filter.action.addLabelIds] }),
    ...(filter.action?.removeLabelIds === undefined
      ? {}
      : { removeLabelIds: [...filter.action.removeLabelIds] }),
    ...(filter.action?.forward === undefined ? {} : { forward: filter.action.forward }),
  },
});

const findMatching = (userId: string, criteria: GmailFilterCriteria, action: GmailFilterAction) =>
  Gmail.listUsersSettingsFilters({ userId }).pipe(
    Effect.map((response) =>
      (response.filter ?? []).find(
        (filter) => sameCriteria(filter.criteria, criteria) && sameAction(filter.action, action),
      ),
    ),
  );

export const GmailFilterProvider = () =>
  Provider.succeed(GmailFilter, {
    stables: ["filterId", "userId"],

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news)) return undefined;
      if (output === undefined) return undefined;
      if (
        news.userId.toLowerCase() !== output.userId.toLowerCase() ||
        !sameCriteria(news.criteria, output.criteria) ||
        !sameAction(news.action, output.action)
      ) {
        return { action: "replace", deleteFirst: true } as const;
      }
      return { action: "noop" } as const;
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (output !== undefined) {
        return yield* Gmail.getUsersSettingsFilters({
          userId: output.userId,
          id: output.filterId,
        }).pipe(
          Effect.map((filter) => toAttributes(output.userId, filter)),
          Effect.catchTag("NotFound", () => Effect.undefined),
        );
      }
      const found = yield* findMatching(olds.userId, olds.criteria, olds.action);
      if (found?.id === undefined) return undefined;
      return Unowned(toAttributes(olds.userId, found));
    }),

    reconcile: Effect.fn(function* ({ news, output }) {
      const byId =
        output === undefined
          ? undefined
          : yield* Gmail.getUsersSettingsFilters({
              userId: news.userId,
              id: output.filterId,
            }).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      const existing = byId ?? (yield* findMatching(news.userId, news.criteria, news.action));
      if (existing?.id !== undefined) {
        return toAttributes(news.userId, existing);
      }
      const created = yield* Gmail.createUsersSettingsFilters({
        userId: news.userId,
        criteria: { ...news.criteria },
        action: {
          ...(news.action.addLabelIds === undefined
            ? {}
            : { addLabelIds: [...news.action.addLabelIds] }),
          ...(news.action.removeLabelIds === undefined
            ? {}
            : { removeLabelIds: [...news.action.removeLabelIds] }),
          ...(news.action.forward === undefined ? {} : { forward: news.action.forward }),
        },
      });
      return toAttributes(news.userId, created);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Gmail.deleteUsersSettingsFilters({
        userId: output.userId,
        id: output.filterId,
      }).pipe(Effect.catchTag("NotFound", () => Effect.void));
    }),
  });
