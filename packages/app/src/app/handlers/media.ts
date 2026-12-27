import { Command } from "effect/ui";
import { MEDIA_PAGE_SIZE } from "../../features/media/MediaView.ts";
import { DeleteMediaAssetCommand, PickAndUploadMediaFileCommand } from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  updateActiveWorkspace,
  updateWorkspaceById,
  withEditedAltText,
  withLibraryAltText,
} from "../AppHelpers.ts";
import { formatDurationLabel, formatMediaDimensions } from "../MediaProbe.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  AppMessage,
  clearModalSubmittingForWorkspace,
  hasWorkspaceId,
  isLiveMutating,
  isTargetWorkspaceActive,
  normalizeMediaTypeValue,
  persistTargetWorkspaceIfLive,
  persistWorkspaceLocalMeta,
} from "./shared.ts";

export const mediaHandlers = {
  ChangedMediaFilter: (
    $: AppUpdate<"ChangedMediaFilter">,
    { filter }: AppMsg<"ChangedMediaFilter">,
  ) =>
    $.evolve({
      mediaFilter: filter,
      mediaVisibleCount: MEDIA_PAGE_SIZE,
      pinnedMediaAssetId: null,
    }),

  ChangedMediaSearch: (
    $: AppUpdate<"ChangedMediaSearch">,
    { query }: AppMsg<"ChangedMediaSearch">,
  ) =>
    $.evolve({
      mediaSearch: query,
      mediaVisibleCount: MEDIA_PAGE_SIZE,
      pinnedMediaAssetId: null,
    }),

  ChangedUploadAltText: (
    $: AppUpdate<"ChangedUploadAltText">,
    { value }: AppMsg<"ChangedUploadAltText">,
  ) => $.evolve({ uploadAltText: value }),

  ClearedMediaFilters: ($: AppUpdate<"ClearedMediaFilters">) =>
    $.evolve({
      mediaFilter: "all" as const,
      mediaSearch: "",
      mediaVisibleCount: MEDIA_PAGE_SIZE,
      pinnedMediaAssetId: null,
    }),

  CreatedMediaAsset: ($: AppUpdate<"CreatedMediaAsset">) => {
    const filename = $.model.uploadFilename.trim();

    if (filename.length === 0 || $.model.modalSubmitting) {
      return $.model;
    }

    const workspace = activeWorkspaceOf($.model.snapshot);
    if (isLiveMutating($.model)) {
      const input =
        typeof globalThis.document !== "undefined"
          ? globalThis.document.getElementById("modal-upload-file")
          : null;
      const hasRealFile = input instanceof HTMLInputElement && (input.files?.length ?? 0) > 0;

      if (hasRealFile) {
        const altText = $.model.uploadAltText.trim();

        return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
          PickAndUploadMediaFileCommand.make({
            altText,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((result) => {
              if (result === null) {
                return AppMessage.MediaFileUploadFailed({
                  error: "Select a file to upload.",
                  filename,
                });
              }

              if (result.error !== null) {
                return AppMessage.MediaFileUploadFailed({
                  error: result.error,
                  filename: result.filename,
                });
              }

              return AppMessage.MediaFileUploaded({
                altText: result.altText,
                byteSize: result.byteSize,
                durationMs: result.durationMs,
                filename: result.filename,
                height: result.height,
                mediaAssetId: result.mediaAssetId,
                mimeType: result.mimeType,
                publicUrl: result.publicUrl,
                width: result.width,
                workspaceId: workspace.id,
              });
            }),
          ),
        );
      }

      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Pick a file first",
          "warning",
          "Pick an image, a video, or a PDF.",
        ),
      });
    }

    const seq = $.model.nextSeq;
    const contentType = $.model.uploadMediaType;
    const isVideo = contentType === "video/mp4" || contentType === "video/quicktime";
    const assetId = `med_upload_${String(seq)}`;

    return $.evolve({
      activeModal: "none" as const,
      nextSeq: seq + 1,
      pinnedMediaAssetId: assetId,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        mediaAssets: [
          {
            altText: $.model.uploadAltText.trim() || filename,
            byteSize: isVideo ? 18_400_000 : 2_150_000,
            contentType,
            dimensions: formatMediaDimensions(null, null),
            durationLabel: null,
            filename,
            id: assetId,
            zeroRecompression: true,
          },
          ...workspace.mediaAssets,
        ],
      })),
      toasts: appendToast($.model.toasts, seq, `Uploaded ${filename}`, "success"),
      uploadAltText: "",
      uploadFilename: "",
    });
  },

  DeletedMediaAsset: (
    $: AppUpdate<"DeletedMediaAsset">,
    { assetId }: AppMsg<"DeletedMediaAsset">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const nextSnap = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      mediaAssets: workspace.mediaAssets.filter((asset) => asset.id !== assetId),
    }));

    if (isLiveMutating($.model)) {
      persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      ...($.model.pinnedMediaAssetId === assetId ? { pinnedMediaAssetId: null } : {}),
      snapshot: nextSnap,
      toasts: appendToast($.model.toasts, seq, "File deleted", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        DeleteMediaAssetCommand.make({ mediaId: assetId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  LoadedMoreMediaAssets: ($: AppUpdate<"LoadedMoreMediaAssets">) =>
    $.evolve({
      mediaVisibleCount: $.model.mediaVisibleCount + MEDIA_PAGE_SIZE,
    }),

  MediaFileUploadFailed: (
    $: AppUpdate<"MediaFileUploadFailed">,
    { error, filename }: AppMsg<"MediaFileUploadFailed">,
  ) => {
    const seq = $.model.nextSeq;

    return $.evolve({
      modalSubmitting: false,
      nextSeq: seq + 1,
      submittingModalWorkspaceId: null,
      toasts: appendToast($.model.toasts, seq, `Upload failed: ${filename}`, "danger", error),
    });
  },

  MediaFileUploaded: (
    $: AppUpdate<"MediaFileUploaded">,
    {
      altText,
      byteSize,
      durationMs,
      filename,
      height,
      mediaAssetId,
      mimeType,
      publicUrl,
      width,
      workspaceId,
    }: AppMsg<"MediaFileUploaded">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearModal = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
    }

    const seq = $.model.nextSeq;
    const resolvedType = normalizeMediaTypeValue(mimeType);
    const positiveInt = (value: number | null | undefined): number | undefined =>
      value !== undefined && value !== null && Number.isFinite(value) && value > 0
        ? Math.round(value)
        : undefined;
    const resolvedWidth = positiveInt(width);
    const resolvedHeight = positiveInt(height);
    const resolvedDurationMs = positiveInt(durationMs);
    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
      mediaAssets: [
        {
          altText: altText.trim() || filename,
          byteSize,
          contentType: resolvedType,
          dimensions: formatMediaDimensions(resolvedWidth, resolvedHeight),
          durationLabel: formatDurationLabel(resolvedDurationMs),
          ...(resolvedDurationMs !== undefined ? { durationMs: resolvedDurationMs } : {}),
          filename,
          ...(resolvedHeight !== undefined ? { height: resolvedHeight } : {}),
          id: mediaAssetId,
          ...(publicUrl.length > 0 ? { publicUrl } : {}),
          ...(resolvedWidth !== undefined ? { width: resolvedWidth } : {}),
          zeroRecompression: true,
        },
        ...workspace.mediaAssets,
      ],
    }));

    persistTargetWorkspaceIfLive($.model, nextSnap, workspaceId);

    return $.evolve({
      ...clearModal,
      ...(isTargetActive
        ? {
            activeModal: "none" as const,
            nextSeq: seq + 1,
            pinnedMediaAssetId: mediaAssetId,
            toasts: appendToast($.model.toasts, seq, `Uploaded ${filename}`, "success"),
            uploadAltText: "",
            uploadFilename: "",
          }
        : {}),
      snapshot: nextSnap,
    });
  },

  PickedUploadFile: ($: AppUpdate<"PickedUploadFile">) => {
    // Populate filename & media type while KEEPING the modal open so the user can enter Alt text!
    if (typeof globalThis.document === "undefined") {
      return $.model;
    }

    const input = globalThis.document.getElementById("modal-upload-file");
    if (!(input instanceof HTMLInputElement)) {
      return $.model;
    }

    const file = input.files?.[0];
    if (file === undefined) {
      return $.model;
    }

    return $.evolve({
      uploadFilename: file.name,
      uploadMediaType: normalizeMediaTypeValue(file.type),
    });
  },

  UpdatedMediaAltText: (
    $: AppUpdate<"UpdatedMediaAltText">,
    { altText, assetId }: AppMsg<"UpdatedMediaAltText">,
  ) => {
    const nextSnap = updateActiveWorkspace($.model.snapshot, (workspace) =>
      withEditedAltText(workspace, { altText, assetId }),
    );

    if (isLiveMutating($.model)) {
      persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
    }

    return $.evolve({
      composerDraft: withLibraryAltText($.model.composerDraft, assetId),
      snapshot: nextSnap,
    });
  },
};
