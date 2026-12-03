import * as Domain from "@alchemy.run/domain";
import { ContentType } from "../Asset/Format.ts";
import { Key } from "../Asset/Key.ts";
import { Reading } from "../Asset/RecordProbe.command.ts";

/**
 * What reads a stored file's dimensions, duration, codec and pages, and
 * checks from its first bytes that it is the format declared. The server's
 * adapter reads images with its image library, videos and audio with its
 * media prober, PDFs with Peal's own reader: each linear, interruptible and
 * bounded in memory, a document never rendered. It caps how many files it
 * reads at once on a server; the policy that calls it reads one file of an
 * asset at a time. A bucket that cannot serve the file is a failure, made
 * again, never an answer about the file.
 */
export class Probe extends Domain.ExternalSystem(
  "Probe",
  {
    read: {
      args: { key: Key, contentType: ContentType },
      success: Reading,
    },
  },
  {
    description:
      "Reads a stored file's dimensions, duration, codec and pages, and checks its format.",
  },
) {}
