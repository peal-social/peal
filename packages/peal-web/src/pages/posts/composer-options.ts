import { Option } from "effect";
import { Html } from "effect/ui/html";
import { platformMark } from "peal-ui/effect/brand-mark";
import { uiSelect } from "peal-ui/effect/overlays";
import { uiAlert, uiBadge, uiButton, uiCheckbox, uiInput } from "peal-ui/effect/primitives";
import type { Translator } from "#i18n/translator.ts";
import { aiLabelsNotice } from "#posts/ai-labels.ts";
import { blueskyLimits, gatesNeedingReconnect } from "#posts/bluesky-account.ts";
import type { LookupChoices } from "#posts/lookup-choices.ts";
import { mediaFitOn, mediaFits, showsAltText, showsPhotosOnly } from "#posts/media-fit.ts";
import type { AttachedMedia, MediaFit, MediaProblem } from "#posts/media-fit.ts";
import { chosenOptionsCount, copiesOptions, missingRequired } from "#posts/option-rows.ts";
import type { ChannelPreview } from "#posts/post-preview.ts";
import type { Platform, TargetOptions } from "#posts/shapes.ts";
import { fieldsOf, initialValues, isShown, problemsByField } from "#posts/target-options.ts";
import type {
  OptionField,
  OptionProblem,
  OptionValues,
  PostMediaKinds,
  ValuesByChannel,
} from "#posts/target-options.ts";
import { creatorLimits } from "#posts/tiktok-account.ts";
import type { FieldLimits, TikTokAccount } from "#posts/tiktok-account.ts";

const optText = (tr: Translator, key: string): string => {
  const full = `Posts.Options.${key}`;

  return tr.has(full) ? tr.t(full) : key;
};

const problemText = (tr: Translator, field: OptionField, problem: OptionProblem): string =>
  problem._tag === "tooMany"
    ? tr.t("Posts.Options.tooMany", { count: problem.count, maximum: problem.maximum })
    : field.invalid !== undefined
      ? optText(tr, field.invalid)
      : tr.t("Posts.Options.invalid");

const mediaProblemText = (tr: Translator, handle: string, problem: MediaProblem): string => {
  switch (problem._tag) {
    case "tooManyMedia": {
      return tr.t("Posts.Composer.problem", {
        count: problem.count,
        maximum: problem.maximum,
        problem: "tooManyMedia",
      });
    }

    case "tooManyVideos": {
      return `${handle}: ${String(problem.count)}/${String(problem.maximum)} videos`;
    }

    case "mixedMedia": {
      return tr.t("Posts.Composer.violation.media", { channel: handle });
    }

    case "mediaTotalTooLarge":
    case "mediaTooLarge":
    case "mediaTooSmall":
    case "mediaTypeUnsupported":
    case "videoTooLong":
    case "videoTooShort":
    case "tooManyPixels":
    case "sideOutOfRange":
    case "sideSumTooLarge":
    case "aspectRatioUnsupported":
    case "altTextTooLong": {
      return tr.t("Posts.Composer.violation.media", { channel: handle });
    }
  }
};

const unsetOptionValue = "__unset__";

export interface ChannelOptionRenderContext<Msg> {
  readonly accountScopes?: readonly string[];
  readonly attachedMedia: readonly AttachedMedia[];
  readonly channelId: string;
  readonly handle: string;
  readonly lookupChoices?: ReadonlyMap<string, LookupChoices>;
  readonly mediaKinds: PostMediaKinds;
  readonly onChangeValue: (name: string, value: boolean | string | undefined) => Msg;
  readonly onCloseSelect: (id: string) => Msg;
  readonly onCopyToSiblings?: Msg;
  readonly onOpenSelect: (id: string) => Msg;
  readonly openSelect: string | null;
  readonly platform: Platform;
  readonly siblingCount: number;
  readonly targetOptions: TargetOptions | undefined;
  readonly tikTokAccount?: Option.Option<TikTokAccount>;
  readonly tr: Translator;
  readonly values: OptionValues;
}

const renderOptionField = <Msg>(
  h: Html.H<Msg>,
  field: OptionField,
  ctx: ChannelOptionRenderContext<Msg>,
  limits: FieldLimits | undefined,
  problem: OptionProblem | undefined,
) => {
  if (limits?.hidden === true) {
    return false;
  }

  const fieldId = `opt-${ctx.channelId}-${field.name}`;
  const label = optText(ctx.tr, field.label);
  const rawValue = ctx.values[field.name];
  const problemNode =
    problem !== undefined
      ? h.p.class("text-ui-xs text-destructive-text").children(problemText(ctx.tr, field, problem))
      : false;
  const noteNode =
    limits?.note !== undefined
      ? h.p.class("text-ui-xs text-ink-tertiary").children(optText(ctx.tr, limits.note))
      : false;

  if (field.kind === "toggle") {
    const checked = field.inverted === true ? rawValue !== true : rawValue === true;
    const locked = limits?.locked !== undefined;

    return h.div
      .key(fieldId)
      .class("flex flex-col gap-1")
      .children(
        h.label
          .class("inline-flex cursor-pointer items-center gap-2 text-ui-xs text-foreground")
          .children(
            uiCheckbox(h, {
              checked: locked ? false : checked,
              disabled: locked,
              id: fieldId,
              onToggle: (next) =>
                ctx.onChangeValue(field.name, field.inverted === true ? !next : next),
            }),
            h.span(label),
          ),
        locked &&
          h.p.class("pl-6 text-ui-xs text-ink-tertiary").children(optText(ctx.tr, limits.locked)),
        noteNode,
        problemNode,
      );
  }

  if (field.kind === "yesNo") {
    const current = rawValue === true ? "yes" : rawValue === false ? "no" : unsetOptionValue;

    return h.div
      .key(fieldId)
      .class("flex flex-col gap-1")
      .children(
        h.span.class("text-ui-xs font-medium text-ink-muted").children(label),
        uiSelect(h, {
          ariaLabel: label,
          items: [
            { label: ctx.tr.t("Posts.Options.choose"), value: unsetOptionValue },
            { label: optText(ctx.tr, field.yes), value: "yes" },
            { label: optText(ctx.tr, field.no), value: "no" },
          ],
          key: fieldId,
          onChange: (value) =>
            ctx.onChangeValue(
              field.name,
              value === "yes" ? true : value === "no" ? false : undefined,
            ),
          onClose: () => ctx.onCloseSelect(fieldId),
          onOpen: () => ctx.onOpenSelect(fieldId),
          open: ctx.openSelect === fieldId,
          size: "xs",
          value: current,
        }),
        noteNode,
        problemNode,
      );
  }

  if (field.kind === "choice") {
    const current = typeof rawValue === "string" && rawValue !== "" ? rawValue : unsetOptionValue;
    const items = [
      {
        label:
          field.none !== undefined ? optText(ctx.tr, field.none) : ctx.tr.t("Posts.Options.choose"),
        value: unsetOptionValue,
      },
      ...field.choices.flatMap((choice) => {
        if (limits?.choices !== undefined && !limits.choices.has(choice.value)) {
          return [];
        }

        const closedReason = limits?.closedChoices?.get(choice.value);

        return [
          {
            disabled: closedReason !== undefined,
            label:
              closedReason !== undefined
                ? `${optText(ctx.tr, choice.label)} — ${optText(ctx.tr, closedReason)}`
                : optText(ctx.tr, choice.label),
            value: choice.value,
          },
        ];
      }),
    ];

    return h.div
      .key(fieldId)
      .class("flex flex-col gap-1")
      .children(
        h.span.class("text-ui-xs font-medium text-ink-muted").children(label),
        uiSelect(h, {
          ariaLabel: label,
          items,
          key: fieldId,
          onChange: (value) =>
            ctx.onChangeValue(field.name, value === unsetOptionValue ? undefined : value),
          onClose: () => ctx.onCloseSelect(fieldId),
          onOpen: () => ctx.onOpenSelect(fieldId),
          open: ctx.openSelect === fieldId,
          size: "xs",
          value: current,
        }),
        noteNode,
        problemNode,
      );
  }

  if (field.kind === "lookup") {
    const current = typeof rawValue === "string" ? rawValue : "";
    const lookup = ctx.lookupChoices?.get(field.name);

    if (lookup !== undefined && lookup._tag === "loaded" && lookup.choices.length > 0) {
      return h.div
        .key(fieldId)
        .class("flex flex-col gap-1")
        .children(
          h.span.class("text-ui-xs font-medium text-ink-muted").children(label),
          uiSelect(h, {
            ariaLabel: label,
            items: [
              { label: ctx.tr.t("Posts.Options.choose"), value: unsetOptionValue },
              ...lookup.choices.map((c) => ({ label: c.label, value: c.value })),
            ],
            key: fieldId,
            onChange: (value) =>
              ctx.onChangeValue(field.name, value === unsetOptionValue ? undefined : value),
            onClose: () => ctx.onCloseSelect(fieldId),
            onOpen: () => ctx.onOpenSelect(fieldId),
            open: ctx.openSelect === fieldId,
            size: "xs",
            value: current === "" ? unsetOptionValue : current,
          }),
          lookup.truncated &&
            h.p.class("text-ui-xs text-ink-tertiary").children(
              ctx.tr.t("Posts.Options.lookupTruncated", {
                count: lookup.choices.length,
              }),
            ),
          problemNode,
        );
    }

    return h.div
      .key(fieldId)
      .class("flex flex-col gap-1")
      .children(
        h.label.attr("for", fieldId).class("text-ui-xs font-medium text-ink-muted").children(label),
        uiInput(h, {
          ariaLabel: label,
          id: fieldId,
          onUpdate: (value) => ctx.onChangeValue(field.name, value === "" ? undefined : value),
          placeholder: ctx.tr.t("Posts.Options.lookupTyped"),
          size: "xs",
          type: "text",
          value: current,
        }),
        problemNode,
      );
  }

  const current = typeof rawValue === "string" ? rawValue : "";
  const inputType =
    field.kind === "localTime"
      ? "datetime-local"
      : field.kind === "text" && field.date === true
        ? "date"
        : "text";

  return h.div
    .key(fieldId)
    .class("flex flex-col gap-1")
    .children(
      h.label.attr("for", fieldId).class("text-ui-xs font-medium text-ink-muted").children(label),
      uiInput(h, {
        ariaLabel: label,
        id: fieldId,
        onUpdate: (value) => ctx.onChangeValue(field.name, value === "" ? undefined : value),
        placeholder: field.hint !== undefined ? optText(ctx.tr, field.hint) : label,
        size: "xs",
        type: inputType,
        value: current,
      }),
      noteNode,
      problemNode,
    );
};

/** Renders per-channel platform options, media fit feedback, and copy-to-siblings button. */
export const renderChannelOptionsSection = <Msg>(
  h: Html.H<Msg>,
  ctx: ChannelOptionRenderContext<Msg>,
) => {
  const fields = fieldsOf(ctx.platform);
  const shownFields = fields.filter((field) =>
    isShown(ctx.platform, field, ctx.values, ctx.mediaKinds),
  );
  const fieldProblems = problemsByField(ctx.platform, ctx.values, ctx.mediaKinds);
  const missing = missingRequired(ctx.platform, ctx.values, ctx.mediaKinds);
  const chosenCount = chosenOptionsCount(ctx.platform, ctx.values);

  const mediaFit: MediaFit = mediaFitOn(ctx.platform, ctx.attachedMedia, ctx.targetOptions);
  const photosOnly = showsPhotosOnly(ctx.attachedMedia);
  const altShown = showsAltText(ctx.platform, ctx.targetOptions);

  const tikTokLimits =
    ctx.platform === "tiktok"
      ? creatorLimits(ctx.tikTokAccount ?? Option.none(), ctx.values, photosOnly)
      : null;

  const blueskyFieldLimits =
    ctx.platform === "bluesky" && ctx.accountScopes !== undefined
      ? blueskyLimits(Option.some(gatesNeedingReconnect(ctx.accountScopes)), ctx.values)
      : null;

  const fieldLimitsFor = (name: string): FieldLimits | undefined =>
    tikTokLimits?.fields.get(name) ?? blueskyFieldLimits?.get(name);

  return h.div.class("flex flex-col gap-2 pt-1").children(
    h.div.class("flex flex-wrap items-center gap-1.5").children(
      chosenCount > 0 &&
        uiBadge(h, ctx.tr.t("Posts.Composer.optionsChosen", { count: chosenCount }), "outline"),
      missing.length > 0 &&
        uiBadge(
          h,
          ctx.tr.t("Posts.Composer.needsFields", {
            fields: missing.map((key) => optText(ctx.tr, key)).join(", "),
          }),
          "destructive",
        ),
      altShown &&
        mediaFit.missingAltText > 0 &&
        uiBadge(h, ctx.tr.t("Media.uploader.altText"), "secondary"),
    ),
    !mediaFits(mediaFit) &&
      h.div.class("flex flex-col gap-1").children(
        ...mediaFit.problems.map((problem, idx) =>
          h.p
            .key(`mfit-${ctx.channelId}-${String(idx)}`)
            .class("text-ui-xs text-destructive-text")
            .children(mediaProblemText(ctx.tr, ctx.handle, problem)),
        ),
      ),
    shownFields.length > 0 &&
      h.div
        .class("grid grid-cols-1 gap-2 sm:grid-cols-2")
        .children(
          ...shownFields.map((field) =>
            renderOptionField(
              h,
              field,
              ctx,
              fieldLimitsFor(field.name),
              fieldProblems.get(field.name),
            ),
          ),
        ),
    tikTokLimits !== null &&
      Option.match(tikTokLimits.label, {
        onNone: () => false,
        onSome: (labelKey) =>
          h.p.class("text-ui-xs font-medium text-ink-muted").children(optText(ctx.tr, labelKey)),
      }),
    tikTokLimits !== null &&
      h.p.class("text-ui-xs text-ink-tertiary").children(optText(ctx.tr, tikTokLimits.consent)),
    copiesOptions(ctx.platform) &&
      ctx.siblingCount > 0 &&
      ctx.onCopyToSiblings !== undefined &&
      uiButton(h, {
        className: "w-fit",
        onPress: ctx.onCopyToSiblings,
        size: "xs",
        variant: "ghost",
      }).children(
        ctx.tr.t("Posts.Composer.useForEvery", {
          count: ctx.siblingCount,
          platform: ctx.tr.t("Posts.platform", { platform: ctx.platform }),
        }),
      ),
  );
};

/** Renders AI-generated media disclosure banner when relevant. */
export const renderAiLabelsBanner = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly channels: readonly { readonly id: string; readonly platform: Platform }[];
    readonly madeByAi: boolean;
    readonly presetBy: ReadonlySet<string>;
    readonly tr: Translator;
    readonly values: ValuesByChannel;
  },
) => {
  const notice = aiLabelsNotice(options);

  if (notice._tag === "none") {
    return false;
  }

  const prefix = options.tr.t("Posts.Options.x.madeWithAi");
  const platforms =
    notice._tag === "madeByAi"
      ? notice.off.length > 0
        ? notice.off
        : notice.on
      : notice.platforms;
  const label = `${prefix}: ${platforms.map((p) => options.tr.t("Posts.platform", { platform: p })).join(", ")}`;

  return uiAlert(h, {
    description: label,
    variant: "default",
  });
};

/** Renders per-channel plain-text previews computed from `previewAnswerOf`. */
export const renderChannelPreviews = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly channels: readonly ChannelPreview[];
    readonly handleOf: (channelId: string) => string;
    readonly shortenLinks: boolean;
    readonly tr: Translator;
  },
) => {
  if (options.channels.length === 0) {
    return h.p
      .class("text-ui-xs text-ink-tertiary")
      .children(options.tr.t("Posts.Preview.nothingSelected"));
  }

  return h.div.class("flex flex-col gap-2.5").children(
    h.p.class("text-ui-xs text-ink-tertiary").children(options.tr.t("Posts.Preview.description")),
    options.shortenLinks &&
      h.p.class("text-ui-xs text-ink-tertiary").children(options.tr.t("Posts.Preview.shortLinks")),
    ...options.channels.map((preview) => {
      const handle = options.handleOf(preview.channelId);

      return h.div
        .key(`preview-${preview.channelId}`)
        .class("hairline rounded-card flex flex-col gap-1.5 bg-surface-1 p-3 text-ui-xs")
        .children(
          h.div
            .class("flex items-center justify-between gap-2")
            .children(
              h.div
                .class("flex items-center gap-1.5 font-medium text-foreground")
                .children(platformMark(h, preview.platform, "size-3.5 shrink-0"), h.span(handle)),
              preview.refused &&
                uiBadge(h, options.tr.t("Posts.Composer.needsAttention"), "destructive"),
            ),
          preview.refused &&
            h.p
              .class("text-ui-xs text-destructive-text")
              .children(options.tr.t("Posts.Preview.refused")),
          preview.textNotSent
            ? h.p
                .class("italic text-ink-tertiary")
                .children(options.tr.t("Posts.Preview.textNotSent"))
            : preview.text.trim() === ""
              ? h.p.class("italic text-ink-tertiary").children(options.tr.t("Posts.Preview.noText"))
              : h.p.class("whitespace-pre-wrap text-foreground").children(preview.text),
          preview.parts.length > 0 &&
            h.div.class("hairline-t flex flex-col gap-1 pt-1.5").children(
              ...preview.parts.map((part) =>
                h.div
                  .key(`pv-part-${preview.channelId}-${String(part.part)}`)
                  .class("flex flex-col gap-0.5")
                  .children(
                    h.span
                      .class("font-medium text-ink-tertiary")
                      .children(options.tr.t("Posts.Preview.part", { position: part.part + 1 })),
                    h.p.class("whitespace-pre-wrap text-foreground").children(part.text),
                  ),
              ),
            ),
        );
    }),
  );
};

export { initialValues };
