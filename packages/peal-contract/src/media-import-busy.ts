import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class MediaImportBusy extends Schema.TaggedError<MediaImportBusy>()(
  "MediaImportBusy",
  { ...errorEnvelope },
  {
    description:
      "The workspace already imports two files at once (or has the assistant make two images at once, or has two uploaded files probed at once), or the server runs as many as it takes together: nothing was fetched, made, stored or counted, and an upload being completed stays uploaded for the next call to probe. Ask again in a moment, once one has finished.",
    httpApiStatus: 429,
  }
) {}
