import {
  pealBadge,
  pealButton,
  pealCallout,
  pealSettingsGroup,
  pealSettingsGroupItem,
  pealSettingsGroupRow,
} from "@peal/ui/app";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { Html } from "effect/ui/html";
import type { OAuthGrantRemote } from "../../api/PealBackendClient.ts";

interface ConnectedAppsCardOptions<M> {
  readonly emptyText: string;
  readonly error: string | null;
  /** Null while the list loads. */
  readonly grants: readonly OAuthGrantRemote[] | null;
  readonly key: string;
  readonly onRevoke: (grantId: string) => M;
  /** Who or what the grant belongs to: the member on a workspace page, the workspace on a personal one. */
  readonly ownerLabel: (grant: OAuthGrantRemote) => string;
}

const connectedOn = (createdAtIso: string | null): string | null =>
  Option.fromNullishOr(createdAtIso).pipe(
    Option.flatMap(DateTime.make),
    Option.map(
      (at) => `Connected ${DateTime.formatUtc(at, { dateStyle: "medium", locale: "en-US" })}`,
    ),
    Option.getOrNull,
  );

/** Lists the apps and agents that hold access through the consent page, each with a way to end it. */
export const connectedAppsCard = <M>(h: Html.H<M>, options: ConnectedAppsCardOptions<M>) => {
  if (options.error !== null) {
    return pealCallout(h, {
      body: options.error,
      key: options.key,
      title: "Couldn't load connected apps",
      tone: "danger",
    });
  }

  const grants = options.grants ?? [];

  return pealSettingsGroup(h, {
    children:
      grants.length === 0
        ? [
            pealSettingsGroupRow(h, {
              children: [
                h.p
                  .class("text-sm text-gray-500 dark:text-obsidian-400")
                  .children(
                    options.grants === null ? "Loading connected apps…" : options.emptyText,
                  ),
              ],
            }),
          ]
        : grants.map((grant) =>
            pealSettingsGroupItem(h, {
              children: [
                grant.selfRegistered && pealBadge(h, { label: "Unverified name", tone: "yellow" }),
                pealButton(h, {
                  ariaLabel: `Revoke access for ${grant.clientName}, ${options.ownerLabel(grant)}`,
                  children: ["Revoke"],
                  onPress: options.onRevoke(grant.id),
                  size: "sm",
                  variant: "secondary",
                }),
              ],
              description: [
                options.ownerLabel(grant),
                connectedOn(grant.createdAtIso),
                grant.scopes.join(" "),
              ]
                .filter((part) => part !== null)
                .join(" · "),
              key: grant.id,
              layout: "inline",
              title: grant.clientName,
            }),
          ),
    key: options.key,
    title: "Connected apps",
  });
};
