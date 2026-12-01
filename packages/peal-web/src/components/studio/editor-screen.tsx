"use client";

import { Skeleton } from "peal-ui/components/skeleton";

import { useHydrated } from "#components/media/use-hydrated.ts";

import { StudioEditor } from "./studio-editor.tsx";

interface EditorProps {
  /** The member may change the assistant's settings (assistant:configure). */
  readonly mayConfigure: boolean;
  /** The signed-in person, whose draft of the workspace the browser keeps. */
  readonly userId: string;
  readonly workspaceId: string;
}

/**
 * The Studio's editor (DESIGN.md, "The editor"): a video of the library's
 * files and texts on tracks, edited in Shotstack's Studio SDK in Peal's
 * look, and rendered by the workspace's own Shotstack account into the
 * media library, through the assistant model's slideshows. Render it for
 * members with assistant:use and media:upload. Whether the workspace chose
 * Shotstack, and a payment method where the server bills, are the model's
 * to say when the video is exported (`GenerationUnavailable`,
 * `PaymentMethodRequired`), worded beside the export. The draft and the
 * library's files are read with the visitor's cookies, once the page has
 * hydrated.
 */
export const EditorScreen = (props: EditorProps) =>
  useHydrated() ? (
    <StudioEditor {...props} />
  ) : (
    <Skeleton className="h-[70dvh] w-full" />
  );
