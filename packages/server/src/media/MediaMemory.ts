import { MAX_BINARY_UPLOAD_VIDEO_BYTES } from "@peal/shared/PostText";
import { makeFairBudget } from "../shared/FairBudget.ts";

/**
 * How many bytes of media files this process holds at the same time, both the ones that arrive and
 * the ones it sends to a network. A file takes about four times its size while it passes through, so
 * this stays below half of the 4 GB the server's container has. One holder has room for the largest
 * file there is.
 */
export const mediaMemory = makeFairBudget({
  perHolder: MAX_BINARY_UPLOAD_VIDEO_BYTES,
  total: 4 * MAX_BINARY_UPLOAD_VIDEO_BYTES,
});
