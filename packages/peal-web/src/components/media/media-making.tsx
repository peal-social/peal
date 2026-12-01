"use client";

import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import type { Media } from "#media/media.ts";

import { GenerateImage } from "./generate-image.tsx";
import { GenerateSlideshow } from "./generate-slideshow.tsx";
import { GenerateVideo } from "./generate-video.tsx";
import { GenerateVoiceover } from "./generate-voiceover.tsx";
import { useMediaName } from "./media-preview.tsx";
import { TranscribeMedia } from "./transcribe-media.tsx";
import { GenerationJobs } from "./video-jobs-view.tsx";

/** What the member may make with the assistant in the library: from the page's permissions. */
export interface Making {
  /** assistant:use and media:upload: images, voice-overs, videos and slide videos. */
  readonly generate: boolean;
  /** assistant:use and media:read: transcripts. */
  readonly transcribe: boolean;
  /** media:upload: a transcript kept as the file's description. */
  readonly describe: boolean;
}

const MakingContext = createContext<Making>({
  describe: false,
  generate: false,
  transcribe: false,
});

/** Gives the library's cards what the member may make. */
export const MakingProvider = ({
  children,
  making,
}: {
  readonly children: ReactNode;
  readonly making: Making;
}) => <MakingContext value={making}>{children}</MakingContext>;

/**
 * The assistant's makers above the library, for members who may generate:
 * an image, a voice-over, a video and a slide video, and the videos this
 * tab asked for while they are on their way. Whether the workspace makes
 * each is the server's to say when asked.
 */
export const MakingBar = ({
  workspaceId,
}: {
  readonly workspaceId: string;
}) => {
  const making = useContext(MakingContext);

  return making.generate ? (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <GenerateImage workspaceId={workspaceId} />
        <GenerateVoiceover workspaceId={workspaceId} />
        <GenerateVideo workspaceId={workspaceId} />
        <GenerateSlideshow workspaceId={workspaceId} />
      </div>
      <GenerationJobs workspaceId={workspaceId} />
    </div>
  ) : null;
};

/** Transcribe, on a ready audio or video file's card, for members who may. */
export const CardTranscribe = ({
  media,
  workspaceId,
}: {
  readonly media: Media;
  readonly workspaceId: string;
}) => {
  const making = useContext(MakingContext);
  const nameOf = useMediaName();

  return making.transcribe &&
    media.status === "ready" &&
    (media.kind === "audio" || media.kind === "video") ? (
    <TranscribeMedia
      canDescribe={making.describe}
      mediaId={media.id}
      name={nameOf(media)}
      workspaceId={workspaceId}
    />
  ) : null;
};
