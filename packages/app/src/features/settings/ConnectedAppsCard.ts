import {
  PealBadge,
  PealButton,
  PealCallout,
  PealSettingsFormCard,
  PealSettingsListCard,
} from "@peal/ui/app";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { Html } from "effect/ui/html";
import type { OAuthGrantRemote } from "../../api/PealBackendClient.ts";

interface ConnectedAppsCardOptions<M> {
  readonly description: string;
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
export const ConnectedAppsCard = <M>(h: Html.H<M>, options: ConnectedAppsCardOptions<M>) =>
  PealSettingsFormCard(h, {
    children: [
      options.error !== null &&
        PealCallout(h, {
          body: options.error,
          title: "Couldn't load connected apps",
          tone: "danger",
        }),
      options.error === null &&
        (options.grants === null || options.grants.length === 0) &&
        h.p
          .class("text-xs text-muted-foreground")
          .children(options.grants === null ? "Loading connected apps…" : options.emptyText),
      options.grants !== null &&
        options.grants.length > 0 &&
        PealSettingsListCard(h, {
          children: options.grants.map((grant) =>
            h.div
              .key(grant.id)
              .class(
                "flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40",
              )
              .children(
                h.div
                  .class("min-w-0 flex-1 space-y-1")
                  .children(
                    h.div
                      .class("flex flex-wrap items-center gap-2")
                      .children(
                        h.p
                          .class("text-[13px] font-medium text-foreground break-words")
                          .children(grant.clientName),
                        grant.selfRegistered &&
                          PealBadge(h, { label: "Unverified name", tone: "yellow" }),
                      ),
                    h.p
                      .class("text-muted-foreground break-words")
                      .children(
                        [options.ownerLabel(grant), connectedOn(grant.createdAtIso)]
                          .filter((part) => part !== null)
                          .join(" · "),
                      ),
                    h.p
                      .class("font-mono text-[11px] text-muted-foreground break-words")
                      .children(grant.scopes.join(" ")),
                  ),
                PealButton(h, {
                  ariaLabel: `Revoke access for ${grant.clientName}, ${options.ownerLabel(grant)}`,
                  children: ["Revoke access"],
                  onPress: options.onRevoke(grant.id),
                  size: "sm",
                  variant: "secondary",
                }),
              ),
          ),
        }),
    ],
    description: options.description,
    fullWidth: true,
    key: options.key,
    title: "Connected apps",
  });
