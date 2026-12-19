import { Command } from "effect/ui";
import { defaultMediaDisplayProps } from "../../features/media/MediaView.ts";
import { DeleteMediaAssetCommand, PickAndUploadMediaFileCommand } from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  dimensionsForMediaType,
  toggleDisplayProp,
  updateActiveWorkspace,
  updateWorkspaceById,
} from "../AppHelpers.ts";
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
      activeFilterCategory: null,
      filterPopoverQuery: "",
      mediaFilter: filter,
      openFilterBarMenu: null,
    }),

  ChangedMediaLayout: (
    $: AppUpdate<"ChangedMediaLayout">,
    { layout }: AppMsg<"ChangedMediaLayout">,
  ) => $.evolve({ mediaLayout: layout }),

  ChangedMediaSearch: (
    $: AppUpdate<"ChangedMediaSearch">,
    { query }: AppMsg<"ChangedMediaSearch">,
  ) => $.evolve({ mediaSearch: query }),

  ChangedMediaSort: ($: AppUpdate<"ChangedMediaSort">, { sort }: AppMsg<"ChangedMediaSort">) =>
    $.evolve({ mediaSort: sort }),

  ChangedUploadAltText: (
    $: AppUpdate<"ChangedUploadAltText">,
    { value }: AppMsg<"ChangedUploadAltText">,
  ) => $.evolve({ uploadAltText: value }),

  ChangedUploadFilename: (
    $: AppUpdate<"ChangedUploadFilename">,
    { value }: AppMsg<"ChangedUploadFilename">,
  ) => $.evolve({ uploadFilename: value }),

  ChangedUploadMediaType: (
    $: AppUpdate<"ChangedUploadMediaType">,
    { contentType }: AppMsg<"ChangedUploadMediaType">,
  ) => $.evolve({ uploadMediaType: contentType }),

  ClearedMediaFilters: ($: AppUpdate<"ClearedMediaFilters">) =>
    $.evolve({
      activeFilterCategory: null,
      filterPopoverQuery: "",
      mediaFilter: "all" as const,
      mediaSearch: "",
      openFilterBarMenu: null,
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
            Command.map((res) => {
              if (res === null) {
                return AppMessage.MediaFileUploadFailed({
                  error: "Select a file to upload.",
                  filename,
                });
              }

              if (res.error !== null) {
                return AppMessage.MediaFileUploadFailed({
                  error: res.error,
                  filename: res.filename,
                });
              }

              return AppMessage.MediaFileUploaded({
                altText: res.altText,
                byteSize: res.byteSize,
                filename: res.filename,
                mediaAssetId: res.mediaAssetId,
                mimeType: res.mimeType,
                publicUrl: res.publicUrl,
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
          "Select a media file first",
          "warning",
          "Choose a real image, video, or PDF file to upload.",
        ),
      });
    }

    const seq = $.model.nextSeq;
    const contentType = $.model.uploadMediaType;
    const isVideo = contentType === "video/mp4" || contentType === "video/quicktime";

    return $.evolve({
      activeModal: "none" as const,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        mediaAssets: [
          {
            altText: $.model.uploadAltText.trim() || filename,
            byteSize: isVideo ? 18_400_000 : 2_150_000,
            contentType,
            dimensions: dimensionsForMediaType(contentType),
            durationLabel: isVideo ? "0:30" : null,
            filename,
            id: `med_upload_${String(seq)}`,
            zeroRecompression: true,
          },
          ...ws.mediaAssets,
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
    const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
      ...ws,
      mediaAssets: ws.mediaAssets.filter((asset) => asset.id !== assetId),
    }));

    if (isLiveMutating($.model)) {
      persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: nextSnap,
      toasts: appendToast($.model.toasts, seq, "Media asset deleted", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        DeleteMediaAssetCommand.make({ mediaId: assetId, workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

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
      filename,
      mediaAssetId,
      mimeType,
      publicUrl,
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
    const isVideo = resolvedType === "video/mp4" || resolvedType === "video/quicktime";
    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      mediaAssets: [
        {
          altText: altText.trim() || filename,
          byteSize,
          contentType: resolvedType,
          dimensions: dimensionsForMediaType(resolvedType),
          durationLabel: isVideo ? "0:30" : null,
          filename,
          id: mediaAssetId,
          ...(publicUrl.length > 0 ? { publicUrl } : {}),
          zeroRecompression: true,
        },
        ...ws.mediaAssets,
      ],
    }));

    persistTargetWorkspaceIfLive($.model, nextSnap, workspaceId);

    return $.evolve({
      ...clearModal,
      ...(isTargetActive
        ? {
            activeModal: "none" as const,
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              `Uploaded ${filename}`,
              "success",
              "Original bytes stored with zero re-compression.",
            ),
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

  ResetMediaDisplay: ($: AppUpdate<"ResetMediaDisplay">) =>
    $.evolve({
      mediaDisplayProps: [...defaultMediaDisplayProps],
      mediaLayout: "grid" as const,
      mediaSort: "name" as const,
    }),

  ToggledMediaDisplayProp: (
    $: AppUpdate<"ToggledMediaDisplayProp">,
    { propId }: AppMsg<"ToggledMediaDisplayProp">,
  ) => $.evolve({ mediaDisplayProps: toggleDisplayProp($.model.mediaDisplayProps, propId) }),

  UpdatedMediaAltText: (
    $: AppUpdate<"UpdatedMediaAltText">,
    { altText, assetId }: AppMsg<"UpdatedMediaAltText">,
  ) => {
    const nextSnap = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      mediaAssets: workspace.mediaAssets.map((asset) =>
        asset.id === assetId ? { ...asset, altText } : asset,
      ),
    }));

    if (isLiveMutating($.model)) {
      persistWorkspaceLocalMeta(nextSnap.account.id ?? "", activeWorkspaceOf(nextSnap));
    }

    return $.evolve({
      snapshot: nextSnap,
    });
  },
};
