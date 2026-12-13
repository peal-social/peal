import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { WorkspaceNotFound } from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { CalendarMonth, monthOf, periodId } from "peal-domain-billing/Period/Period.id";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { answer, atSurface, workspaceOf } from "./Domain.ts";

/** The workspace a request acts in and its members: the access model's `Members` view. */
export const WorkspaceGroupLive = HttpApiBuilder.group(PublicApi, "workspace", (handlers) =>
  Effect.gen(function* () {
    const access = yield* AccessApi.Client;

    const roster = Effect.fn(function* (
      headers: { readonly "peal-workspace"?: string },
      request: { readonly headers: Parameters<typeof atSurface>[1] },
    ) {
      const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
      const members = yield* access.Members.get(workspaceId, {
        headers: atSurface("api", request.headers),
      }).pipe(answer({}));
      if (members === null) return yield* WorkspaceNotFound.make({});

      return { workspaceId, members };
    });
    return handlers
      .handle(
        "get",
        Effect.fn(function* ({ headers, request }) {
          const { workspaceId, members } = yield* roster(headers, request);

          return {
            id: workspaceId,
            name: members.name,
            slug: members.slug,
            twoStepRequired: members.twoStepRequired,
          };
        }),
      )
      .handle(
        "members",
        Effect.fn(function* ({ headers, request }) {
          const { members } = yield* roster(headers, request);

          return {
            items: Object.entries(members.members)
              .toSorted(([a], [b]) => {
                if (a < b) return -1;
                if (a > b) return 1;
                return 0;
              })
              .map(([userId, role]) => ({ userId, role })),
          };
        }),
      );
  }),
);

const zero = { used: 0, billed: 0, charge: 0, reports: 0 };

/**
 * A month's usage of the customer that pays for the workspace, the bytes
 * its files count, and the plan's limits. The billing model's `Standing`
 * and `Usage` views judge the caller (billing:read in the paying workspace);
 * who pays and the limits come from its internal Api, read only once the
 * caller is admitted.
 */
export const UsageGroupLive = HttpApiBuilder.group(PublicApi, "usage", (handlers) =>
  Effect.gen(function* () {
    const billing = yield* BillingApi.Client;
    const billingInternal = yield* BillingInternalApi.Client;
    const media = yield* MediaApi.Client;
    const socialAccounts = yield* SocialAccountsApi.Client;

    return handlers.handle(
      "get",
      Effect.fn(function* ({ headers, query, request }) {
        const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
        const asCaller = { headers: atSurface("api", request.headers) };
        // The contract's pattern is the model's: any month it lets through is one.
        let month: CalendarMonth;
        if (query.month === undefined) {
          const now = yield* DateTime.now;
          month = monthOf(now);
        } else {
          month = CalendarMonth.make(query.month);
        }
        const payer = yield* billingInternal.Payer.get(workspaceId).pipe(Effect.orDie);
        const customerId = payer?.customerId ?? workspaceId;
        // The caller's permission is checked here, before anything is read for them.
        const standing = yield* billing.Standing.get(customerId, asCaller).pipe(answer({}));
        const usage = yield* billing.Usage.get(periodId(customerId, month), asCaller).pipe(
          answer({}),
        );
        const storage = yield* media.Usage.get(workspaceId, asCaller).pipe(answer({}));
        const roster = yield* socialAccounts.Roster.get(workspaceId, asCaller).pipe(answer({}));
        const limits = yield* billingInternal
          .Limits({ workspaceId, socialAccounts: Object.keys(roster?.accounts ?? {}).length })
          .pipe(Effect.orDie);

        const meters = usage?.meters;
        const meter = (
          count:
            | { readonly used: number; readonly billed: number; readonly charge: number }
            | undefined,
        ) => ({
          used: count?.used ?? 0,
          billed: count?.billed ?? 0,
          chargeCents: count?.charge ?? 0,
        });
        const bills = limits.plan !== null;
        return {
          month,
          billing: bills,
          plan: bills ? (standing?.plan ?? limits.plan) : null,
          standing: bills ? (standing?.standing ?? limits.standing) : null,
          meters: {
            posts: meter(meters?.posts ?? zero),
            assistantRequests: meter(meters?.assistantRequests),
            assistantImages: meter(meters?.assistantImages),
            outboundMessages: meter(meters?.outboundMessages),
            managedAds: meter(meters?.managedAds),
            automationRuns: meter(meters?.automationRuns),
            xApi: meter(meters?.xApi),
          },
          chargeCents: usage?.charge ?? 0,
          storageBytes: storage?.bytes ?? 0,
          limits: {
            socialAccounts: limits.limits.socialAccounts,
            members: limits.limits.members,
            postsPerMonth: limits.limits.scheduledPosts,
            assistantRequestsPerDay: limits.limits.assistantRequests,
            storageBytes: limits.limits.mediaStorage,
          },
        };
      }),
    );
  }),
);
