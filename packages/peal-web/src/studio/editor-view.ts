import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import {
  Circle,
  FileText,
  Film,
  Image,
  Library,
  MessageSquare,
  Music,
  Sparkles,
  Square,
  Trash2,
  Type,
} from "lucide";
import type { IconNode } from "lucide";
import { cx } from "peal-ui/effect/cx";
import { emptyMediaIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect, uiSheet } from "peal-ui/effect/overlays";
import {
  uiButton,
  uiCheckbox,
  uiEmptyState,
  labelClasses,
  uiForm,
  uiInput,
  uiLinkButton,
  uiSkeleton,
  uiTag,
  uiRadioGroup,
} from "peal-ui/effect/primitives";
import { uiToolbar } from "peal-ui/effect/primitives/toolbar";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

/**
 * The Studio editor's page (DESIGN.md, Studio editor), drawn from plain data
 * so the page and the workbench draw the same thing: the view bar with the
 * format and the export, the tool row, the canvas column (the stage and the
 * clips, or the page empty state) and the library, a pane beside the canvas
 * wider than `800px` and a sheet from the view bar's Library pill narrower.
 */

export type StudioAspect = "16:9" | "9:16" | "1:1";
export type StudioAiKind = "aiImage" | "aiVoice" | "aiFilm";
export type StudioMediaKind = "audio" | "image" | "video";

export interface StudioEditorClip {
  readonly id: string;
  readonly kind:
    | "media"
    | "title"
    | "circle"
    | "rectangle"
    | "caption"
    | "aiImage"
    | "aiVoice"
    | "aiFilm";
  readonly label: string;
  readonly lengthSeconds: number;
  readonly mediaId: string | null;
  readonly mediaKind: StudioMediaKind | null;
  readonly prompt: string | null;
  readonly captionSource: string | null;
}

export interface StudioLibraryFile {
  readonly durationMs: number | null;
  readonly id: string;
  readonly kind: "audio" | "document" | "image" | "video";
  readonly label: string;
}

export type StudioLibraryState =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Failed" }
  | {
      readonly _tag: "Ready";
      readonly files: readonly StudioLibraryFile[];
      readonly more: boolean;
      readonly loadingMore: boolean;
    };

export interface StudioEditorHandlers<Msg> {
  readonly changedAspect: (aspect: StudioAspect) => Msg;
  readonly openedFormat: () => Msg;
  readonly closedFormat: () => Msg;
  readonly clearDraft: Msg;
  readonly render: Msg;
  readonly openedText: () => Msg;
  readonly closedText: () => Msg;
  readonly changedTitleText: (value: string) => Msg;
  readonly addTitle: () => Msg;
  readonly addFigure: (kind: "circle" | "rectangle") => Msg;
  readonly addCaptions: Msg;
  readonly openedGenerate: () => Msg;
  readonly closedGenerate: () => Msg;
  readonly changedAiPrompt: (value: string) => Msg;
  readonly changedAiKind: (kind: StudioAiKind) => Msg;
  readonly addAiClip: () => Msg;
  readonly openedLibrary: Msg;
  readonly closedLibrary: () => Msg;
  readonly focusLibrary: Msg;
  readonly addMedia: (file: StudioLibraryFile) => Msg;
  readonly toggledMedia: (mediaId: string) => Msg;
  readonly addSelected: (files: readonly StudioLibraryFile[]) => Msg;
  readonly loadMore: Msg;
  readonly openedPicture: (clipId: string) => Msg;
  readonly closedPicture: () => Msg;
  readonly assignedPicture: (clipId: string, mediaId: string) => Msg;
  readonly removeClip: (clipId: string) => Msg;
}

export interface StudioEditorViewOptions<Msg, RA = never, RL = never, RM = never> {
  readonly locale: "en" | "fr";
  readonly workspaceId: string;
  readonly aspect: StudioAspect;
  readonly clips: readonly StudioEditorClip[];
  readonly library: StudioLibraryState;
  readonly selectedMediaIds: readonly string[];
  readonly canRender: boolean;
  readonly rendering: boolean;
  readonly titleText: string;
  readonly aiKind: StudioAiKind;
  readonly aiPrompt: string;
  readonly formatOpen: boolean;
  readonly textOpen: boolean;
  readonly generateOpen: boolean;
  readonly libraryOpen: boolean;
  readonly pictureOpenClipId: string | null;
  /** The alerts above the canvas: a failed export, notices, the export's status. */
  readonly alerts: readonly View.Input<Msg, RA>[];
  /** A read failure of the library, with its retry. */
  readonly libraryAlert: View.Input<Msg, RL>;
  /** A file's picture or video, drawn by the page (it reads the file's address). */
  readonly media: (
    /** Unique in the page: a clip's or a file's id, or the stage. */
    slot: string,
    mediaId: string,
    kind: StudioMediaKind,
    mode: "row" | "stage" | "tile",
  ) => View.Input<Msg, RM>;
  readonly on: StudioEditorHandlers<Msg>;
}

/** The library pane, which "Add from library" focuses wider than `800px`. */
export const StudioLibraryPane = Html.ref("StudioLibraryPane", "aside");

/**
 * The list of clips, which takes focus when the first clip lands from the
 * library's sheet: the button that opened the sheet goes with the empty state.
 */
export const StudioClipsList = Html.ref("StudioClipsList", "ul");

const aspects: readonly StudioAspect[] = ["16:9", "9:16", "1:1"];

const aiKinds: readonly StudioAiKind[] = ["aiImage", "aiVoice", "aiFilm"];

const aiKindOf = (value: string | undefined): StudioAiKind | undefined =>
  aiKinds.find((kind) => kind === value);

const aspectNameOf = (aspect: StudioAspect): "landscape" | "portrait" | "square" =>
  aspect === "9:16" ? "portrait" : aspect === "1:1" ? "square" : "landscape";

const isAiKind = (kind: StudioEditorClip["kind"]): kind is StudioAiKind =>
  kind === "aiImage" || kind === "aiVoice" || kind === "aiFilm";

const isAudioClip = (clip: StudioEditorClip): boolean =>
  clip.kind === "aiVoice" || (clip.kind === "media" && clip.mediaKind === "audio");

const mediaKindIcon = (kind: StudioLibraryFile["kind"]): IconNode =>
  kind === "image" ? Image : kind === "audio" ? Music : kind === "document" ? FileText : Film;

const clipIconOf = (clip: StudioEditorClip): IconNode => {
  switch (clip.kind) {
    case "title":
      return Type;
    case "rectangle":
      return Square;
    case "circle":
      return Circle;
    case "caption":
      return MessageSquare;
    case "aiImage":
    case "aiVoice":
    case "aiFilm":
      return Sparkles;
    case "media":
      return mediaKindIcon(clip.mediaKind ?? "image");
  }
};

export const studioEditorView = <Msg, RA = never, RL = never, RM = never>(
  h: Html.H<Msg>,
  options: StudioEditorViewOptions<Msg, RA, RL, RM>,
) => {
  const tr = createTranslator(options.locale);
  const { on } = options;
  const hasClips = options.clips.length > 0;
  const libraryTitle = tr.t("Media.library.title");
  const libraryHeadingId = "studio-library-heading";

  const formatSelect = h.div.class("w-max").children(
    uiSelect(h, {
      ariaLabel: tr.t("Studio.format"),
      items: aspects.map((aspect) => ({
        label: tr.t("Studio.formatName", { aspect: aspectNameOf(aspect) }),
        value: aspect,
      })),
      key: "studio-format",
      onChange: (value) => on.changedAspect(value === "9:16" || value === "1:1" ? value : "16:9"),
      onClose: on.closedFormat,
      onOpen: on.openedFormat,
      open: options.formatOpen,
      size: "sm",
      value: options.aspect,
    }),
  );

  const viewBar = uiViewBar(h, {
    left: [formatSelect],
    right: [
      // At 800px and narrower the library is a sheet this pill opens.
      h.span.class("contents studio-wide:hidden").children(
        uiButton(h, {
          onPress: on.openedLibrary,
          size: "sm",
          variant: "ghost",
        })
          .attrs({
            "aria-expanded": options.libraryOpen ? "true" : "false",
            "aria-haspopup": "dialog",
          })
          .children(icon(h, Library, "size-3.5"), libraryTitle),
      ),
      uiButton(h, {
        disabled: !hasClips,
        onPress: on.clearDraft,
        size: "sm",
        variant: "ghost",
      }).children(tr.t("Studio.startOver")),
      uiButton(h, {
        disabled: options.rendering || !options.canRender,
        onPress: on.render,
        size: "sm",
        variant: "brand",
      }).children(options.rendering ? tr.t("Studio.exporting") : tr.t("Studio.export")),
    ],
  });

  const aiSubmitLabel =
    options.aiKind === "aiImage"
      ? tr.t("Studio.generateImage")
      : options.aiKind === "aiVoice"
        ? tr.t("Studio.generateVoice")
        : tr.t("Studio.generateVideo");
  const aiPromptPlaceholder =
    options.aiKind === "aiImage"
      ? tr.t("Studio.imagePrompt")
      : options.aiKind === "aiVoice"
        ? tr.t("Studio.voiceWords")
        : tr.t("Studio.videoPrompt");

  const textForm = uiForm(
    h,
    { className: "gap-2", key: "studio-text-form", onSubmit: on.addTitle },
    h.label.attr("for", "studio-title-clip").class(labelClasses).children(tr.t("Studio.newText")),
    uiInput(h, {
      id: "studio-title-clip",
      onUpdate: on.changedTitleText,
      type: "text",
      value: options.titleText,
    }),
    h.div.class("flex justify-end").children(
      uiButton(h, {
        disabled: options.titleText.trim() === "",
        size: "sm",
        type: "submit",
        variant: "brand",
      }).children(tr.t("Studio.add")),
    ),
  );

  const generateForm = uiForm(
    h,
    { className: "gap-2", key: "studio-generate-form", onSubmit: on.addAiClip },
    h.label.attr("for", "studio-ai-prompt").class(labelClasses).children(tr.t("Studio.prompt")),
    uiInput(h, {
      id: "studio-ai-prompt",
      onUpdate: on.changedAiPrompt,
      placeholder: aiPromptPlaceholder,
      type: "text",
      value: options.aiPrompt,
    }),
    // A radio group, not a toggle group: one kind is always chosen (a
    // pressed toggle could be pressed off), and the kit's toggle group would
    // join the tool row's toolbar it is drawn under and lose its own keys.
    uiRadioGroup(h, {
      ariaLabel: tr.t("Studio.aiKindLabel"),
      items: aiKinds.map((kind) => ({ label: tr.t("Studio.aiKind", { kind }), value: kind })),
      key: "studio-ai-kind",
      onChange: (value) => on.changedAiKind(aiKindOf(value) ?? options.aiKind),
      orientation: "horizontal",
      value: options.aiKind,
    }),
    h.div.class("flex justify-end").children(
      uiButton(h, {
        disabled: options.aiPrompt.trim() === "",
        size: "sm",
        type: "submit",
        variant: "brand",
      }).children(icon(h, Sparkles, "size-3.5"), aiSubmitLabel),
    ),
  );

  const toolRow = h.div
    .attr("data-slot", "studio-tool-row")
    .class("hairline-b flex min-h-(--workspace-header-height) shrink-0 items-center px-4 py-1.5")
    .children(
      uiToolbar(h, {
        ariaLabel: tr.t("Studio.tools"),
        controls: [
          {
            ariaLabel: tr.t("Studio.addText"),
            content: textForm,
            icon: Type,
            key: "studio-text-popover",
            kind: "popover",
            label: tr.t("Studio.addText"),
            onClose: on.closedText,
            onOpen: on.openedText,
            open: options.textOpen,
            value: "text",
          },
          {
            ariaLabel: tr.t("Studio.addRectangle"),
            icon: Square,
            kind: "button",
            label: tr.t("Studio.rectangle"),
            onPress: on.addFigure("rectangle"),
            value: "rectangle",
          },
          {
            ariaLabel: tr.t("Studio.addCircle"),
            icon: Circle,
            kind: "button",
            label: tr.t("Studio.circle"),
            onPress: on.addFigure("circle"),
            value: "circle",
          },
          {
            ariaLabel: tr.t("Studio.addCaptions"),
            icon: MessageSquare,
            kind: "button",
            label: tr.t("Studio.captions"),
            onPress: on.addCaptions,
            value: "captions",
          },
          { kind: "separator" },
          {
            content: generateForm,
            icon: Sparkles,
            key: "studio-generate-popover",
            kind: "popover",
            label: tr.t("Studio.generate"),
            onClose: on.closedGenerate,
            onOpen: on.openedGenerate,
            open: options.generateOpen,
            value: "generate",
          },
        ],
        gap: "wide",
        key: "studio-tools",
      }),
    );

  const libraryFiles = options.library._tag === "Ready" ? options.library.files : ([] as const);
  const libraryEmpty = options.library._tag === "Ready" && libraryFiles.length === 0;
  const mediaHref = localizePath(`/${options.workspaceId}/media`, options.locale);
  const selectedFiles = libraryFiles.filter((file) => options.selectedMediaIds.includes(file.id));

  // The stage: the first picture or video, or else the first text, or else
  // the first clip's icon.
  const visualClips = options.clips.filter((clip) => clip.kind !== "caption" && !isAudioClip(clip));
  const stageMedia = visualClips.find((clip) => clip.mediaId !== null && clip.mediaKind !== null);
  const stageText = visualClips.find((clip) => clip.kind === "title");
  const stageFirst = options.clips[0];

  const stage = h.div
    .attrs({ "data-format": options.aspect, "data-slot": "studio-stage" })
    .class(
      "hairline mx-auto flex items-center justify-center overflow-hidden rounded-frame bg-surface-2",
    )
    .children(
      stageMedia !== undefined && stageMedia.mediaId !== null && stageMedia.mediaKind !== null
        ? options.media("stage", stageMedia.mediaId, stageMedia.mediaKind, "stage")
        : stageText !== undefined
          ? h.p
              .class("line-clamp-3 px-6 text-center text-regular font-medium text-foreground")
              .children(stageText.label)
          : stageFirst !== undefined
            ? icon(h, clipIconOf(stageFirst), "size-4 text-ink-tertiary")
            : null,
    );

  const pictureItemsOf = (clip: StudioEditorClip) =>
    clip.mediaKind === null ? [] : libraryFiles.filter((file) => file.kind === clip.mediaKind);

  const clipRow = (clip: StudioEditorClip, index: number) => {
    const ai = isAiKind(clip.kind);
    const pictures = pictureItemsOf(clip);

    return h.li
      .key(clip.id)
      .attr("data-slot", "studio-clip")
      .class("flex h-(--workspace-row-height) items-center gap-2 px-2")
      .children(
        h.span
          .attr("aria-hidden", "true")
          .class(
            "hairline inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-2 text-ink-tertiary",
          )
          .children(
            clip.mediaId !== null && clip.mediaKind !== null
              ? options.media(`clip-${clip.id}`, clip.mediaId, clip.mediaKind, "row")
              : icon(h, clipIconOf(clip), "size-3.5"),
          ),
        h.span
          .class("shrink-0 text-ui-xs text-ink-muted tabular-nums")
          .children(`#${String(index + 1)}`),
        // On a narrow column the picture's select gives up width first, down
        // to what the label's 64px leave it.
        h.span
          .class("min-w-16 flex-1 truncate text-ui font-medium text-foreground")
          .children(clip.label),
        h.span
          .class("shrink-0 text-ui-xs text-ink-muted tabular-nums")
          .children(`${String(clip.lengthSeconds)}s`),
        ai && clip.mediaId === null && uiTag(h, { label: tr.t("Studio.aiTag") }),
        clip.kind === "caption" &&
          clip.captionSource !== null &&
          uiTag(h, { label: clip.captionSource }),
        ai &&
          pictures.length > 0 &&
          h.div.class("w-44 min-w-0 shrink").children(
            uiSelect(h, {
              ariaLabel: clip.label,
              items: [
                { label: tr.t("Studio.nothingChosen"), value: "" },
                ...pictures.map((file) => ({ label: file.label, value: file.id })),
              ],
              key: `studio-picture-${clip.id}`,
              onChange: (mediaId) => on.assignedPicture(clip.id, mediaId),
              onClose: on.closedPicture,
              onOpen: () => on.openedPicture(clip.id),
              open: options.pictureOpenClipId === clip.id,
              size: "sm",
              value: clip.mediaId ?? "",
            }),
          ),
        uiButton(h, {
          ariaLabel: tr.t("Studio.removeClip", { name: clip.label }),
          onPress: on.removeClip(clip.id),
          size: "icon-sm",
          variant: "ghost",
        }).children(icon(h, Trash2, "size-3.5")),
      );
  };

  const canvas = h.div
    .attr("data-slot", "studio-canvas")
    .class("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto")
    .children(
      options.alerts.length > 0 &&
        h.div.class("flex flex-col gap-3 px-4 pt-4 sm:px-6 sm:pt-6").children(...options.alerts),
      hasClips
        ? h.div.class("flex flex-col gap-6 p-4 sm:p-6").children(
            stage,
            h.section.children(
              h.h2
                .attr("id", "studio-clips-heading")
                .class("flex h-7 items-center px-4 text-ui font-medium text-ink-muted")
                .children(tr.t("Studio.clips")),
              h.ul
                .ref(StudioClipsList)
                .attrs({ "aria-labelledby": "studio-clips-heading", role: "list", tabindex: "-1" })
                .attr("data-slot", "studio-clips")
                .class(
                  "flex flex-col rounded-lg px-2 outline-none focus-visible:outline-1 focus-visible:outline-brand-focus",
                )
                .children(...options.clips.map(clipRow)),
            ),
          )
        : uiEmptyState(h, {
            ...(options.library._tag === "Loading"
              ? {}
              : {
                  action: libraryEmpty
                    ? uiLinkButton(h, {
                        href: mediaHref,
                        size: "sm",
                        variant: "brand",
                      }).children(tr.t("Studio.openMedia"))
                    : [
                        // Wider than 800px the button moves focus to the pane beside
                        // the canvas; narrower it opens the library's sheet.
                        h.span.class("hidden studio-wide:contents").children(
                          uiButton(h, {
                            onPress: on.focusLibrary,
                            size: "sm",
                            variant: "brand",
                          }).children(tr.t("Studio.addFromLibrary")),
                        ),
                        h.span.class("contents studio-wide:hidden").children(
                          uiButton(h, { onPress: on.openedLibrary, size: "sm", variant: "brand" })
                            .attrs({
                              "aria-expanded": options.libraryOpen ? "true" : "false",
                              "aria-haspopup": "dialog",
                            })
                            .children(tr.t("Studio.addFromLibrary")),
                        ),
                      ],
                }),
            description: tr.t("Studio.addFilesDescription"),
            illustration: emptyMediaIllustration(h),
            title: tr.t("Studio.addFiles"),
            variant: "page",
          }),
    );

  // The pane and the sheet draw the same files: the sheet's checkboxes take
  // ids of their own.
  const thumbnail = (file: StudioLibraryFile, place: "pane" | "sheet") => {
    const picked = options.selectedMediaIds.includes(file.id);
    const isDoc = file.kind === "document";

    return h.li
      .key(file.id)
      .class("relative")
      .children(
        Button(h, {
          onPress: on.addMedia(file),
          props: { disabled: isDoc, type: "button" },
        })
          .attrs({
            "aria-label": tr.t("Studio.addFile", { name: file.label }),
            "data-picked": picked ? "true" : "false",
            "data-slot": "studio-thumbnail",
          })
          .class(
            cx(
              "hairline flex aspect-square w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg bg-surface-2 text-ink-tertiary outline-none transition-[border-color,box-shadow] duration-(--speed-control-fade) ease-control hover:border-hairline-strong focus-visible:outline-1 focus-visible:outline-brand-focus disabled:cursor-default disabled:opacity-50 data-[disabled]:cursor-default data-[disabled]:opacity-50",
              picked && "ring-1 ring-brand",
            ),
          )
          .children(
            file.kind === "document"
              ? icon(h, FileText, "size-4")
              : options.media(`file-${file.id}`, file.id, file.kind, "tile"),
          ),
        !isDoc &&
          // An opaque --popover square with a hairline ring under the
          // checkbox, so its border keeps 3:1 over any picture.
          h.div
            .class(
              "absolute start-1.5 top-1.5 inline-flex rounded-keycap bg-popover ring-1 ring-hairline",
            )
            .children(
              uiCheckbox(h, {
                ariaLabel: file.label,
                checked: picked,
                id: place === "pane" ? `studio-pick-${file.id}` : `studio-sheet-pick-${file.id}`,
                onToggle: () => on.toggledMedia(file.id),
              }),
            ),
      );
  };

  // The pane names itself with its heading; the sheet with its title.
  const libraryContent = (place: "pane" | "sheet") => {
    const withHeading = place === "pane";
    const header =
      (withHeading || selectedFiles.length > 0) &&
      h.div
        .class("flex h-(--workspace-header-height) shrink-0 items-center justify-between gap-2")
        .children(
          withHeading
            ? h.h2
                .attr("id", libraryHeadingId)
                .class("truncate px-2 text-ui font-medium text-ink-muted")
                .children(libraryTitle)
            : h.span,
          selectedFiles.length > 0 &&
            uiButton(h, {
              onPress: on.addSelected(selectedFiles),
              size: "sm",
              variant: "brand",
            }).children(tr.t("Studio.addFilesConfirm")),
        );

    const body = (() => {
      switch (options.library._tag) {
        case "Loading":
          return h.div
            .class("grid grid-cols-2 gap-2 px-2")
            .children(
              ...[0, 1, 2, 3].map((n) =>
                h.div
                  .key(`skeleton-${String(n)}`)
                  .children(uiSkeleton(h, "aspect-square w-full rounded-lg")),
              ),
            );
        case "Failed":
          return h.div.class("px-2").children(options.libraryAlert);
        case "Ready":
          return options.library.files.length === 0
            ? uiEmptyState(h, {
                // When the stage is already showing the primary "Go to Media"
                // CTA, keep the side pane calm without a redundant second link.
                ...(hasClips || place === "sheet"
                  ? {
                      action: uiLinkButton(h, {
                        href: mediaHref,
                        variant: "ghost",
                      }).children(tr.t("Studio.openMedia")),
                    }
                  : {}),
                headingLevel: 3,
                title: tr.t("Media.library.emptyTitle"),
                variant: "list",
              })
            : h.div.class("flex flex-col gap-2").children(
                h.ul
                  .attrs({ "aria-label": libraryTitle, role: "list" })
                  .class("grid grid-cols-2 gap-2 px-2")
                  .children(...options.library.files.map((file) => thumbnail(file, place))),
                options.library.more &&
                  h.div.class("px-2").children(
                    uiButton(h, {
                      disabled: options.library.loadingMore,
                      onPress: on.loadMore,
                      size: "sm",
                      variant: "ghost",
                    }).children(tr.t("Media.library.loadMore")),
                  ),
              );
      }
    })();

    return [header, body] as const;
  };

  const pane = h.aside
    .ref(StudioLibraryPane)
    .attrs({ "aria-labelledby": libraryHeadingId, tabindex: "-1" })
    .attr("data-slot", "studio-library")
    .class(
      "hairline-l hidden w-(--detail-properties-width) shrink-0 flex-col overflow-y-auto px-2 pb-4 outline-none focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus studio-wide:flex",
    )
    .children(...libraryContent("pane"));

  return h.div
    .attr("data-slot", "studio-editor")
    .class("@container/studio-editor flex min-h-0 flex-1 flex-col")
    .children(
      viewBar,
      toolRow,
      h.div.class("flex min-h-0 flex-1").children(canvas, pane),
      uiSheet(h, {
        closeLabel: tr.t("Media.library.previewClose"),
        content: h.div.class("-mx-2 flex flex-col").children(...libraryContent("sheet")),
        key: "studio-library-sheet",
        onClose: on.closedLibrary,
        open: options.libraryOpen,
        title: libraryTitle,
      }),
    );
};
