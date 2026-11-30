import { Attachments } from "peal-domain-media/Systems/Attachments.external";
import * as Effect from "effect/Effect";

/**
 * The media model's `Attachments`: the drafts that show a deleted file.
 * Publishing has no command yet that drops a file from its drafts, and
 * articles are not ported, so a draft keeps showing a deleted file's id;
 * once scheduled, the gate refuses the part that shows it (`mediaRemoved`).
 * It logs the file's id only, and answers at once.
 */
export const AttachmentsLive = Attachments.toLayer(
  Effect.succeed({
    forget: ({ assetId }) =>
      Effect.logDebug("A deleted file stays in the drafts that show it").pipe(Effect.annotateLogs({ assetId })),
  }),
);
