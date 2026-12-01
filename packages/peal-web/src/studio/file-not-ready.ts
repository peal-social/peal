import { Data } from "effect";

/** A file the editor waits for is not ready yet: the media model still probes it. */
export class FileNotReady extends Data.TaggedError("FileNotReady")<{
  readonly mediaId: string;
}> {}
