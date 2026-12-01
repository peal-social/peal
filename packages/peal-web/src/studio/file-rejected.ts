import { Data } from "effect";

/** A file the editor waited for was refused by the media model's probe, or is gone. */
export class FileRejected extends Data.TaggedError("FileRejected")<{
  readonly mediaId: string;
}> {}
