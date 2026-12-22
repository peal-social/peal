import { Command } from "effect/ui";
import type { AnalyticsConsent } from "../../telemetry/AnalyticsConsent.ts";
import { SaveAnalyticsConsentCommand } from "../AppCommands.ts";
import { appendToast } from "../AppHelpers.ts";
import type { AppModel, AppMsg, AppUpdate } from "./shared.ts";
import { isLiveMutating, isPublicUnauthRoute } from "./shared.ts";

/** Returns the signed-in account ID only when live, authenticated, and outside public unauth routes. */
export const analyticsUserIdOf = (model: AppModel): string | null => {
  if (
    !isLiveMutating(model) ||
    model.authStatus !== "authenticated" ||
    isPublicUnauthRoute(model.route)
  ) {
    return null;
  }

  const userId = model.snapshot.account.id?.trim() ?? "";
  return userId.length > 0 ? userId : null;
};

/** Returns the active user's resolved analytics consent, or `"unavailable"` if unbound or mismatched. */
export const effectiveAnalyticsConsentOf = (model: AppModel): AnalyticsConsent => {
  const userId = analyticsUserIdOf(model);
  if (userId === null || model.analyticsConsentUserId !== userId) {
    return "unavailable";
  }

  return model.analyticsConsent;
};

export const privacyHandlers = {
  ChoseAnalyticsConsent: (
    $: AppUpdate<"ChoseAnalyticsConsent">,
    { choice }: AppMsg<"ChoseAnalyticsConsent">,
  ) => {
    const userId = $.model.snapshot.account.id?.trim() ?? "";
    if (
      !isLiveMutating($.model) ||
      userId.length === 0 ||
      $.model.analyticsConsentUserId !== userId ||
      $.model.analyticsConsent === "unavailable" ||
      $.model.analyticsConsent === choice
    ) {
      return $.model;
    }

    const seq = $.model.nextSeq;

    return $.evolve({
      analyticsConsent: choice,
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        choice === "granted" ? "Product analytics turned on" : "Product analytics turned off",
        "info",
      ),
    }).run(SaveAnalyticsConsentCommand.make({ choice, userId }).pipe(Command.asNoop));
  },

  ResolvedAnalyticsConsent: (
    $: AppUpdate<"ResolvedAnalyticsConsent">,
    { consent, userId }: AppMsg<"ResolvedAnalyticsConsent">,
  ) => {
    const currentUserId = $.model.snapshot.account.id?.trim() ?? "";
    if (currentUserId.length === 0 || userId !== currentUserId) {
      return $.model;
    }

    if ($.model.analyticsConsent === consent && $.model.analyticsConsentUserId === userId) {
      return $.model;
    }

    return $.evolve({
      analyticsConsent: consent,
      analyticsConsentUserId: userId,
    });
  },
};
