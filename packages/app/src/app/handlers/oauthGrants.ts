import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Command, Subscription } from "effect/ui";
import {
  fetchOAuthConsentDetailsRemote,
  fetchOAuthGrantsRemote,
} from "../../api/PealBackendClient.ts";
import { RevokeOAuthGrantCommand } from "../AppCommands.ts";
import { activeWorkspaceOf, appendToast } from "../AppHelpers.ts";
import type { AppModel, AppMsg, AppUpdate } from "./shared.ts";
import { AppMessage, isLiveMutating } from "./shared.ts";

/** The signed authorization request the consent page answers. */
export const consentQueryOf = (model: Pick<AppModel, "route">): string =>
  (globalThis.window?.location?.search?.slice(1) ?? "") ||
  (model.route._tag === "OAuthConsent"
    ? new URLSearchParams(
        Object.entries(model.route.search).flatMap(([key, value]) =>
          value !== undefined ? [[key, value] satisfies [string, string]] : [],
        ),
      ).toString()
    : "");

/** Whose connected apps the open page lists: a workspace id, or empty for the person's own. */
const oauthGrantsWorkspaceOf = (model: AppModel): string | null => {
  if (model.route._tag === "AccountSettingsSecurity") {
    return "";
  }
  const workspaceId = activeWorkspaceOf(model.snapshot).id;

  return model.route._tag === "SettingsOAuthApps" && workspaceId.length > 0 ? workspaceId : null;
};

export const oauthSubscriptions = (model: AppModel) => {
  const signedIn = isLiveMutating(model) && model.authStatus === "authenticated";
  const grantsWorkspaceId = signedIn ? oauthGrantsWorkspaceOf(model) : null;

  return [
    signedIn &&
      model.route._tag === "OAuthConsent" &&
      Subscription.make("oauthConsentDetails", consentQueryOf(model), (oauthQuery) =>
        Stream.fromEffect(
          Effect.promise(() => fetchOAuthConsentDetailsRemote(oauthQuery)).pipe(
            Effect.map((res) =>
              AppMessage.OAuthConsentDetailsLoaded({
                details: res.ok ? res.data : null,
                error: res.ok ? null : res.error,
              }),
            ),
          ),
        ),
      ),
    grantsWorkspaceId !== null &&
      Subscription.make("oauthGrants", grantsWorkspaceId, (workspaceId) =>
        Stream.fromEffect(
          Effect.promise(() => fetchOAuthGrantsRemote(workspaceId)).pipe(
            Effect.map((res) =>
              AppMessage.OAuthGrantsLoaded({
                error: res.ok ? null : res.error,
                grants: res.ok ? res.data.grants : [],
                workspaceId,
              }),
            ),
          ),
        ),
      ),
  ];
};

export const oauthGrantHandlers = {
  OAuthConsentDetailsLoaded: (
    $: AppUpdate<"OAuthConsentDetailsLoaded">,
    { details, error }: AppMsg<"OAuthConsentDetailsLoaded">,
  ) =>
    $.evolve({
      authError: error,
      oauthConsentDetails: details,
      // With several workspaces the person has to pick one; Peal never guesses.
      oauthConsentWorkspaceId:
        details?.workspaceIds.length === 1 ? (details.workspaceIds[0] ?? "") : "",
    }),

  OAuthGrantRevokeCompleted: (
    $: AppUpdate<"OAuthGrantRevokeCompleted">,
    { error, grantId, ok }: AppMsg<"OAuthGrantRevokeCompleted">,
  ) => {
    const seq = $.model.nextSeq;
    const list = $.model.oauthGrants;

    return $.evolve({
      nextSeq: seq + 1,
      ...(ok && list !== null
        ? {
            oauthGrants: {
              ...list,
              grants: list.grants.filter((grant) => grant.id !== grantId),
            },
          }
        : {}),
      toasts: ok
        ? appendToast($.model.toasts, seq, "Access revoked", "success")
        : appendToast(
            $.model.toasts,
            seq,
            "Couldn't revoke access",
            "danger",
            error ?? "Try again.",
          ),
    });
  },

  OAuthGrantsLoaded: (
    $: AppUpdate<"OAuthGrantsLoaded">,
    { error, grants, workspaceId }: AppMsg<"OAuthGrantsLoaded">,
  ) =>
    workspaceId === oauthGrantsWorkspaceOf($.model)
      ? $.evolve({ oauthGrants: { error, grants, workspaceId } })
      : $.model,

  RevokedOAuthGrant: (
    $: AppUpdate<"RevokedOAuthGrant">,
    { grantId }: AppMsg<"RevokedOAuthGrant">,
  ) => {
    const workspaceId = oauthGrantsWorkspaceOf($.model);

    if (workspaceId === null || !isLiveMutating($.model)) {
      return $.model;
    }

    return $.set($.model).run(
      RevokeOAuthGrantCommand.make({ grantId, workspaceId }).pipe(
        Command.map((res) => {
          // Not found means someone else ended this access first, which is what the person wanted.
          const ended = res.ok || res.status === 404;

          return AppMessage.OAuthGrantRevokeCompleted({
            error: ended ? null : res.error,
            grantId,
            ok: ended,
          });
        }),
      ),
    );
  },

  SelectedOAuthConsentWorkspace: (
    $: AppUpdate<"SelectedOAuthConsentWorkspace">,
    { workspaceId }: AppMsg<"SelectedOAuthConsentWorkspace">,
  ) => $.evolve({ authError: null, oauthConsentWorkspaceId: workspaceId }),
};
