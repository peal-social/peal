import { pealButton, pealStandaloneCard } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { AccountChoice } from "../../api/PealBackendClient.ts";

interface ChooseAccountViewOptions<M> {
  readonly choice: AccountChoice;
  /** The account being connected, or `null` while the person still chooses. */
  readonly connectingId: string | null;
  readonly error: string | null;
  readonly onCancel: M;
  readonly onChoose: (externalAccountId: string) => M;
}

const titles: Readonly<Record<AccountChoice["provider"], string>> = {
  facebook: "Choose a Facebook Page",
  google: "Choose a Google Ads account",
  instagram: "Choose an Instagram account",
  linkedin: "Choose a LinkedIn Page",
  meta: "Choose a Meta ad account",
};

const accountButtonLabel = ({
  isConnected,
  isConnecting,
}: {
  readonly isConnected: boolean;
  readonly isConnecting: boolean;
}): string => {
  if (isConnecting) {
    return "Connecting…";
  }

  return isConnected ? "Reconnect" : "Connect";
};

/** `/oauth/choose`: asks which account to connect when a sign-in reached several. */
export const chooseAccountView = <M>(h: Html.H<M>, options: ChooseAccountViewOptions<M>) => {
  const { choice, connectingId } = options;

  return pealStandaloneCard(h, {
    children: [
      h.ul
        .class(
          "divide-y divide-ui-border-base overflow-hidden rounded-lg bg-ui-bg-base shadow-elevation-card-rest txt-compact-small",
        )
        .children(
          choice.accounts.map((account) => {
            const label = accountButtonLabel({
              isConnected: account.connected,
              isConnecting: connectingId === account.externalAccountId,
            });

            return h.li
              .key(account.externalAccountId)
              .class(
                "flex items-center justify-between gap-4 px-4 py-3 transition-fg hover:bg-ui-bg-base-hover",
              )
              .children(
                h.div
                  .class("min-w-0 break-words")
                  .children(
                    h.p
                      .class("txt-compact-small-plus text-ui-fg-base")
                      .children(account.displayName),
                    h.p.class("txt-compact-xsmall text-ui-fg-subtle").children(account.detail),
                  ),
                pealButton(h, {
                  ariaLabel: `${label}: ${account.displayName} ${account.detail}`,
                  children: [label],
                  className: "shrink-0",
                  disabled: connectingId !== null,
                  onPress: options.onChoose(account.externalAccountId),
                  size: "sm",
                  variant: "secondary",
                }),
              );
          }),
        ),
      pealButton(h, {
        children: ["Cancel"],
        className: "w-full",
        disabled: connectingId !== null,
        onPress: options.onCancel,
        size: "lg",
        variant: "ghost",
      }),
    ],
    description: "To add another one, connect again and pick it.",
    error: options.error,
    markIdPrefix: "choose-account-mark",
    title: titles[choice.provider],
  });
};
