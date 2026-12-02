import { DateTime, Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import type { AccountListed } from "peal-domain-ads/AdAccount/Accounts.query";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import type { BoostRow } from "peal-domain-ads/Boost/BoostIndex";
import type { Budget } from "peal-domain-ads/Boost/Budget";
import type {
  SpecialAdCategory,
  Targeting,
} from "peal-domain-ads/Boost/Targeting";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { AdsApi, inWorkspace } from "#api/domain.ts";

import { adAccountOf, boostOf, signInsOf } from "./shapes.ts";
import type { AdAccount, AdSignIn, Boost } from "./shapes.ts";

// The ads model's reads and commands, as the ads page, a post's page and
// the boost dialog use them. What the networks count is read by the
// server on its own schedule, so nothing here follows it live. A change
// passes `adsChanged(workspaceId)`, which reads the accounts, their
// ceilings and the boosts again.

/** What reads a workspace's ads again once a change lands. */
export const adsChanged = (workspaceId: string): readonly string[] => [
  `ads:${workspaceId}`,
];

/** A page's call options: its workspace, and where the previous page ended. */
const pageOptions = (
  workspaceId: string,
  after: string | undefined,
  take: number
) =>
  after === undefined
    ? { ...inWorkspace(workspaceId), take }
    : { ...inWorkspace(workspaceId), after, take };

/** The most pages a list reads. */
const maxPages = 10;

/** Every row of a paged list, a page after another. */
const everyPage = <Row, E, R>(
  page: (
    after: string | undefined
  ) => Effect.Effect<
    { readonly entries: readonly Row[]; readonly cursor: string | null },
    E,
    R
  >
) =>
  Effect.gen(function* read() {
    const rows: Row[] = [];
    let after: string | undefined;

    for (let count = 0; count < maxPages; count += 1) {
      const answer = yield* page(after);

      rows.push(...answer.entries);

      if (answer.cursor === null) {
        break;
      }

      after = answer.cursor;
    }

    return rows;
  });

/**
 * The workspace's connected ad accounts, each with its ceiling where the
 * workspace holds its spending (the model answers no other), and whether
 * it takes boosts on this server (`Networks`: a network in `read` mode
 * takes none).
 */
export const adAccountsAtom = Atom.family((workspaceId: string) =>
  domainRuntime
    .atom(
      Effect.gen(function* read() {
        const ads = yield* AdsApi.Client;
        const options = inWorkspace(workspaceId);
        const now = yield* DateTime.now;

        const rows: readonly AccountListed[] = yield* everyPage((after) =>
          ads.Accounts({}, pageOptions(workspaceId, after, 200))
        );

        const offers = yield* ads.Networks({}, options);

        return yield* Effect.forEach(
          rows,
          (row) =>
            ads.Spending.get(
              NetworkAccountId.make(row.networkAccountId),
              options
            ).pipe(
              Effect.catch(() => Effect.succeed(null)),
              Effect.map((ceiling) =>
                adAccountOf(row, ceiling, offers, workspaceId, now)
              )
            ),
          { concurrency: 4 }
        );
      })
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)))
);

/**
 * The workspace's sign-ins to ad networks, newest first, each with what it
 * allows on this server; read again after a change of the workspace's ads.
 */
export const signInsAtom = Atom.family((workspaceId: string) =>
  domainRuntime
    .atom(
      Effect.gen(function* read() {
        const ads = yield* AdsApi.Client;
        const options = inWorkspace(workspaceId);

        const listed = yield* ads.SignIns.get(
          WorkspaceId.make(workspaceId),
          options
        );

        const offers = yield* ads.Networks({}, options);

        const signIns: readonly AdSignIn[] = signInsOf(
          listed?.signIns ?? {},
          offers
        );

        return signIns;
      })
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)))
);

/** The key of an account's reads: `<workspace> <account>`. */
export const accountKey = (workspaceId: string, accountId: string): string =>
  `${workspaceId} ${accountId}`;

/** An ad account's campaigns, as last read from its network (`accountKey`). */
export const campaignsAtom = Atom.family((key: string) => {
  const [workspaceId = "", accountId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      AdsApi.Client.pipe(
        Effect.flatMap((ads) =>
          everyPage((after) =>
            ads.Campaigns(
              { adAccountId: AdAccountId.make(accountId) },
              pageOptions(workspaceId, after, 200)
            )
          )
        )
      )
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)));
});

/** What this server offers of each ad network, for the page to offer a sign-in where one is on. */
export const networksAtom = Atom.family((workspaceId: string) =>
  domainRuntime.atom(
    AdsApi.Client.pipe(
      Effect.flatMap((ads) => ads.Networks({}, inWorkspace(workspaceId)))
    )
  )
);

/** Days of an ad account's calendar, both included, as `YYYY-MM-DD`. */
export interface AccountDays {
  readonly since: string;
  readonly until: string;
}

/** The last 30 days of an account's calendar, today included. */
export const lastDaysIn = (
  now: DateTime.Utc,
  timeZone: string,
  days = 30
): AccountDays => {
  const dayIn = (at: DateTime.Utc) =>
    new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      month: "2-digit",
      timeZone,
      year: "numeric",
    }).format(DateTime.toDateUtc(at));

  return {
    since: dayIn(DateTime.subtract(now, { days: days - 1 })),
    until: dayIn(now),
  };
};

/** The key of an account's insights: `<workspace> <account> <since> <until>`. */
export const insightsKey = (
  workspaceId: string,
  accountId: string,
  range: AccountDays
): string => `${workspaceId} ${accountId} ${range.since} ${range.until}`;

const insightsInput = (key: string) => {
  const [workspaceId = "", accountId = "", since = "", until = ""] =
    key.split(" ");

  return {
    input: { adAccountId: AdAccountId.make(accountId), since, until },
    workspaceId,
  };
};

/** An ad account's numbers per day over a range of its calendar (`insightsKey`). */
export const accountInsightsAtom = Atom.family((key: string) => {
  const { input, workspaceId } = insightsInput(key);

  return domainRuntime
    .atom(
      AdsApi.Client.pipe(
        Effect.flatMap((ads) =>
          ads.AccountInsights(input, inWorkspace(workspaceId))
        )
      )
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)));
});

/** An ad account's campaigns with their numbers over a range (`insightsKey`). */
export const campaignInsightsAtom = Atom.family((key: string) => {
  const { input, workspaceId } = insightsInput(key);

  return domainRuntime
    .atom(
      AdsApi.Client.pipe(
        Effect.flatMap((ads) =>
          ads.CampaignInsights(input, inWorkspace(workspaceId))
        )
      )
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)));
});

/** The key of a post's boosts: `<workspace> <post>`. */
export const postKey = (workspaceId: string, postId: string): string =>
  `${workspaceId} ${postId}`;

/** A post's paid numbers: each boost of it with what its campaign spent and did (`postKey`). */
export const postInsightsAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      AdsApi.Client.pipe(
        Effect.flatMap((ads) =>
          ads.PostInsights(
            { postId: PostId.make(postId) },
            inWorkspace(workspaceId)
          )
        )
      )
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)));
});

/** A post's boosts, newest first, each with what it was asked. */
export const postBoostsAtom = Atom.family((key: string) => {
  const [workspaceId = "", postId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      Effect.gen(function* read() {
        const ads = yield* AdsApi.Client;
        const options = inWorkspace(workspaceId);

        const rows: readonly BoostRow[] = yield* everyPage((after) =>
          ads.Boosts(
            { postId: PostId.make(postId) },
            pageOptions(workspaceId, after, 100)
          )
        );

        return yield* Effect.forEach(
          rows,
          (row) =>
            ads.Details.get(BoostId.make(row.boostId), options).pipe(
              Effect.map((details) =>
                details === null || details._tag !== "Asked" ? null : details
              ),
              Effect.catch(() => Effect.succeed(null)),
              Effect.map((details): Boost => boostOf(row, details))
            ),
          { concurrency: 4 }
        );
      })
    )
    .pipe(Atom.withReactivity(adsChanged(workspaceId)));
});

interface AdsCommand {
  readonly workspaceId: string;
  /** The id of an earlier try whose answer was lost, sent again. */
  readonly commandId?: string;
}

/** Allows an ad account to spend up to a monthly ceiling, or changes it. */
export const allowSpending = domainRuntime.fn(
  (
    input: AdsCommand & {
      readonly account: Pick<AdAccount, "currency" | "id">;
      readonly amount: number;
    }
  ) =>
    AdsApi.Client.pipe(
      Effect.flatMap((ads) =>
        sendOnce(
          (commandId) =>
            ads.AllowSpending(
              {
                adAccountId: AdAccountId.make(input.account.id),
                ceiling: {
                  amount: input.amount,
                  currency: Currency.make(input.account.currency),
                },
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(adsChanged(input.workspaceId)))
);

/** Stops an ad account spending through Peal. */
export const stopSpending = domainRuntime.fn(
  (input: AdsCommand & { readonly accountId: string }) =>
    AdsApi.Client.pipe(
      Effect.flatMap((ads) =>
        sendOnce(
          (commandId) =>
            ads.StopSpending(
              { adAccountId: AdAccountId.make(input.accountId) },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(adsChanged(input.workspaceId)))
);

/** Disconnects an ad account from the workspace. */
export const disconnectAdAccount = domainRuntime.fn(
  (input: AdsCommand & { readonly accountId: string }) =>
    AdsApi.Client.pipe(
      Effect.flatMap((ads) =>
        sendOnce(
          (commandId) =>
            ads.DisconnectAdAccount(
              { adAccountId: AdAccountId.make(input.accountId) },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(adsChanged(input.workspaceId)))
);

/** A boost as the dialog asks for it. */
export interface NewBoost {
  /** Made once, when the review opens: a retry asks for the same boost. */
  readonly boostId: string;
  readonly accountId: string;
  readonly postId: string;
  readonly targetId: string;
  readonly budget: Budget;
  readonly currency: string;
  readonly startsAt: DateTime.Utc | null;
  readonly endsAt: DateTime.Utc;
  readonly targeting: Targeting;
  readonly specialAdCategory: SpecialAdCategory;
  readonly beneficiary: string | null;
  readonly payer: string | null;
}

/** A new boost's id, made once per review. */
export const newBoostId = (): string =>
  `bst_${globalThis.crypto.randomUUID().replaceAll("-", "")}`;

/**
 * Asks for a boost. The boost's own id makes a second ask of the same
 * boost answer the first; the command's id keeps a lost answer's retry
 * from counting twice.
 */
export const requestBoost = domainRuntime.fn(
  (input: AdsCommand & { readonly boost: NewBoost }) =>
    AdsApi.Client.pipe(
      Effect.flatMap((ads) =>
        sendOnce(
          (commandId) =>
            ads.RequestBoost(
              {
                adAccountId: AdAccountId.make(input.boost.accountId),
                beneficiary: input.boost.beneficiary,
                boostId: BoostId.make(input.boost.boostId),
                budget: input.boost.budget,
                currency: Currency.make(input.boost.currency),
                endsAt: input.boost.endsAt,
                payer: input.boost.payer,
                postId: PostId.make(input.boost.postId),
                specialAdCategory: input.boost.specialAdCategory,
                startsAt: input.boost.startsAt,
                targetId: PostTargetId.make(input.boost.targetId),
                targeting: input.boost.targeting,
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(adsChanged(input.workspaceId)))
);

/** Stops a boost for good. */
export const stopBoost = domainRuntime.fn(
  (input: AdsCommand & { readonly boostId: string }) =>
    AdsApi.Client.pipe(
      Effect.flatMap((ads) =>
        sendOnce(
          (commandId) =>
            ads.StopBoost(
              { boostId: BoostId.make(input.boostId) },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(adsChanged(input.workspaceId)))
);
