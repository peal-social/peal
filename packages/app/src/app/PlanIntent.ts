import type { PlanTier } from "@peal/shared/Pricing";
import * as Schema from "effect/Schema";
import { readPlanIntent, savePlanIntent } from "../persistence/AppPersistence.ts";
import { AppRoute } from "../routes.ts";
import type { WorkspaceSnapshot } from "../state/WorkspaceData.ts";
import { activeWorkspaceOf } from "./AppHelpers.ts";

/** The plans someone can buy at sign-up. */
export const PaidPlan = Schema.Literals(["pro", "agency", "scale"]);
export type PaidPlan = typeof PaidPlan.Type;

export const isPaidPlan = Schema.is(PaidPlan);

/** The `?plan=` of a page people arrive on from the pricing page, as written. */
const planParamOf = (route: AppRoute): string | undefined =>
  route._tag === "Signup" || route._tag === "OnboardingWelcome" ? route.search.plan : undefined;

/** The paid plan a page's address asks for. Free and unknown ones are no plan to buy. */
export const paidPlanOfRoute = (route: AppRoute): PaidPlan | null => {
  const plan = planParamOf(route);

  return isPaidPlan(plan) ? plan : null;
};

export const planSearchOf = (plan: PaidPlan | null): { readonly plan?: PaidPlan } =>
  plan === null ? {} : { plan };

/** Where a new account continues, with the plan it came for. */
export const welcomePathOf = (plan: PaidPlan | null): string =>
  AppRoute.OnboardingWelcome.href({ search: planSearchOf(plan) });

/** Where Google or GitHub sends someone back to: the page they wanted, or the plan they came for. */
export const socialCallbackPathOf = (route: AppRoute): string => {
  const redirect =
    route._tag === "Login" || route._tag === "Signup" ? route.search.redirect : undefined;
  const plan = paidPlanOfRoute(route);

  return redirect ?? (plan === null ? "/" : welcomePathOf(plan));
};

/**
 * Keeps the plan in this tab while the person signs in elsewhere, or forgets the last one when
 * they now sign up without a plan.
 */
export const rememberPlanIntent = (route: AppRoute): void => {
  if (route._tag === "Signup") {
    savePlanIntent(paidPlanOfRoute(route));
  }
};

/** The plan a person who just signed in came for. The tab forgets it, so it works only once. */
export const takePlanIntent = (route: AppRoute): PaidPlan | null => {
  const isArrival =
    route._tag === "Index" ||
    route._tag === "Login" ||
    route._tag === "Signup" ||
    route._tag === "OnboardingWelcome";
  if (!isArrival) {
    return null;
  }

  const remembered = readPlanIntent();
  savePlanIntent(null);

  return planParamOf(route) === undefined && isPaidPlan(remembered)
    ? remembered
    : paidPlanOfRoute(route);
};

/** Whether buying this plan first shows its terms, which the buyer has to accept. */
export const needsPreCheckoutConfirmation = (
  model: {
    readonly isDemoMode: boolean;
    readonly serverBillingEnabled: boolean | null;
    readonly snapshot: WorkspaceSnapshot;
  },
  tier: PlanTier,
): tier is PaidPlan =>
  isPaidPlan(tier) &&
  model.serverBillingEnabled === true &&
  !model.isDemoMode &&
  activeWorkspaceOf(model.snapshot).planTier === "free";

/**
 * Opens the purchase someone came for once the billing page shows. A page change closes every
 * modal, so it can't open before.
 */
export const checkoutIntentPatchOf = (
  model: Parameters<typeof needsPreCheckoutConfirmation>[0] & {
    readonly checkoutIntent: PaidPlan | null;
  },
  route: AppRoute,
) => {
  const plan = model.checkoutIntent;
  if (plan === null || route._tag !== "SettingsBilling") {
    return {};
  }

  return {
    checkoutIntent: null,
    ...(needsPreCheckoutConfirmation(model, plan)
      ? { activeModal: "confirmCheckout" as const, checkoutConfirmTier: plan }
      : {}),
  };
};
