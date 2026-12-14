import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { TikTokPrivacyLevel } from "peal-domain-publishing/Rules/TargetOptions";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { asPublishingPlatform, type RequiredPlatformOptions } from "#editor/composer-rules";
import { PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { Input } from "#ui/input";

const TIKTOK_PRIVACY_OPTIONS: ReadonlyArray<{
  readonly value: TikTokPrivacyLevel;
  readonly label: string;
}> = [
  { value: "PUBLIC_TO_EVERYONE", label: t("composer.platformOptions.tiktokPublic") },
  { value: "MUTUAL_FOLLOW_FRIENDS", label: t("composer.platformOptions.tiktokFriends") },
  { value: "FOLLOWER_OF_CREATOR", label: t("composer.platformOptions.tiktokFollowers") },
  { value: "SELF_ONLY", label: t("composer.platformOptions.tiktokPrivate") },
];

/**
 * Minimal, zero-clutter fields rendered ONLY when a selected platform requires
 * extra metadata before publishing/scheduling (`peal-domain-publishing/Rules/OptionProblems`):
 * - YouTube: `title` + `madeForKids`
 * - TikTok: `privacyLevel`
 * - Pinterest: `boardId`
 *
 * Returns `undefined` for all other platforms.
 */
export const PlatformRequiredFields = <Msg>(
  h: Html.H<Msg>,
  props: {
    readonly platforms: ReadonlyArray<Platform | null>;
    readonly value: RequiredPlatformOptions;
    readonly disabled: boolean;
    readonly idPrefix: string;
    readonly onChange: (next: RequiredPlatformOptions) => Msg;
  },
): View.Content<Msg> | undefined => {
  const pubPlatforms = new Set(
    props.platforms.map(asPublishingPlatform).filter((p): p is NonNullable<typeof p> => p !== null),
  );
  const needsYouTube = pubPlatforms.has("youtube");
  const needsTikTok = pubPlatforms.has("tiktok");
  const needsPinterest = pubPlatforms.has("pinterest");

  if (!needsYouTube && !needsTikTok && !needsPinterest) {
    return undefined;
  }

  return h.div
    .key(`${props.idPrefix}-platform-required`)
    .class(
      "flex flex-col gap-2.5 rounded-control border-[0.5px] border-hairline bg-surface-subtle/60 px-3 py-2.5",
    )
    .children(
      h.span
        .class("text-[11px] font-medium text-ink-tertiary")
        .children(t("composer.platformOptions.heading")),

      needsYouTube &&
        h.div
          .key(`${props.idPrefix}-req-youtube`)
          .class("flex flex-col gap-1.5")
          .children(
            h.div.class("flex items-center gap-1.5").children(
              PlatformLogo(h, "youtube", { class: "size-3.5 shrink-0" }),
              h.label
                .attrs({ for: `${props.idPrefix}-yt-title` })
                .class("text-[11.5px] font-medium text-ink-secondary")
                .children(t("composer.platformOptions.youtubeTitle")),
            ),
            Input(h, {
              props: { value: props.value.youtubeTitle, disabled: props.disabled },
              onUpdate: ({ value }) => props.onChange({ ...props.value, youtubeTitle: value }),
              class: "h-7 text-xs",
            }).attrs({
              id: `${props.idPrefix}-yt-title`,
              name: `${props.idPrefix}-yt-title`,
              maxlength: "100",
              placeholder: t("composer.platformOptions.youtubeTitlePlaceholder"),
            }),
            h.div.class("flex flex-wrap items-center justify-between gap-2 pt-0.5").children(
              h.span
                .class("text-[11.5px] text-ink-tertiary")
                .children(t("composer.platformOptions.youtubeAudience")),
              h.div
                .attrs({
                  role: "group",
                  "aria-label": t("composer.platformOptions.youtubeAudience"),
                })
                .class("inline-flex items-center gap-1")
                .children(
                  h.button
                    .attrs({
                      type: "button",
                      disabled: props.disabled ? "" : undefined,
                      "aria-pressed": props.value.youtubeMadeForKids === false ? "true" : "false",
                    })
                    .class(
                      cn(
                        "inline-flex h-6 cursor-pointer items-center rounded-full border-[0.5px] px-2.5 text-[11px] font-medium transition-[background-color,border-color,color] duration-120",
                        props.value.youtubeMadeForKids === false
                          ? "border-brand/60 bg-surface-active text-ink-primary"
                          : "border-hairline bg-canvas text-ink-secondary hover:text-ink-primary",
                      ),
                    )
                    .on("click", props.onChange({ ...props.value, youtubeMadeForKids: false }))
                    .children(t("composer.platformOptions.youtubeNotForKids")),
                  h.button
                    .attrs({
                      type: "button",
                      disabled: props.disabled ? "" : undefined,
                      "aria-pressed": props.value.youtubeMadeForKids === true ? "true" : "false",
                    })
                    .class(
                      cn(
                        "inline-flex h-6 cursor-pointer items-center rounded-full border-[0.5px] px-2.5 text-[11px] font-medium transition-[background-color,border-color,color] duration-120",
                        props.value.youtubeMadeForKids === true
                          ? "border-brand/60 bg-surface-active text-ink-primary"
                          : "border-hairline bg-canvas text-ink-secondary hover:text-ink-primary",
                      ),
                    )
                    .on("click", props.onChange({ ...props.value, youtubeMadeForKids: true }))
                    .children(t("composer.platformOptions.youtubeForKids")),
                ),
            ),
          ),

      needsTikTok &&
        h.div
          .key(`${props.idPrefix}-req-tiktok`)
          .class("flex flex-col gap-1.5")
          .children(
            h.div
              .class("flex items-center gap-1.5")
              .children(
                PlatformLogo(h, "tiktok", { class: "size-3.5 shrink-0" }),
                h.span
                  .class("text-[11.5px] font-medium text-ink-secondary")
                  .children(t("composer.platformOptions.tiktokPrivacy")),
              ),
            h.div
              .attrs({ role: "group", "aria-label": t("composer.platformOptions.tiktokPrivacy") })
              .class("flex flex-wrap items-center gap-1")
              .children(
                ...TIKTOK_PRIVACY_OPTIONS.map((opt) =>
                  h.button
                    .key(`${props.idPrefix}-tt-${opt.value}`)
                    .attrs({
                      type: "button",
                      disabled: props.disabled ? "" : undefined,
                      "aria-pressed":
                        props.value.tiktokPrivacyLevel === opt.value ? "true" : "false",
                    })
                    .class(
                      cn(
                        "inline-flex h-6 cursor-pointer items-center rounded-full border-[0.5px] px-2.5 text-[11px] font-medium transition-[background-color,border-color,color] duration-120",
                        props.value.tiktokPrivacyLevel === opt.value
                          ? "border-brand/60 bg-surface-active text-ink-primary"
                          : "border-hairline bg-canvas text-ink-secondary hover:text-ink-primary",
                      ),
                    )
                    .on("click", props.onChange({ ...props.value, tiktokPrivacyLevel: opt.value }))
                    .children(opt.label),
                ),
              ),
          ),

      needsPinterest &&
        h.div
          .key(`${props.idPrefix}-req-pinterest`)
          .class("flex flex-col gap-1.5")
          .children(
            h.div.class("flex items-center gap-1.5").children(
              PlatformLogo(h, "pinterest", { class: "size-3.5 shrink-0" }),
              h.label
                .attrs({ for: `${props.idPrefix}-pin-board` })
                .class("text-[11.5px] font-medium text-ink-secondary")
                .children(t("composer.platformOptions.pinterestBoardId")),
            ),
            Input(h, {
              props: { value: props.value.pinterestBoardId, disabled: props.disabled },
              onUpdate: ({ value }) => props.onChange({ ...props.value, pinterestBoardId: value }),
              class: "h-7 text-xs",
            }).attrs({
              id: `${props.idPrefix}-pin-board`,
              name: `${props.idPrefix}-pin-board`,
              inputmode: "numeric",
              placeholder: t("composer.platformOptions.pinterestBoardPlaceholder"),
            }),
          ),
    );
};
