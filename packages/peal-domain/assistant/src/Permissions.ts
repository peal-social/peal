import type { Permission } from "peal-domain-shared/Permission";

/**
 * Ask the assistant: suggestions, images, voice-overs, transcripts, videos
 * and slideshows, and the agent. Owners, admins, editors and contributors;
 * not viewers. The old server's `assistant:use`.
 */
export const useAssistant: Permission = "assistant:use";

/**
 * Connect and remove the workspace's own providers, and choose the model of
 * each use. Owners and admins. The old server's `assistant:configure`.
 */
export const configureAssistant: Permission = "assistant:configure";

/**
 * Keep what a generation makes in the workspace's media. The media model
 * grants it; the assistant only checks it, as the old server did before a
 * request that stores a file.
 */
export const uploadMedia: Permission = "media:upload";
