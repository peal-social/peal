import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import type { ReviewTarget } from "../../state/ReviewContent.ts";
import type { ComposerTikTokOptions } from "../../state/WorkspaceData.ts";

/** TikTok's audit asks for these two sentences word for word. */
export const TIKTOK_DISCLOSURE_INCOMPLETE =
  "You need to indicate if your content promotes yourself, a third party, or both.";
export const TIKTOK_BRANDED_CANNOT_BE_PRIVATE =
  "Branded content visibility cannot be set to private.";

/** What a Direct Post says it promotes. A post saved through the API can name a brand on its own. */
export const tikTokDisclosureOf = (options: ComposerTikTokOptions | undefined) => {
  const isBrandedContent = options?.brandContent === true;
  const isYourBrand = options?.brandOrganic === true;

  return {
    isBrandedContent,
    isDisclosed: options?.commercialContent === true || isBrandedContent || isYourBrand,
    isYourBrand,
  };
};

const consentLink = <M>(h: Html.H<M>, link: { readonly href: string; readonly label: string }) =>
  h.a
    .attrs({ href: link.href, rel: "noopener noreferrer", target: "_blank" })
    .class("underline hover:text-foreground")
    .children(link.label);

/** What a person agrees to by posting to TikTok. It goes right before the button that posts. */
export const tikTokConsent = <M>(
  h: Html.H<M>,
  {
    className,
    isBrandedContent,
  }: { readonly className?: string; readonly isBrandedContent: boolean },
) =>
  h.p
    .attr("data-slot", "tiktok-consent")
    .class(className ?? "text-xs text-muted-foreground")
    .children(
      "By posting, you agree to TikTok's ",
      ...(isBrandedContent
        ? [
            consentLink(h, {
              href: "https://www.tiktok.com/legal/bc-policy",
              label: "Branded Content Policy",
            }),
            " and ",
          ]
        : []),
      consentLink(h, {
        href: "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en",
        label: "Music Usage Confirmation",
      }),
      ".",
    );

/** The same sentence before an approval, when one of the accounts posts straight to TikTok. */
export const tikTokApprovalConsent = <M>(
  h: Html.H<M>,
  targets: readonly ReviewTarget[] | undefined,
) => {
  const consents = (targets ?? []).flatMap(({ tiktokConsent }) => tiktokConsent ?? []);

  return (
    Array.isReadonlyArrayNonEmpty(consents) &&
    tikTokConsent(h, { isBrandedContent: consents.includes("branded") })
  );
};
