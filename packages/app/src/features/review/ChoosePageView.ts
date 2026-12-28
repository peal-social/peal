import type { SocialPlatform } from "@peal/shared/Platforms";
import { pealButton, pealStandaloneCard } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { PageChoice } from "../../api/PealBackendClient.ts";

interface ChoosePageViewOptions<M> {
  readonly choice: PageChoice;
  /** The Page being connected, or `null` while the person still chooses. */
  readonly connectingId: string | null;
  readonly error: string | null;
  readonly onCancel: M;
  readonly onChoose: (externalAccountId: string) => M;
}

const titleOf = (platform: SocialPlatform): string => {
  if (platform === "instagram") {
    return "Choose an Instagram account";
  }

  return platform === "linkedin" ? "Choose a LinkedIn Page" : "Choose a Facebook Page";
};

const pageButtonLabel = ({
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

/** `/oauth/choose`: asks which Page to connect when a sign-in reached several. */
export const choosePageView = <M>(h: Html.H<M>, options: ChoosePageViewOptions<M>) => {
  const { choice, connectingId } = options;

  return pealStandaloneCard(h, {
    children: [
      h.ul
        .class(
          "divide-y divide-gray-200 rounded-2xl border border-gray-200 bg-white text-sm dark:divide-obsidian-700 dark:border-obsidian-700 dark:bg-obsidian-900",
        )
        .children(
          choice.pages.map((page) => {
            const label = pageButtonLabel({
              isConnected: page.connected,
              isConnecting: connectingId === page.externalAccountId,
            });

            return h.li
              .key(page.externalAccountId)
              .class("flex items-center justify-between gap-4 px-4 py-3")
              .children(
                h.div
                  .class("min-w-0 break-words")
                  .children(
                    h.p
                      .class("font-medium text-gray-950 dark:text-white")
                      .children(page.displayName),
                    h.p.class("text-gray-500 dark:text-obsidian-400").children(page.handle),
                  ),
                pealButton(h, {
                  ariaLabel: `${label}: ${page.displayName} ${page.handle}`,
                  children: [label],
                  className: "shrink-0",
                  disabled: connectingId !== null,
                  onPress: options.onChoose(page.externalAccountId),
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
    markIdPrefix: "choose-page-mark",
    title: titleOf(choice.platform),
  });
};
