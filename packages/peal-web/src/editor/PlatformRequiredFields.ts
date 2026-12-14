import * as Schema from "effect/Schema";
import { UiSchema, type View } from "effect/ui";
import { Html } from "effect/ui/html";
import { TikTokPrivacyLevelSchema } from "peal-domain-publishing/Rules/TargetOptions";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { asPublishingPlatform, type RequiredPlatformOptions } from "#editor/composer-rules";
import { PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { Input } from "#ui/input";
import { Select, SelectItem, SelectPopup, SelectPositioner, SelectTrigger } from "#ui/select";

const isTikTokPrivacy = Schema.is(TikTokPrivacyLevelSchema);

const TIKTOK_PRIVACY_ITEMS: ReadonlyArray<{
  readonly value: typeof TikTokPrivacyLevelSchema.Type;
  readonly label: string;
}> = [
  { value: "PUBLIC_TO_EVERYONE", label: t("composer.platformOptions.tiktokPublic") },
  { value: "MUTUAL_FOLLOW_FRIENDS", label: t("composer.platformOptions.tiktokFriends") },
  { value: "FOLLOWER_OF_CREATOR", label: t("composer.platformOptions.tiktokFollowers") },
  { value: "SELF_ONLY", label: t("composer.platformOptions.tiktokPrivate") },
];

const TikTokPrivacySelectProps = Schema.Struct({
  id: Schema.String,
  value: Schema.NullOr(TikTokPrivacyLevelSchema),
  disabled: Schema.Boolean,
});

const TikTokPrivacySelectMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  Picked: { value: TikTokPrivacyLevelSchema },
});

const TikTokPrivacySelectEvents = UiSchema.TaggedEnum({
  Changed: { value: TikTokPrivacyLevelSchema },
});

const TikTokPrivacySelect = Html.component({
  name: "TikTokPrivacySelect",
  restore: false,
  props: TikTokPrivacySelectProps,
  model: Schema.Boolean,
  message: TikTokPrivacySelectMsg,
  events: TikTokPrivacySelectEvents,
}).make({
  init: () => false,
  update: {
    SetOpen: ($, { open }) => $.set(open),

    Picked: ($, { value }) => $.set(false).emit(TikTokPrivacySelectEvents.Changed({ value })),
  },
  view: (h, open) => {
    const label = `TikTok ${t("composer.platformOptions.tiktokPrivacy")}`;
    return Select(h, {
      key: `${h.props.id}-select`,
      props: {
        id: h.props.id,
        open,
        modal: false,
        value: h.props.value ?? null,
        placeholder: t("composer.platformOptions.tiktokChoosePrivacy"),
        disabled: h.props.disabled,
        alignItemWithTrigger: false,
        side: "bottom",
        align: "end",
        sideOffset: 4,
        items: TIKTOK_PRIVACY_ITEMS.map((item) => ({
          value: item.value,
          label: item.label,
        })),
      },
      onEmit: {
        RequestedOpen: () => TikTokPrivacySelectMsg.SetOpen({ open: true }),
        RequestedClose: () => TikTokPrivacySelectMsg.SetOpen({ open: false }),
        Picked: ({ value }) =>
          isTikTokPrivacy(value) ? TikTokPrivacySelectMsg.Picked({ value }) : undefined,
        Settled: () => undefined,
      },
      view: (select) =>
        h.div.class("inline-flex shrink-0").children(
          SelectTrigger(h, select, {
            variant: "overlay",
            size: "xs",
            label,
            class: "min-w-[108px] rounded-full border-[0.5px] border-hairline px-2.5",
          }),
          select.mounted &&
            SelectPositioner(h, select).children(
              SelectPopup(h, select, { label }).children(
                ...TIKTOK_PRIVACY_ITEMS.map((item) =>
                  SelectItem(h, select, { value: item.value, label: item.label }),
                ),
              ),
            ),
        ),
    });
  },
});

/**
 * Calm, open key-value fields rendered ONLY when a selected platform requires
 * extra metadata before publishing/scheduling (`peal-domain-publishing/Rules/OptionProblems`):
 * - YouTube: `title` + `madeForKids` (`No` / `Yes`)
 * - TikTok: `privacyLevel` (compact `#ui/select` pill)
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
    .class("flex flex-col gap-3 border-t-[0.5px] border-hairline pt-3.5")
    .children(
      h.span
        .class("text-[11.5px] font-medium text-ink-tertiary")
        .children(t("composer.platformOptions.heading")),

      needsYouTube &&
        h.div
          .key(`${props.idPrefix}-req-youtube`)
          .class("flex flex-col gap-2")
          .children(
            h.div.class("flex items-center gap-1.5").children(
              PlatformLogo(h, "youtube", { class: "size-3.5 shrink-0" }),
              h.label
                .attrs({ for: `${props.idPrefix}-yt-title` })
                .class("text-xs font-medium text-ink-secondary")
                .children("YouTube"),
            ),
            Input(h, {
              props: { value: props.value.youtubeTitle, disabled: props.disabled },
              onUpdate: ({ value }) => props.onChange({ ...props.value, youtubeTitle: value }),
              class: "h-7 text-xs",
            }).attrs({
              id: `${props.idPrefix}-yt-title`,
              name: `${props.idPrefix}-yt-title`,
              "aria-label": `YouTube ${t("composer.platformOptions.youtubeTitle")}`,
              maxlength: "100",
              placeholder: t("composer.platformOptions.youtubeTitlePlaceholder"),
            }),
            h.div.class("flex items-center justify-between gap-2").children(
              h.span
                .class("text-xs whitespace-nowrap text-ink-tertiary")
                .children(t("composer.platformOptions.youtubeAudience")),
              h.div
                .attrs({
                  role: "group",
                  "aria-label": t("composer.platformOptions.youtubeAudience"),
                })
                .class(
                  "inline-flex shrink-0 items-center rounded-full border-[0.5px] border-hairline bg-surface-subtle p-0.5",
                )
                .children(
                  h.button
                    .attrs({
                      type: "button",
                      disabled: props.disabled ? "" : undefined,
                      "aria-pressed": props.value.youtubeMadeForKids === false ? "true" : "false",
                    })
                    .class(
                      cn(
                        "inline-flex h-5 cursor-pointer items-center rounded-full px-2.5 text-[11.5px] leading-none font-medium whitespace-nowrap transition-[background-color,color] duration-120",
                        props.value.youtubeMadeForKids === false
                          ? "bg-surface-active text-ink-primary shadow-pill-ring-active"
                          : "text-ink-tertiary hover:text-ink-primary bg-transparent",
                      ),
                    )
                    .on("click", props.onChange({ ...props.value, youtubeMadeForKids: false }))
                    .children(t("composer.platformOptions.no")),
                  h.button
                    .attrs({
                      type: "button",
                      disabled: props.disabled ? "" : undefined,
                      "aria-pressed": props.value.youtubeMadeForKids === true ? "true" : "false",
                    })
                    .class(
                      cn(
                        "inline-flex h-5 cursor-pointer items-center rounded-full px-2.5 text-[11.5px] leading-none font-medium whitespace-nowrap transition-[background-color,color] duration-120",
                        props.value.youtubeMadeForKids === true
                          ? "bg-surface-active text-ink-primary shadow-pill-ring-active"
                          : "text-ink-tertiary hover:text-ink-primary bg-transparent",
                      ),
                    )
                    .on("click", props.onChange({ ...props.value, youtubeMadeForKids: true }))
                    .children(t("composer.platformOptions.yes")),
                ),
            ),
          ),

      needsTikTok &&
        h.div
          .key(`${props.idPrefix}-req-tiktok`)
          .class("flex items-center justify-between gap-2")
          .children(
            h.div
              .class("flex min-w-0 items-center gap-1.5")
              .children(
                PlatformLogo(h, "tiktok", { class: "size-3.5 shrink-0" }),
                h.span
                  .class("truncate text-xs text-ink-tertiary")
                  .children(t("composer.platformOptions.tiktokPrivacy")),
              ),
            TikTokPrivacySelect(h, {
              key: `${props.idPrefix}-tt-privacy`,
              props: {
                id: `${props.idPrefix}-tt-privacy`,
                value: props.value.tiktokPrivacyLevel,
                disabled: props.disabled,
              },
              onEmit: {
                Changed: ({ value }) =>
                  props.onChange({ ...props.value, tiktokPrivacyLevel: value }),
              },
            }),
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
                .class("text-xs font-medium text-ink-secondary")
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
